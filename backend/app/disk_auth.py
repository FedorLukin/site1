"""Worker-only Yandex OAuth credentials. Persist each rotated token pair together."""

import asyncio
import base64
import fcntl
import hashlib
import json
import logging
import os
import secrets
import tempfile
import time
from getpass import getpass
from urllib.parse import urlencode

import httpx

from .db import settings

logger = logging.getLogger(__name__)
TOKEN_URL = "https://oauth.yandex.ru/token"
DAY = 86400
lock = asyncio.Lock()


async def exchange(client, secret, **params):
    response = await client.post(
        TOKEN_URL,
        data=params,
        auth=(settings.yandex_client_id, secret),
        follow_redirects=False,
        timeout=20,
    )
    response.raise_for_status()
    pair = response.json()
    lifetime = int(pair["expires_in"])
    if lifetime <= 0 or not pair.get("access_token") or not pair.get("refresh_token"):
        raise ValueError("Неполный ответ OAuth")
    now = time.time()
    return {
        "client_id": settings.yandex_client_id,
        "secret": secret,
        "access_token": pair["access_token"],
        "refresh_token": pair["refresh_token"],
        "expires": now + lifetime,
        "renew": now + min(85 * DAY, lifetime * 0.8),
    }


def save(data):
    path = settings.yandex_credentials
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as tmp:
        try:
            json.dump(data, tmp)
            tmp.flush()
            os.fsync(tmp.fileno())
            os.replace(tmp.name, path)
            directory = os.open(path.parent, os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        finally:
            if os.path.exists(tmp.name):
                os.unlink(tmp.name)


async def credentials(client, *, code=None, verifier=None, secret=None):
    if not settings.yandex_client_id:
        token = settings.yandex_disk_token.get_secret_value()
        if not token:
            raise RuntimeError("Укажите YANDEX_CLIENT_ID или YANDEX_DISK_TOKEN")
        return token
    path = settings.yandex_credentials
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    async with lock:
        # CLI, maintenance and the job worker may all run at the same time.
        with path.with_suffix(".lock").open("a") as guard:
            await asyncio.to_thread(fcntl.flock, guard, fcntl.LOCK_EX)
            if code:
                pair = await exchange(
                    client,
                    secret,
                    grant_type="authorization_code",
                    code=code,
                    code_verifier=verifier,
                )
                save(pair)
            else:
                pair = json.loads(path.read_text())
                if pair["client_id"] != settings.yandex_client_id:
                    raise RuntimeError("Подключите указанное приложение заново")
                if time.time() >= pair["renew"]:
                    try:
                        pair = await exchange(
                            client,
                            pair["secret"],
                            grant_type="refresh_token",
                            refresh_token=pair["refresh_token"],
                        )
                    except httpx.HTTPError:
                        if time.time() >= pair["expires"]:
                            raise
                        logger.warning("Не удалось обновить OAuth. Используется действующий токен.")
                    else:
                        save(pair)
            return pair["access_token"]


async def connect(client):
    if not settings.yandex_client_id:
        raise SystemExit("Укажите YANDEX_CLIENT_ID в .env и пересоздайте worker")
    verifier = secrets.token_urlsafe(48)
    challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    )
    query = urlencode(
        {
            "response_type": "code",
            "client_id": settings.yandex_client_id,
            "redirect_uri": "https://oauth.yandex.ru/verification_code",
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            "force_confirm": "yes",
        }
    )
    secret = getpass("Client Secret приложения Яндекса: ").strip()
    if not secret:
        raise SystemExit("Не указан Client Secret")
    print("Откройте ссылку под аккаунтом владельца Диска и подтвердите доступ к папке приложения.")
    print("https://oauth.yandex.ru/authorize?" + query)
    code = getpass("Код подтверждения из браузера: ").strip()
    if not code:
        raise SystemExit("Код не введён")
    await credentials(client, code=code, secret=secret, verifier=verifier)


async def maintain_tokens():
    while True:
        try:
            async with httpx.AsyncClient(timeout=20, trust_env=False) as client:
                await credentials(client)
        except (httpx.HTTPError, OSError, RuntimeError, ValueError, KeyError, TypeError) as exc:
            logger.warning("Проверьте подключение Диска (%s)", type(exc).__name__)
        await asyncio.sleep(3600)
