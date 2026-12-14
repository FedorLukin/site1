import hashlib
import os
import re
import shutil
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool

from .db import settings
from .models import Attachment

EXTENSIONS = {
    "step",
    "stp",
    "stl",
    "iges",
    "igs",
    "obj",
    "3mf",
    "dxf",
    "dwg",
    "pdf",
    "m3d",
    "a3d",
    "cdw",
    "sldprt",
    "sldasm",
    "slddrw",
    "png",
    "jpg",
    "jpeg",
    "webp",
}
MB = 1024 * 1024


def copy_file(source, destination: Path, limit: int):
    sha = hashlib.sha256()
    size = 0
    with destination.open("xb") as target:
        while chunk := source.read(MB):
            size += len(chunk)
            if size > limit:
                raise HTTPException(413, "Превышен допустимый размер вложения")
            sha.update(chunk)
            target.write(chunk)
        if not size:
            raise HTTPException(422, "Пустой файл")
        target.flush()
        os.fsync(target.fileno())
    return size, sha.hexdigest()


async def save_files(files: list[UploadFile]):
    if len(files) > 20:
        raise HTTPException(413, "Допускается до 20 файлов")
    root = settings.file_root
    root.mkdir(exist_ok=True, parents=True)
    total = sum(file.size or 0 for file in files)
    if total > 500 * MB:
        raise HTTPException(413, "Суммарный размер файлов превышает 500 МБ")
    if files and shutil.disk_usage(root).free < total + 256 * MB:
        raise HTTPException(507, "Хранилище заполнено. Попробуйте позже")
    attachments = []
    remaining = 500 * MB
    try:
        for file in files:
            name = (file.filename or "").strip()
            suffix = Path(name).suffix[1:].lower()
            if (
                not name
                or len(name.encode()) > 195
                or suffix not in EXTENSIONS
                or re.search(r'[\x00-\x1f/\\:*?"<>|]', name)
            ):
                raise HTTPException(
                    422,
                    "Проверьте имя и формат файла. Принимаем чертежи, модели, PDF и изображения",
                )
            attachment = Attachment(id=uuid4(), name=name)
            attachments.append(attachment)
            size, checksum = await run_in_threadpool(
                copy_file, file.file, root / str(attachment.id), min(remaining, 200 * MB)
            )
            attachment.size = size
            attachment.sha256 = checksum
            remaining -= size
        return attachments
    except BaseException:
        discard(attachments)
        raise


def discard(attachments):
    for file in attachments:
        (settings.file_root / str(file.id)).unlink(missing_ok=True)
