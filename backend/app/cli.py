import asyncio
from getpass import getpass

import pyotp
from sqlalchemy import select

from .auth import Address, hasher
from .db import sessions
from .models import Account


async def create_admin():
    email = Address(email=input("Email: ")).email.lower()
    async with sessions() as db:
        if await db.scalar(select(Account.id).where(Account.email == email)):
            raise SystemExit("Этот адрес занят")
        password = getpass("Пароль (12–128 знаков): ")
        if not 12 <= len(password) <= 128 or password != getpass("Повторите пароль: "):
            raise SystemExit("Проверьте длину и совпадение паролей")
        secret = pyotp.random_base32()
        print("Добавьте ключ TOTP в приложение-аутентификатор:", secret)
        if not pyotp.TOTP(secret).verify(input("Текущий код: ").strip()):
            raise SystemExit("Неверный код")
        db.add(Account(email=email, password_hash=hasher.hash(password), totp_secret=secret))
        await db.commit()
        print("Администратор создан. Для входа дождитесь следующего кода.")


if __name__ == "__main__":
    asyncio.run(create_admin())
