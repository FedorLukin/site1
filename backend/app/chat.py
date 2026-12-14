from fastapi import APIRouter, Form, HTTPException
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from .auth import DB, User
from .files import discard, save_files
from .models import Attachment, Message, ReadMark
from .orders import Key, Uploads, accessible, attach

router = APIRouter(tags=["Переписка"])


@router.get("/orders/{order_id}/messages")
async def messages(order_id: int, db: DB, user: User, after_id: int = 0):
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
    order_id: int,
    db: DB,
    user: User,
    key: Key,
    text: str = Form("", max_length=5000),
    files: Uploads = None,
):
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
async def mark_read(order_id: int, message_id: int, db: DB, user: User):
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
