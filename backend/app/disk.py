import asyncio
import re
from pathlib import Path

import httpx
from sqlalchemy import select

from .db import settings
from .models import Attachment, Customer, Message, Order

API = "https://cloud-api.yandex.net/v1/disk/resources"


async def stream(path: Path):
    with path.open("rb") as file:
        while chunk := await asyncio.to_thread(file.read, 1024 * 1024):
            yield chunk


class Disk:
    def __init__(self, client: httpx.AsyncClient):
        token = settings.yandex_disk_token.get_secret_value()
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
            href = response.json()["href"]
            if httpx.URL(href).scheme != "https":
                raise ValueError("Invalid upload URL")
            # The upload URL carries its own authorization.
            uploaded = await self.client.put(
                href,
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
    async with httpx.AsyncClient(timeout=20) as client:
        root = await Disk(client).metadata("app:/")
        if not root or root["type"] != "dir":
            raise SystemExit("Папка приложения недоступна")
        print("Папка приложения доступна:", root["path"])


if __name__ == "__main__":
    asyncio.run(check())
