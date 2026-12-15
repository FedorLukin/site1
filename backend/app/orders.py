import asyncio
import hashlib
import json
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, File, Form, Header, HTTPException, Query, UploadFile
from fastapi import Path as PathParam
from fastapi.responses import FileResponse
from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    ValidationError,
    field_validator,
)
from sqlalchemy import func, select, update

from .auth import DB, Admin, OptionalUser, User, enqueue, get_customer, now
from .db import settings
from .files import LimitedUploadRoute, discard, save_files
from .models import (
    Account,
    Attachment,
    Customer,
    Event,
    Item,
    Job,
    Message,
    Offer,
    Order,
    ReadMark,
)

router = APIRouter(tags=["Заказы"])
customer_router = APIRouter(route_class=LimitedUploadRoute, tags=["Заказы"])
staff_router = APIRouter()
ResourceId = Annotated[int, PathParam(gt=0, le=2**63 - 1)]
Key = Annotated[UUID, Header(alias="Idempotency-Key")]
Uploads = Annotated[list[UploadFile] | None, File()]
Status = Literal[
    "pending",
    "review",
    "offered",
    "declined",
    "accepted",
    "in_progress",
    "ready",
    "delivered",
    "rejected",
]
TRANSITIONS = {
    "pending": {"review", "rejected"},
    "review": {"rejected"},
    "declined": {"review", "rejected"},
    "accepted": {"in_progress"},
    "in_progress": {"ready"},
    "ready": {"delivered"},
}


class Part(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(default="", max_length=150)
    quantity: int = Field(strict=True, ge=1, le=2_147_483_647)


class Draft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    full_name: str = Field(min_length=2, max_length=120, pattern=r"^[^\x00-\x1f]+$")
    phone: str = Field(max_length=32, pattern=r"^\+?[0-9() -]+$")
    email: EmailStr
    description: str = Field(default="", max_length=5000)
    items: list[Part] = Field(min_length=1, max_length=100)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value):
        if not 7 <= sum(c.isdigit() for c in value) <= 15:
            raise ValueError("phone")
        return value


async def accessible(db, user, order_id, lock=False):
    stmt = select(Order).where(Order.id == order_id)
    if not user.admin:
        stmt = stmt.where(Order.customer_id == user.customer_id)
    order = await db.scalar(stmt.with_for_update() if lock else stmt)
    if not order:
        raise HTTPException(404, "Заказ не найден")
    return order


def record(db, order, user, offer_id=None):
    db.add(
        Event(
            order_id=order.id,
            version=order.version,
            status=order.status,
            account_id=user.id if user else None,
        )
    )
    enqueue(db, "order", order_id=order.id, status=order.status, offer_id=offer_id)
    if order.status in {"pending", "accepted", "declined"}:
        enqueue(db, "admin", order_id=order.id, status=order.status)


def attach(db, order, attachments, message_id=None):
    for file in attachments:
        file.order_id = order.id
        file.message_id = message_id
        db.add(file)
    if settings.storage_provider == "yandex" and (attachments or message_id is None):
        order.disk_status = "pending"
        enqueue(db, "disk", order_id=order.id)


@customer_router.post("/orders", status_code=201)
async def create_order(
    db: DB, user: OptionalUser, key: Key, data: Annotated[str, Form()], files: Uploads = None
):
    try:
        draft = Draft.model_validate_json(data)
    except ValidationError as error:
        field = error.errors()[0]["loc"]
        labels = {
            "full_name": "ФИО",
            "phone": "телефон",
            "email": "электронную почту",
            "description": "описание",
            "items": "детали и количество",
        }
        raise HTTPException(
            422, "Проверьте " + labels.get(field[0] if field else "", "данные заказа")
        )
    if any(chr(0) in field for field in [draft.description, *(part.name for part in draft.items)]):
        raise HTTPException(422, "Недопустимый символ в заказе")
    draft.email = draft.email.lower()
    if user and not user.admin and user.email != draft.email:
        raise HTTPException(422, "Используйте почту своего аккаунта")
    attachments = await save_files(files or [])
    fingerprint = hashlib.sha256(
        json.dumps(
            [draft.model_dump(), [(f.name, f.sha256) for f in attachments]], sort_keys=True
        ).encode()
    ).hexdigest()
    # Serialize retries even before the first transaction has inserted an order.
    await db.execute(select(func.pg_advisory_xact_lock(key.int % 2**63)))
    previous = await db.scalar(select(Order).where(Order.request_id == key))
    if previous:
        discard(attachments)
        if previous.fingerprint != fingerprint:
            raise HTTPException(409, "Этот заказ уже принят с другими данными. Проверьте почту")
        return {"id": previous.id}
    customer = await get_customer(db, draft.email, draft.full_name, draft.phone)
    if not customer.folder_name:
        customer.folder_name = draft.full_name
    if not customer.full_name or (user and user.customer_id == customer.id):
        customer.full_name, customer.phone = draft.full_name, draft.phone
    order = Order(
        customer_id=customer.id,
        request_id=key,
        fingerprint=fingerprint,
        **draft.model_dump(exclude={"items"}),
    )
    db.add(order)
    await db.flush()
    for i, part in enumerate(draft.items, 1):
        db.add(Item(order_id=order.id, name=part.name or f"Деталь {i}", quantity=part.quantity))
    attach(db, order, attachments)
    record(db, order, user)
    await db.commit()
    return {"id": order.id}


def summary(order, *, staff=False):
    return {
        "id": order.id,
        "status": order.status,
        "created_at": order.created_at,
        **({"full_name": order.full_name} if staff else {}),
        "version": order.version,
    }


def unread_count(user: Account):
    last_read = (
        select(ReadMark.message_id)
        .where(ReadMark.account_id == user.id, ReadMark.order_id == Order.id)
        .correlate(Order)
        .scalar_subquery()
    )
    return (
        select(func.count(Message.id))
        .where(
            Message.order_id == Order.id,
            Message.is_admin != user.admin,
            Message.id > func.coalesce(last_read, 0),
        )
        .correlate(Order)
        .scalar_subquery()
    )


@router.get("/orders")
async def list_orders(
    db: DB,
    user: User,
    status: Status | None = None,
    sort: Literal["asc", "desc"] = "desc",
    offset: int = Query(0, ge=0, le=2**31 - 1),
    customer_id: int | None = Query(None, gt=0, le=2**63 - 1),
    bucket: Literal["current", "archive"] | None = None,
):
    scope = []
    if not user.admin:
        scope.append(Order.customer_id == user.customer_id)
    elif customer_id is not None:
        scope.append(Order.customer_id == customer_id)
    quantity = select(func.sum(Item.quantity)).where(Item.order_id == Order.id).scalar_subquery()
    stmt = select(Order, unread_count(user), quantity).where(*scope)
    if bucket:
        # Keep tab totals independent of the staff status filter and pagination.
        by_status = dict(
            (
                await db.execute(
                    select(Order.status, func.count()).where(*scope).group_by(Order.status)
                )
            ).all()
        )
        # Declined offers can be revised. Ready orders still await handover.
        closed = ("delivered", "rejected")
        archive = sum(by_status.get(key, 0) for key in closed)
        current = sum(by_status.values()) - archive
        archived = Order.status.in_(closed)
        stmt = stmt.where(archived if bucket == "archive" else ~archived)
    if status:
        stmt = stmt.where(Order.status == status)
    ordering = (
        (Order.created_at, Order.id)
        if sort == "asc"
        else (Order.created_at.desc(), Order.id.desc())
    )
    result = await db.execute(stmt.order_by(*ordering).offset(max(0, offset)).limit(50))
    rows = [
        dict(summary(order, staff=user.admin), unread=count, quantity=total)
        for order, count, total in result
    ]
    if bucket:
        page = {"orders": rows, "current": current, "archive": archive}
        if user.admin:
            page["by_status"] = by_status
        return page
    return rows


@staff_router.get("/customers/{customer_id}")
async def customer_detail(customer_id: ResourceId, db: DB, user: Admin):
    customer = await db.get(Customer, customer_id)
    if not customer:
        raise HTTPException(404, "Клиент не найден")
    return {
        "id": customer.id,
        "email": customer.email,
        "full_name": customer.full_name,
        "phone": customer.phone,
        "registered": bool(
            await db.scalar(select(Account.id).where(Account.customer_id == customer_id))
        ),
    }


@router.get("/orders/{order_id}")
async def detail(order_id: ResourceId, db: DB, user: User, include_chat_files: bool = True):
    order = await accessible(db, user, order_id)

    async def rows(model):
        return (
            await db.scalars(select(model).where(model.order_id == order.id).order_by(model.id))
        ).all()

    files = select(Attachment).where(Attachment.order_id == order.id)
    if not include_chat_files:
        files = files.where(Attachment.message_id.is_(None))
    result = dict(
        summary(order, staff=user.admin),
        unread=await db.scalar(
            select(unread_count(user)).select_from(Order).where(Order.id == order.id)
        ),
        description=order.description,
        rejection_reason=order.rejection_reason,
        items=[{"name": p.name, "quantity": p.quantity} for p in await rows(Item)],
        offers=[
            {
                "id": o.id,
                "price_kopecks": o.price_kopecks,
                "lead_time": o.lead_time,
                "status": o.status,
                "comment": o.comment,
            }
            for o in await rows(Offer)
        ],
        files=[
            {"id": f.id, "name": f.name, "size": f.size, "message_id": f.message_id}
            for f in await db.scalars(files.order_by(Attachment.id))
        ],
        history=[{"status": e.status, "date": e.created_at} for e in await rows(Event)],
    )
    if user.admin:
        result.update(
            customer_id=order.customer_id,
            disk_status=order.disk_status,
            email=order.email,
            phone=order.phone,
        )
        if order.disk_folder:
            base = "https://disk.yandex.ru/client/disk/"
            result.update(
                order_folder=base + quote(order.disk_folder),
                customer_folder=base + quote(order.disk_folder.rsplit("/", 1)[0]),
            )
    return result


@router.get("/files/{file_id}")
async def download(file_id: UUID, db: DB, user: User):
    file = await db.get(Attachment, file_id)
    if not file:
        raise HTTPException(404)
    await accessible(db, user, file.order_id)
    path = settings.file_root / str(file.id)

    def available():
        try:
            return path.is_file() and path.stat().st_size == file.size
        except FileNotFoundError:
            return False

    if not available() and file.disk_path and settings.storage_provider == "yandex":
        # Serialize only job creation. The HTTP wait must not hold a DB connection.
        await db.scalar(select(Attachment.id).where(Attachment.id == file.id).with_for_update())
        pending = await db.scalar(
            select(Job.id)
            .where(Job.kind == "restore", Job.payload["file_id"].as_string() == str(file.id))
            .limit(1)
        )
        if not pending and not available():
            enqueue(db, "restore", file_id=str(file.id))
        await db.commit()
        for _ in range(60):
            if available():
                break
            await asyncio.sleep(0.25)
    if not available():
        raise HTTPException(
            503,
            "Файл временно недоступен. Повторите скачивание через минуту.",
            headers={"Retry-After": "60"},
        )
    return FileResponse(
        path,
        filename=file.name,
        media_type="application/octet-stream",
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


class Change(BaseModel):
    version: int
    status: Status
    reason: str = Field(default="", max_length=2000, pattern=r"^[^\x00]*$")


class Proposal(BaseModel):
    version: int
    price_kopecks: int = Field(strict=True, gt=0, le=10**14)
    lead_time: str = Field(min_length=1, max_length=200, pattern=r"^[^\x00]*$")


class Decision(BaseModel):
    accepted: bool = Field(strict=True)
    comment: str = Field(default="", max_length=2000, pattern=r"^[^\x00]*$")


async def advance(db, order, user, status, offer_id=None):
    order.version += 1
    order.status = status
    record(db, order, user, offer_id)
    await db.commit()
    return summary(order)


@staff_router.post("/orders/{order_id}/status")
async def change_status(order_id: ResourceId, change: Change, db: DB, user: Admin):
    order = await accessible(db, user, order_id, True)
    if order.version != change.version or change.status not in TRANSITIONS.get(order.status, set()):
        raise HTTPException(409, "Этот переход недоступен. Обновите заказ")
    if change.status == "rejected":
        if not change.reason.strip():
            raise HTTPException(422, "Укажите причину отказа")
        order.rejection_reason = change.reason.strip()
    return await advance(db, order, user, change.status)


@staff_router.post("/orders/{order_id}/offers")
async def propose(order_id: ResourceId, body: Proposal, db: DB, user: Admin):
    order = await accessible(db, user, order_id, True)
    if order.version != body.version or order.status not in {"review", "offered", "declined"}:
        raise HTTPException(409, "Обновите заказ")
    if not body.lead_time.strip():
        raise HTTPException(422, "Укажите срок")
    old = await db.scalar(select(Offer).where(Offer.order_id == order.id, Offer.status == "open"))
    if old:
        old.status = "superseded"
    offer = Offer(
        order_id=order.id, price_kopecks=body.price_kopecks, lead_time=body.lead_time.strip()
    )
    db.add(offer)
    await db.flush()
    return await advance(db, order, user, "offered", offer.id)


@customer_router.post("/orders/{order_id}/offers/{offer_id}/decision")
async def decide(order_id: ResourceId, offer_id: ResourceId, body: Decision, db: DB, user: User):
    if user.admin:
        raise HTTPException(403, "Решение принимает клиент")
    order = await accessible(db, user, order_id, True)
    offer = await db.get(Offer, offer_id)
    if (
        not offer
        or offer.order_id != order.id
        or offer.status != "open"
        or order.status != "offered"
    ):
        raise HTTPException(409, "Предложение уже закрыто или заменено")
    offer.status = "accepted" if body.accepted else "declined"
    if not body.accepted:
        offer.comment = body.comment.strip()
    return await advance(db, order, user, offer.status, offer.id)


@staff_router.post("/orders/{order_id}/sync")
async def retry_disk(order_id: ResourceId, db: DB, user: Admin):
    order = await accessible(db, user, order_id, True)
    if settings.storage_provider != "yandex" or order.disk_status == "pending":
        raise HTTPException(409, "Синхронизация отключена или уже выполняется")
    await db.execute(
        update(Job)
        .where(
            Job.kind == "disk", Job.payload["order_id"].as_integer() == order.id, Job.due.is_(None)
        )
        .values(due=now(), attempts=0, error=None)
    )
    if order.disk_status != "failed":
        enqueue(db, "disk", order_id=order.id)
    order.disk_status = "pending"
    await db.commit()
    return {"ok": True}
