import asyncio
import logging
import smtplib
from datetime import timedelta
from email.message import EmailMessage
from uuid import UUID

import httpx
from sqlalchemy import delete, select
from sqlalchemy.exc import SQLAlchemyError

from .auth import digest, now
from .db import sessions, settings
from .disk import Disk, sync_order
from .disk_auth import maintain_tokens
from .models import (
    Account,
    Attachment,
    Item,
    Job,
    LoginSession,
    Offer,
    Order,
    Verification,
)

logger = logging.getLogger(__name__)
RETRIES = (30, 120, 600, 1800, 7200)
LABELS = {
    "pending": "Заявка получена",
    "review": "На рассмотрении",
    "offered": "Сформировано предложение",
    "accepted": "Предложение принято",
    "declined": "Предложение отклонено",
    "in_progress": "В работе",
    "ready": "Готово",
    "delivered": "Сдано",
    "rejected": "Отказано",
}


def send(recipient, subject, body):
    message = EmailMessage()
    message["From"] = "SlyWork <notify@slywork.test>"
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(body)
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as smtp:
        smtp.send_message(message)


async def order_mail(db, payload):
    order = await db.get(Order, payload["order_id"])
    status = payload["status"]
    title = f"SlyWork · Заказ №{order.id} · {LABELS[status]}"
    parts = await db.scalars(select(Item).where(Item.order_id == order.id).order_by(Item.id))
    files = await db.scalars(
        select(Attachment.name).where(
            Attachment.order_id == order.id, Attachment.message_id.is_(None)
        )
    )
    lines = [title, order.full_name, order.phone, order.email, order.description, "Состав заказа"]
    lines.extend(f"{part.name} — {part.quantity} шт." for part in parts)
    lines.extend(f"Файл — {name}" for name in files)
    if status in {"offered", "accepted", "declined"}:
        offer = await db.get(Offer, payload["offer_id"])
        if status == "offered" and offer.status != "open":
            return
        rub, kop = divmod(offer.price_kopecks, 100)
        lines.extend(
            [f"Стоимость — {rub},{kop:02d} ₽", f"Срок — {offer.lead_time}", offer.comment or ""]
        )
    if status == "rejected":
        lines.append("Причина отказа — " + order.rejection_reason)
    registered = await db.scalar(select(Account.id).where(Account.customer_id == order.customer_id))
    link = settings.public_url + "/account?order=" + str(order.id)
    if not registered:
        lines.append("Зарегистрируйтесь с этой почтой, чтобы открыть чат и принять предложение.")
    lines.append(link)
    return order.email, title, "\n".join(lines)


async def process(db, job):
    payload = job.payload
    if job.kind in ("disk", "restore"):
        async with httpx.AsyncClient(timeout=90, follow_redirects=False, trust_env=False) as client:
            disk = await Disk.open(client)
            if job.kind == "restore":
                file = await db.get(Attachment, UUID(payload["file_id"]))
                if file:
                    await disk.restore(file)
            else:
                await sync_order(db, payload["order_id"], disk)
        return
    if job.kind == "code":
        check = await db.get(Verification, payload["email"])
        if check and check.expires > now() and digest(payload["code"]) == check.digest:
            await asyncio.to_thread(
                send,
                payload["email"],
                "Код регистрации SlyWork",
                f"Код регистрации — {payload['code']}. Действует 10 минут.",
            )
    elif job.kind == "order":
        mail = await order_mail(db, payload)
        if mail:
            await asyncio.to_thread(send, *mail)
    elif job.kind == "admin":
        title = f"Заказ №{payload['order_id']} · {LABELS[payload['status']]}"
        link = f"{settings.public_url}/{settings.staff_path}?order={payload['order_id']}"
        await asyncio.to_thread(send, settings.admin_email, title, title + "\n" + link)
    else:
        raise ValueError("Invalid job")


async def run_one(kinds):
    async with sessions.begin() as db:
        job = await db.scalar(
            select(Job)
            .where(Job.due <= now(), Job.kind.in_(kinds))
            .order_by(Job.due, Job.id)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if not job:
            return False
        try:
            async with db.begin_nested():
                await process(db, job)
        except Exception as exc:  # noqa: BLE001 - record failures without leaking job data
            job.error = type(exc).__name__
            if isinstance(exc, httpx.HTTPStatusError):
                job.error += f" HTTP {exc.response.status_code}"
            logger.warning("Job %s (%s): %s", job.id, job.kind, job.error)
            job.attempts += 1
            if job.attempts <= len(RETRIES):
                job.due = now() + timedelta(seconds=RETRIES[job.attempts - 1])
            elif job.kind in ("code", "restore"):
                await db.delete(job)
            else:
                job.due = None
                if job.kind == "disk":
                    order = await db.get(Order, job.payload["order_id"])
                    order.disk_status = "failed"
        else:
            await db.delete(job)
        return True


async def consume(kinds):
    while True:
        try:
            if not await run_one(kinds):
                await asyncio.sleep(1)
        except Exception as exc:  # noqa: BLE001 - isolate the long-running job queues
            logger.error("Worker error: %s", type(exc).__name__)
            await asyncio.sleep(5)


async def cleanup():
    while True:
        try:
            async with sessions.begin() as db:
                await db.execute(delete(LoginSession).where(LoginSession.expires < now()))
                await db.execute(delete(Verification).where(Verification.expires < now()))
        except (SQLAlchemyError, OSError, TimeoutError) as exc:
            logger.error("Cleanup error: %s", type(exc).__name__)
        await asyncio.sleep(86400)


async def main():
    queues = [cleanup(), consume(["order", "admin", "code"])]
    if settings.storage_provider == "yandex":
        queues.extend([consume(["disk"]), consume(["restore"])])
        if settings.yandex_client_id:
            queues.append(maintain_tokens())
    await asyncio.gather(*queues)


if __name__ == "__main__":
    asyncio.run(main())
