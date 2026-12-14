import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, Cookie, Depends, HTTPException, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from .db import database, settings
from .models import Account, Customer, Job, LoginSession, Verification

router = APIRouter(prefix="/auth", tags=["Аккаунт"])
DB = Annotated[AsyncSession, Depends(database)]
hasher = PasswordHasher()
dummy_hash = hasher.hash(secrets.token_hex())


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


async def session_account(db: DB, sly_session: Annotated[str | None, Cookie()] = None):
    if not sly_session:
        return None
    return await db.scalar(
        select(Account)
        .join(LoginSession)
        .where(LoginSession.digest == digest(sly_session), LoginSession.expires > now())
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
            account_id=user.id, digest=digest(token), expires=now() + timedelta(seconds=ttl)
        )
    )
    await db.execute(delete(LoginSession).where(LoginSession.expires < now()))
    await db.commit()
    response.set_cookie(
        "sly_session",
        token,
        max_age=ttl,
        httponly=True,
        samesite="lax",
        secure=settings.public_url.startswith("https://"),
    )
    return {"email": user.email, "admin": user.admin}


@router.post("/register")
async def register(body: Credentials, db: DB, response: Response):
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
        password_hash=await run_in_threadpool(hasher.hash, body.password),
    )
    db.add(user)
    await db.delete(check)
    await db.flush()
    return await issue_session(db, response, user)


@router.post("/login")
async def login(body: Credentials, db: DB, response: Response):
    user = await db.scalar(
        select(Account).where(Account.email == body.email.lower()).with_for_update()
    )
    error = HTTPException(401, "Проверьте почту, пароль и код администратора")
    try:
        await run_in_threadpool(
            hasher.verify, user.password_hash if user else dummy_hash, body.password
        )
    except VerifyMismatchError:
        raise error
    if not user:
        raise error
    if user.admin:
        otp = pyotp.TOTP(user.totp_secret)
        instant = now()
        counter = otp.timecode(instant)
        if counter <= (user.last_totp or 0) or not otp.verify(body.code, for_time=instant):
            raise error
        user.last_totp = counter
    return await issue_session(db, response, user)


@router.get("/me")
async def profile(user: User, db: DB):
    customer = await db.get(Customer, user.customer_id) if user.customer_id else None
    return {
        "email": user.email,
        "admin": user.admin,
        "full_name": customer.full_name if customer else "",
        "phone": customer.phone if customer else "",
    }


@router.post("/logout")
async def logout(db: DB, response: Response, sly_session: Annotated[str | None, Cookie()] = None):
    if sly_session:
        await db.execute(delete(LoginSession).where(LoginSession.digest == digest(sly_session)))
        await db.commit()
    response.delete_cookie("sly_session")
    return {"ok": True}
