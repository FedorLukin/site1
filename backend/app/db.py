from collections.abc import AsyncIterator
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine


class Settings(BaseSettings):
    database_url: str
    staff_path: str = Field(default="workbench-7d3f92", pattern=r"^[a-z][a-z0-9-]{9,63}$")
    file_root: Path = Path("/data/files")
    trust_gateway: bool = False
    yandex_client_id: str = ""
    yandex_credentials: Path = Path("/data/oauth/disk.json")
    storage_provider: Literal["local", "yandex"] = "local"
    yandex_disk_token: SecretStr = SecretStr("")
    smtp_host: str = "mailpit"
    smtp_port: int = 1025
    admin_email: str = "orders@slywork.test"
    public_url: str = "http://localhost:8080"


settings = Settings()
engine = create_async_engine(settings.database_url, pool_pre_ping=True, hide_parameters=True)
sessions = async_sessionmaker(engine, expire_on_commit=False)


async def database() -> AsyncIterator[AsyncSession]:
    async with sessions() as session:
        yield session
