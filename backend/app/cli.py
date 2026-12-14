import argparse
import asyncio
from getpass import getpass

import pyotp
from pydantic import ValidationError
from sqlalchemy import select

from .auth import Address, hasher
from .db import sessions
from .models import Account


def read_email(argument: str | None) -> str:
    while True:
        value = argument if argument is not None else input("Email: ")
        try:
            return Address(email=value.strip()).email.lower()
        except ValidationError:
            message = "Некорректный email. Проверьте раскладку и введите адрес заново."
            if argument is not None:
                raise SystemExit(message) from None
            print(message)


async def create_admin(email: str):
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
    parser = argparse.ArgumentParser(description="Создание администратора SlyWork")
    parser.add_argument("--email", help="Email администратора")
    try:
        asyncio.run(create_admin(read_email(parser.parse_args().email)))
    except (EOFError, KeyboardInterrupt):
        raise SystemExit("Создание администратора прервано.") from None
