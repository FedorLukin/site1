import argparse
import asyncio
import hashlib
import os
import re
import shutil
import tempfile
from pathlib import Path

import httpx
from sqlalchemy import select

from .db import settings
from .disk_auth import connect, credentials
from .models import Attachment, Customer, Message, Order

API = "https://cloud-api.yandex.net/v1/disk/resources"


async def stream(path: Path):
    with path.open("rb") as file:
        while chunk := await asyncio.to_thread(file.read, 1024 * 1024):
            yield chunk


def transfer_url(href: str, *, download=False):
    url = httpx.URL(href)
    host = url.host.lower()
    if (
        url.scheme != "https"
        or url.userinfo
        or url.port not in (None, 443)
        or not host.endswith((".yandex.net", ".yandex.ru", ".yandex.com"))
    ):
        raise ValueError("Недопустимый адрес хранилища")
    if download and host not in {
        "downloader.disk.yandex.ru",
        "downloader.disk.yandex.com",
        "downloader.disk.yandex.net",
        "downloader.dst.yandex.ru",
        "downloader.dst.yandex.net",
        "downloader.dst.yandex.com",
    }:
        raise ValueError("Недопустимый адрес загрузчика")
    return url


class Disk:
    @classmethod
    async def open(cls, client):
        return cls(client, await credentials(client))

    def __init__(self, client: httpx.AsyncClient, token=None):
        token = token or settings.yandex_disk_token.get_secret_value()
        if not token:
            raise RuntimeError("Укажите YANDEX_DISK_TOKEN в .env")
        self.client = client
        self.auth = {"Authorization": "OAuth " + token}

    async def metadata(self, path):
        response = await self.client.get(API, headers=self.auth, params={"path": path})
        if response.status_code == 404:
            return None
        response.raise_for_status()
        return response.json()

    async def mkdir(self, path):
        response = await self.client.put(API, headers=self.auth, params={"path": path})
        if response.status_code == 409:
            existing = await self.metadata(path)
            if existing and existing["type"] == "dir":
                return
        response.raise_for_status()

    async def upload(self, path, file):
        metadata = await self.metadata(path)
        if metadata is None:
            response = await self.client.get(
                API + "/upload", headers=self.auth, params={"path": path, "overwrite": "false"}
            )
            response.raise_for_status()
            href = transfer_url(response.json()["href"])
            # The upload URL carries its own authorization.
            uploaded = await self.client.put(
                href,
                follow_redirects=False,
                content=stream(settings.file_root / str(file.id)),
                headers={"Content-Length": str(file.size)},
            )
            uploaded.raise_for_status()
            metadata = await self.metadata(path)
        if (
            not metadata
            or metadata.get("sha256") != file.sha256
            or metadata.get("size") != file.size
        ):
            raise ValueError("Uploaded file verification failed")

    async def restore(self, file):
        root = settings.file_root
        destination = root / str(file.id)
        if destination.is_file() and destination.stat().st_size == file.size:
            return
        if not file.disk_path or not file.disk_path.startswith("app:/Клиенты/"):
            raise ValueError("Отсутствует путь к резервной копии")
        root.mkdir(exist_ok=True, parents=True)
        if shutil.disk_usage(root).free < file.size + 256 * 1024**2:
            raise OSError("Недостаточно места для восстановления")
        # Never persist signed URLs. Every job attempt obtains a fresh one.
        response = await self.client.get(
            API + "/download", headers=self.auth, params={"path": file.disk_path}
        )
        response.raise_for_status()
        url = transfer_url(response.json()["href"], download=True)
        for hop in range(4):
            # The signed storage redirect must never receive the account token.
            headers = self.auth if hop == 0 else {}
            async with self.client.stream(
                "GET", url, headers=headers, follow_redirects=False
            ) as remote:
                if remote.status_code in {301, 302, 303, 307, 308}:
                    url = transfer_url(str(url.join(remote.headers["location"])))
                    if not url.host.endswith(".storage.yandex.net"):
                        raise ValueError("Недопустимое перенаправление Диска")
                    continue
                remote.raise_for_status()
                await verified_copy(remote, destination, file)
                return
        raise ValueError("Слишком много перенаправлений")


async def verified_copy(remote, destination, file):
    checksum = hashlib.sha256()
    size = 0
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as tmp:
        try:
            async for chunk in remote.aiter_bytes(1024 * 1024):
                size += len(chunk)
                if size > file.size:
                    raise ValueError("Размер копии превышает ожидаемый")
                checksum.update(chunk)
                await asyncio.to_thread(tmp.write, chunk)
            if size != file.size or checksum.hexdigest() != file.sha256:
                raise ValueError("Контрольная сумма файла не совпадает")
            tmp.flush()
            await asyncio.to_thread(os.fsync, tmp.fileno())
            os.replace(tmp.name, destination)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


async def sync_order(db, order_id, disk):
    order = await db.get(Order, order_id)
    customer = await db.get(Customer, order.customer_id)
    name = re.sub(r'[\\/:*?"<>|]', "_", customer.folder_name).strip(" .")[:80] or "Клиент"
    client = f"app:/Клиенты/{name} id-{customer.id}"
    folder = f"{client}/Заказ №{order.id}"
    for path in ["app:/Клиенты", folder.rsplit("/", 1)[0], folder]:
        await disk.mkdir(path)
    metadata = await disk.metadata(folder)
    order.disk_folder = metadata["path"].removeprefix("disk:/")
    files = await db.scalars(
        select(Attachment).where(Attachment.order_id == order_id, Attachment.disk_path.is_(None))
    )
    created = set()
    for file in files:
        category = "Файлы заказа"
        if file.message_id:
            msg = await db.get(Message, file.message_id)
            category = "Отправленные" if msg.is_admin else "Полученные"
        subfolder = f"{folder}/{category}"
        if subfolder not in created:
            await disk.mkdir(subfolder)
            created.add(subfolder)
        original = Path(file.name)
        destination = f"{subfolder}/{original.stem}_{file.id}{original.suffix}"
        await disk.upload(destination, file)
        file.disk_path = destination
    order.disk_status = "synced"


async def check():
    parser = argparse.ArgumentParser(description="Подключение Яндекс Диска")
    parser.add_argument("command", choices=["check", "connect"], default="check", nargs="?")
    command = parser.parse_args().command
    try:
        async with httpx.AsyncClient(timeout=20, trust_env=False) as client:
            if command == "connect":
                await connect(client)
            disk = await Disk.open(client)
            root = await disk.metadata("app:/")
            if not root or root["type"] != "dir":
                raise SystemExit("Папка приложения недоступна")
            print("Папка приложения доступна:", root["path"])
    except httpx.HTTPStatusError as exc:
        raise SystemExit(
            f"Яндекс вернул HTTP {exc.response.status_code}. Проверьте доступ и настройки приложения."
        ) from None
    except FileNotFoundError:
        raise SystemExit("Сначала выполните python -m app.disk connect") from None
    except (httpx.HTTPError, ValueError, RuntimeError, KeyError) as exc:
        raise SystemExit(
            "Не удалось подключиться к Диску. Проверьте сеть и параметры OAuth. "
            + type(exc).__name__
        ) from None


if __name__ == "__main__":
    asyncio.run(check())
