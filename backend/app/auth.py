import hashlib
import secrets
from asyncio import Semaphore
from datetime import UTC, datetime, timedelta
from typing import Annotated

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from .db import database, settings
from .models import Account, Customer, Job, LoginSession, Verification

router = APIRouter(prefix="/auth", tags=["Аккаунт"])
staff_router = APIRouter(prefix="/auth")
sessions_router = APIRouter(prefix="/auth", tags=["Сессия"])
STAFF_PREFIX = f"/{settings.staff_path}/api/v1"
DB = Annotated[AsyncSession, Depends(database)]
hasher = PasswordHasher()
dummy_hash = hasher.hash(secrets.token_hex())
password_slots = Semaphore(2)


async def password_work(fn, *args):
    async with password_slots:
        return await run_in_threadpool(fn, *args)


def now():
    return datetime.now(UTC)


def digest(value: str):
    return hashlib.sha256(value.encode()).hexdigest()


def enqueue(db: AsyncSession, kind: str, **payload):
    db.add(Job(kind=kind, payload=payload, due=now()))


async def get_customer(db: AsyncSession, email: str, full_name: str, phone: str):
    stmt = insert(Customer).values(email=email, full_name=full_name, phone=phone)
    await db.execute(stmt.on_conflict_do_nothing(index_elements=[Customer.email]))
    return await db.scalar(select(Customer).where(Customer.email == email).with_for_update())


def staff_request(request: Request) -> bool:
    return request.scope["path"].startswith(STAFF_PREFIX + "/")


def cookie_name(staff: bool) -> str:
    return "sly_staff" if staff else "sly_session"


def session_digest(token: str, staff: bool) -> str:
    # Preserve customer sessions and invalidate staff tokens from the old shared login.
    return digest(f"staff:{settings.staff_path}:{token}" if staff else token)


async def session_account(db: DB, request: Request):
    staff = staff_request(request)
    token = request.cookies.get(cookie_name(staff))
    if not token:
        return None
    return await db.scalar(
        select(Account)
        .join(LoginSession)
        .where(
            LoginSession.digest == session_digest(token, staff),
            LoginSession.expires > now(),
            Account.totp_secret.is_not(None) if staff else Account.totp_secret.is_(None),
        )
    )


OptionalUser = Annotated[Account | None, Depends(session_account)]


async def require_account(user: OptionalUser):
    if user is None:
        raise HTTPException(401, "Войдите в личный кабинет")
    return user


User = Annotated[Account, Depends(require_account)]


async def require_admin(user: User):
    if not user.admin:
        raise HTTPException(403, "Требуются права администратора")
    return user


Admin = Annotated[Account, Depends(require_admin)]


class Address(BaseModel):
    email: EmailStr


class Credentials(Address):
    password: str = Field(min_length=10, max_length=128)


class Registration(Credentials):
    code: str = Field(pattern=r"^[0-9]{6}$")


class StaffCredentials(Credentials):
    code: str = Field(default="", max_length=6)


@router.post("/code", status_code=202)
async def send_code(body: Address, db: DB):
    email = body.email.lower()
    code = f"{secrets.randbelow(1_000_000):06}"
    expires = now() + timedelta(minutes=10)
    values = {"email": email, "digest": digest(code), "expires": expires, "attempts": 5}
    stmt = (
        insert(Verification)
        .values(**values)
        .on_conflict_do_update(
            index_elements=[Verification.email],
            set_=values,
            where=Verification.expires < expires - timedelta(minutes=1),
        )
        .returning(Verification.email)
    )
    if await db.scalar(stmt):
        enqueue(db, "code", email=email, code=code)
        await db.commit()
    return {"ok": True}


async def issue_session(db, response, user):
    token = secrets.token_urlsafe(32)
    ttl = 8 * 3600 if user.admin else 7 * 86400
    db.add(
        LoginSession(
            account_id=user.id,
            digest=session_digest(token, user.admin),
            expires=now() + timedelta(seconds=ttl),
        )
    )
    await db.execute(delete(LoginSession).where(LoginSession.expires < now()))
    await db.commit()
    response.set_cookie(
        cookie_name(user.admin),
        token,
        path=STAFF_PREFIX if user.admin else "/",
        max_age=ttl,
        httponly=True,
        samesite="lax",
        secure=settings.public_url.startswith("https://"),
    )
    return {"email": user.email, "admin": user.admin}


@router.post("/register")
async def register(body: Registration, db: DB, response: Response):
    email = body.email.lower()
    check = await db.get(Verification, email, with_for_update=True)
    if not check or check.expires <= now() or check.attempts <= 0:
        raise HTTPException(400, "Запросите новый код")
    if not secrets.compare_digest(check.digest, digest(body.code)):
        check.attempts -= 1
        await db.commit()
        raise HTTPException(400, "Проверьте код")
    if await db.scalar(select(Account.id).where(Account.email == email)):
        raise HTTPException(409, "Аккаунт уже существует. Войдите с паролем")
    customer = await get_customer(db, email, "", "")
    user = Account(
        email=email,
        customer_id=customer.id,
        password_hash=await password_work(hasher.hash, body.password),
    )
    db.add(user)
    await db.delete(check)
    await db.flush()
    return await issue_session(db, response, user)


async def authenticate(db: DB, body: Credentials, *, staff: bool) -> Account:
    role = Account.totp_secret.is_not(None) if staff else Account.totp_secret.is_(None)
    user = await db.scalar(
        select(Account).where(Account.email == body.email.lower(), role).with_for_update()
    )
    error = HTTPException(401, "Проверьте данные для входа")
    try:
        await password_work(
            hasher.verify, user.password_hash if user else dummy_hash, body.password
        )
    except VerifyMismatchError:
        raise error
    if not user:
        raise error
    return user


@router.post("/login")
async def login(body: Credentials, db: DB, response: Response):
    user = await authenticate(db, body, staff=False)
    return await issue_session(db, response, user)


@staff_router.post("/login")
async def staff_login(body: StaffCredentials, db: DB, response: Response):
    user = await authenticate(db, body, staff=True)
    otp = pyotp.TOTP(user.totp_secret)
    instant = now()
    counter = otp.timecode(instant)
    if counter <= (user.last_totp or 0) or not otp.verify(body.code, for_time=instant):
        raise HTTPException(401, "Проверьте данные для входа")
    user.last_totp = counter
    return await issue_session(db, response, user)


@sessions_router.get("/me")
async def profile(user: User, db: DB):
    customer = await db.get(Customer, user.customer_id) if user.customer_id else None
    return {
        "email": user.email,
        "admin": user.admin,
        "full_name": customer.full_name if customer else "",
        "phone": customer.phone if customer else "",
    }


@sessions_router.post("/logout")
async def logout(db: DB, request: Request, response: Response):
    staff = staff_request(request)
    name = cookie_name(staff)
    token = request.cookies.get(name)
    if token:
        await db.execute(
            delete(LoginSession).where(LoginSession.digest == session_digest(token, staff))
        )
        await db.commit()
    response.delete_cookie(name, path=STAFF_PREFIX if staff else "/")
    return {"ok": True}
