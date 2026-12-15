from datetime import datetime
from typing import ClassVar
from uuid import UUID, uuid4

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    type_annotation_map: ClassVar = {datetime: DateTime(timezone=True)}


class Entity(Base):
    __abstract__ = True
    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Customer(Entity):
    __tablename__ = "customers"
    email: Mapped[str] = mapped_column(unique=True)
    folder_name: Mapped[str | None]
    full_name: Mapped[str]
    phone: Mapped[str]


class Account(Entity):
    __tablename__ = "accounts"
    email: Mapped[str] = mapped_column(unique=True)
    password_hash: Mapped[str]
    customer_id: Mapped[int | None] = mapped_column(ForeignKey("customers.id"), unique=True)
    totp_secret: Mapped[str | None]
    last_totp: Mapped[int | None] = mapped_column(BigInteger)
    __table_args__ = (CheckConstraint("(customer_id IS NULL) = (totp_secret IS NOT NULL)"),)

    @property
    def admin(self) -> bool:
        return self.totp_secret is not None


class LoginSession(Base):
    __tablename__ = "sessions"
    digest: Mapped[str] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id", ondelete="CASCADE"))
    expires: Mapped[datetime] = mapped_column(index=True)


class Verification(Base):
    __tablename__ = "verifications"
    email: Mapped[str] = mapped_column(primary_key=True)
    digest: Mapped[str]
    expires: Mapped[datetime]
    attempts: Mapped[int]


class Order(Entity):
    __tablename__ = "orders"
    __table_args__ = (
        Index("ix_orders_customer_date", "customer_id", "created_at", "id"),
        Index("ix_orders_date", "created_at", "id"),
    )
    customer_id: Mapped[int] = mapped_column(ForeignKey("customers.id"), index=True)
    request_id: Mapped[UUID] = mapped_column(unique=True)
    fingerprint: Mapped[str]
    full_name: Mapped[str]
    email: Mapped[str]
    phone: Mapped[str]
    description: Mapped[str]
    status: Mapped[str] = mapped_column(default="pending", index=True)
    version: Mapped[int] = mapped_column(default=1)
    rejection_reason: Mapped[str | None]
    disk_folder: Mapped[str | None]
    disk_status: Mapped[str] = mapped_column(default="local")


class Item(Entity):
    __tablename__ = "items"
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), index=True)
    name: Mapped[str]
    quantity: Mapped[int]
    __table_args__ = (CheckConstraint("quantity >= 1"),)


class Offer(Entity):
    __tablename__ = "offers"
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), index=True)
    price_kopecks: Mapped[int] = mapped_column(BigInteger)
    lead_time: Mapped[str]
    status: Mapped[str] = mapped_column(default="open")
    comment: Mapped[str | None]
    __table_args__ = (CheckConstraint("price_kopecks > 0"),)


class Message(Entity):
    __tablename__ = "messages"
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), index=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"))
    text: Mapped[str]
    is_admin: Mapped[bool]
    request_id: Mapped[UUID]
    __table_args__ = (
        UniqueConstraint("order_id", "account_id", "request_id"),
        Index("ix_messages_order_cursor", "order_id", "id"),
    )


class ReadMark(Base):
    __tablename__ = "read_marks"
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), primary_key=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id"))


class Attachment(Base):
    __tablename__ = "attachments"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), index=True)
    message_id: Mapped[int | None] = mapped_column(ForeignKey("messages.id"))
    name: Mapped[str]
    size: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str]
    disk_path: Mapped[str | None]


class Event(Entity):
    __tablename__ = "events"
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), index=True)
    account_id: Mapped[int | None] = mapped_column(ForeignKey("accounts.id"))
    status: Mapped[str]
    version: Mapped[int]
    __table_args__ = (UniqueConstraint("order_id", "version"),)


class Job(Entity):
    __tablename__ = "jobs"
    kind: Mapped[str]
    payload: Mapped[dict] = mapped_column(JSONB)
    attempts: Mapped[int] = mapped_column(default=0)
    due: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    error: Mapped[str | None]
