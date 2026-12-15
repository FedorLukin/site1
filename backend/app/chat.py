from fastapi import APIRouter, Form, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from .auth import DB, User
from .files import LimitedUploadRoute, discard, save_files
from .models import Attachment, Message, ReadMark
from .orders import Key, ResourceId, Uploads, accessible, attach

router = APIRouter(route_class=LimitedUploadRoute, tags=["Переписка"])


PAGE_SIZE = 40


@router.get("/orders/{order_id}/chat")
async def chat_page(
    order_id: ResourceId,
    db: DB,
    user: User,
    before_id: int | None = Query(None, gt=0, le=2**63 - 1),
    after_id: int | None = Query(None, ge=0, le=2**63 - 1),
):
    await accessible(db, user, order_id)
    if after_id is not None and before_id is not None:
        raise HTTPException(422, "Выберите одно направление загрузки")
    mark = await db.get(ReadMark, (order_id, user.id))
    last_read = mark.message_id if mark else 0
    base = select(Message).where(Message.order_id == order_id)
    forward = after_id is not None
    if forward:
        stmt = base.where(Message.id > after_id)
    elif before_id:
        stmt = base.where(Message.id < before_id)
    else:
        # Start near the first unread message even after a long absence.
        first_unread = await db.scalar(
            select(func.min(Message.id)).where(
                Message.order_id == order_id, Message.id > last_read, Message.is_admin != user.admin
            )
        )
        stmt = base
        if first_unread:
            start = await db.scalar(
                select(Message.id)
                .where(Message.order_id == order_id, Message.id >= first_unread)
                .order_by(Message.id)
                .offset(PAGE_SIZE)
                .limit(1)
            )
            if start:
                stmt = base.where(Message.id >= first_unread)
                forward = True

    ordering = Message.id if forward else Message.id.desc()
    rows = list(await db.scalars(stmt.order_by(ordering).limit(PAGE_SIZE + 1)))
    has_more = len(rows) > PAGE_SIZE
    rows = rows[:PAGE_SIZE]
    if not forward:
        rows.reverse()
    older = not forward and has_more
    if forward and after_id is None and rows:
        older = bool(
            await db.scalar(
                select(Message.id)
                .where(Message.order_id == order_id, Message.id < rows[0].id)
                .limit(1)
            )
        )
    files = {row.id: [] for row in rows}
    if files:
        attachments = await db.scalars(
            select(Attachment)
            .where(Attachment.order_id == order_id, Attachment.message_id.in_(files.keys()))
            .order_by(Attachment.id)
        )
        for file in attachments:
            files[file.message_id].append({"id": file.id, "name": file.name, "size": file.size})
    return {
        "messages": [
            {
                "id": row.id,
                "text": row.text,
                "is_admin": row.is_admin,
                "created_at": row.created_at,
                "files": files[row.id],
            }
            for row in rows
        ],
        "last_read": last_read,
        "older": older,
        "newer": forward and has_more,
    }


@router.get("/orders/{order_id}/messages")
async def messages(
    order_id: ResourceId, db: DB, user: User, after_id: int = Query(0, ge=0, le=2**63 - 1)
):
    await accessible(db, user, order_id)
    rows = await db.scalars(
        select(Message)
        .where(Message.order_id == order_id, Message.id > after_id)
        .order_by(Message.id)
        .limit(100)
    )
    return [
        {"id": row.id, "text": row.text, "is_admin": row.is_admin, "created_at": row.created_at}
        for row in rows
    ]


@router.post("/orders/{order_id}/messages", status_code=201)
async def send(
    order_id: ResourceId,
    db: DB,
    user: User,
    key: Key,
    text: str = Form("", max_length=5000),
    files: Uploads = None,
):
    if chr(0) in text:
        raise HTTPException(422, "Недопустимый символ в сообщении")
    if not text.strip() and not files:
        raise HTTPException(422, "Введите сообщение или прикрепите файл")
    order = await accessible(db, user, order_id, True)
    prior = await db.scalar(
        select(Message).where(
            Message.order_id == order_id, Message.request_id == key, Message.account_id == user.id
        )
    )
    attachments = await save_files(files or [])
    if prior:
        original = await db.scalars(select(Attachment).where(Attachment.message_id == prior.id))
        previous = sorted((file.name, file.sha256) for file in original)
        current = sorted((file.name, file.sha256) for file in attachments)
        discard(attachments)
        if prior.text != text.strip() or previous != current:
            raise HTTPException(409, "Это сообщение уже отправлено. Проверьте чат")
        return {"id": prior.id}
    row = Message(
        order_id=order_id,
        text=text.strip(),
        account_id=user.id,
        is_admin=user.admin,
        request_id=key,
    )
    db.add(row)
    await db.flush()
    attach(db, order, attachments, row.id)
    await db.commit()
    return {"id": row.id}


@router.post("/orders/{order_id}/read/{message_id}")
async def mark_read(order_id: ResourceId, message_id: ResourceId, db: DB, user: User):
    await accessible(db, user, order_id)
    message = await db.get(Message, message_id)
    if not message or message.order_id != order_id:
        raise HTTPException(404)
    stmt = insert(ReadMark).values(order_id=order_id, account_id=user.id, message_id=message_id)
    await db.execute(
        stmt.on_conflict_do_update(
            index_elements=[ReadMark.order_id, ReadMark.account_id],
            set_={"message_id": func.greatest(message_id, ReadMark.message_id)},
        )
    )
    await db.commit()
    return {"ok": True}
