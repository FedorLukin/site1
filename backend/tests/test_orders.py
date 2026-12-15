import asyncio
import hashlib
import json
import re
from datetime import timedelta
from uuid import uuid4

import httpx
import pyotp
import pytest
import pytest_asyncio
from app import worker
from app.auth import digest, hasher, now
from app.db import engine, sessions, settings
from app.disk import Disk, sync_order
from app.main import app, attempts
from app.models import Account, Base, Job, LoginSession, Message, Order
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import create_async_engine


@pytest_asyncio.fixture
async def sandbox(tmp_path, monkeypatch):
    schema = "test_" + uuid4().hex
    async with engine.begin() as conn:
        await conn.execute(text(f"CREATE SCHEMA {schema}"))
    local = create_async_engine(
        settings.database_url, connect_args={"server_settings": {"search_path": schema}}
    )
    async with local.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions.configure(bind=local)
    attempts.clear()
    monkeypatch.setattr(settings, "file_root", tmp_path)
    monkeypatch.setattr(settings, "storage_provider", "local")
    monkeypatch.setattr(settings, "public_url", "http://localhost:8080")
    mail = []
    monkeypatch.setattr(worker, "send", lambda *args: mail.append(args))
    try:
        yield mail
    finally:
        sessions.configure(bind=engine)
        await local.dispose()
        async with engine.begin() as conn:
            await conn.execute(text(f"DROP SCHEMA {schema} CASCADE"))
        await engine.dispose()


def browser(staff=False):
    prefix = f"/{settings.staff_path}" if staff else ""
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url=f"http://localhost:8080{prefix}/api/v1/",
        headers={"X-SlyWork": "1"},
    )


async def register(client, email, mail):
    assert (await client.post("auth/code", json={"email": email})).status_code == 202
    assert await worker.run_one(["code"])
    code = re.search(r"\d{6}", mail[-1][-1])[0]
    payload = {"email": email, "password": "secure-testing", "code": code}
    assert (await client.post("auth/register", json=payload)).status_code == 200
    assert (await client.post("auth/register", json=payload)).status_code == 400


async def admin(client):
    secret = pyotp.random_base32()
    async with sessions.begin() as db:
        db.add(
            Account(
                email="admin@example.org",
                password_hash=hasher.hash("admin-testing"),
                totp_secret=secret,
            )
        )
    payload = {"email": "admin@example.org", "password": "admin-testing"}
    assert (await client.post("auth/login", json=payload)).status_code == 401
    payload["code"] = pyotp.TOTP(secret).now()
    assert (await client.post("auth/login", json=payload)).status_code == 200
    assert (await client.post("auth/login", json=payload)).status_code == 401


def submit(client, key, qty=100):
    data = {
        "email": "Test@example.org",
        "phone": "+7 999 123 45 67",
        "full_name": "Иван Петров",
        "description": "Чертёж",
        "items": [{"name": "Вал", "quantity": qty}, {"quantity": 1}],
    }
    return client.post(
        "orders",
        data={"data": json.dumps(data)},
        headers={"Idempotency-Key": key},
        files=[("files", ("вал.step", b"model")), ("files", ("вал.step", b"revision"))],
    )


@pytest.mark.asyncio
async def test_guest_through_delivery(sandbox):
    async with browser() as owner, browser() as stranger, browser(staff=True) as staff:
        key = str(uuid4())
        assert (await submit(owner, key, 0)).status_code == 422
        first, retry = await asyncio.gather(submit(owner, key), submit(owner, key))
        assert first.status_code == retry.status_code == 201
        assert first.json() == retry.json()
        assert (await submit(owner, key, 1)).status_code == 409
        path = f"orders/{first.json()['id']}"
        assert (await owner.get(path)).status_code == 401
        assert await worker.run_one(["order"])
        assert "100 шт." in sandbox[-1][-1] and "Зарегистрируйтесь" in sandbox[-1][-1]
        assert settings.staff_path not in sandbox[-1][-1]
        assert await worker.run_one(["admin"])
        assert sandbox[-1][0] == settings.admin_email
        assert f"/{settings.staff_path}?order={first.json()['id']}" in sandbox[-1][-1]
        await admin(staff)
        assert len((await staff.get("orders")).json()) == 1
        assert (
            await staff.post(path + "/status", json={"version": 1, "status": "review"})
        ).status_code == 200
        proposal = {"version": 2, "price_kopecks": 1200050, "lead_time": "5 дней"}
        assert (await staff.post(path + "/offers", json=proposal)).status_code == 200
        assert await worker.run_one(["order"])
        assert await worker.run_one(["order"])
        assert "12000,50" in sandbox[-1][-1] and "5 дней" in sandbox[-1][-1]
        await register(owner, "test@example.org", sandbox)
        await register(stranger, "other@example.org", sandbox)
        info = (await owner.get(path)).json()
        assert info["items"][1]["name"] == "Деталь 2"
        assert "customer_folder" not in info
        assert (await stranger.get(path)).status_code == 404
        assert (await stranger.get(path + "/messages")).status_code == 404
        assert (await owner.post(path + "/offers", json=proposal)).status_code == 404
        contents = []
        for f in info["files"]:
            url = "files/" + f["id"]
            assert (await stranger.get(url)).status_code == 404
            contents.append((await owner.get(url)).content)
        assert sorted(contents) == [b"model", b"revision"]
        proposal["version"] = 3
        assert (await staff.post(path + "/offers", json=proposal)).status_code == 200

        async def decide(offer_id, accepted):
            return await owner.post(
                f"{path}/offers/{offer_id}/decision", json={"accepted": accepted}
            )

        assert (await decide(info["offers"][0]["id"], True)).status_code == 409
        last = (await owner.get(path)).json()["offers"][-1]
        assert (await decide(last["id"], False)).status_code == 200
        proposal["version"] = 5
        assert (await staff.post(path + "/offers", json=proposal)).status_code == 200
        last = (await owner.get(path)).json()["offers"][-1]
        decisions = await asyncio.gather(decide(last["id"], True), decide(last["id"], False))
        assert sorted(r.status_code for r in decisions) == [200, 409]
        if (await owner.get(path)).json()["status"] == "declined":
            proposal["version"] = 7
            await staff.post(path + "/offers", json=proposal)
            last = (await owner.get(path)).json()["offers"][-1]
            assert (await decide(last["id"], True)).status_code == 200
        for status in ["in_progress", "ready", "delivered"]:
            version = (await owner.get(path)).json()["version"]
            response = await staff.post(
                path + "/status", json={"version": version, "status": status}
            )
            assert response.json()["status"] == status
        sent = await staff.post(
            path + "/messages",
            data={"text": "Схема"},
            files={"files": ("схема.pdf", b"%PDF-1.6 example")},
            headers={"Idempotency-Key": str(uuid4())},
        )
        assert sent.status_code == 201
        assert (await owner.get("orders")).json()[0]["unread"] == 1
        await owner.post(path + "/read/" + str(sent.json()["id"]))
        assert (await owner.get("orders")).json()[0]["unread"] == 0
        await owner.post("auth/logout")
        assert (await owner.get(path)).status_code == 401


@pytest.mark.asyncio
async def test_disk_resume_and_email_outage(sandbox, monkeypatch):
    from pydantic import SecretStr

    monkeypatch.setattr(settings, "yandex_disk_token", SecretStr("test-only"))
    monkeypatch.setattr(settings, "storage_provider", "yandex")
    async with browser() as client:
        order_id = (await submit(client, str(uuid4()))).json()["id"]

    def offline(*args):
        raise ConnectionError

    monkeypatch.setattr(worker, "send", offline)
    await worker.run_one(["order"])
    async with sessions() as db:
        job = await db.scalar(select(Job).where(Job.kind == "order"))
        assert job.attempts == 1 and job.due
        assert await db.get(Order, order_id)
    remote = {}
    uploads = []

    def yandex(req):
        if req.url.host == "uploader1d.dst.yandex.net":
            assert "authorization" not in req.headers
            content = req.content
            remote[uploads[-1]] = {
                "size": len(content),
                "sha256": hashlib.sha256(content).hexdigest(),
            }
            return httpx.Response(201)
        assert req.headers["authorization"] == "OAuth test-only"
        path = req.url.params["path"]
        if req.url.path.endswith("/upload"):
            uploads.append(path)
            return httpx.Response(200, json={"href": "https://uploader1d.dst.yandex.net/file"})
        if req.method == "PUT":
            if path in remote:
                return httpx.Response(409)
            remote[path] = {
                "type": "dir",
                "path": path.replace("app:/", "disk:/Приложения/SlyWork/"),
            }
            return httpx.Response(201)
        return httpx.Response(200, json=remote[path]) if path in remote else httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(yandex)) as http:
        async with sessions() as db:
            await sync_order(db, order_id, Disk(http))
            await db.rollback()
        async with sessions.begin() as db:
            await sync_order(db, order_id, Disk(http))
            assert (await db.get(Order, order_id)).disk_status == "synced"
    assert len(uploads) == len(set(uploads)) == 2
    assert "Иван Петров id-" in uploads[0]


@pytest.mark.asyncio
async def test_separate_staff_and_customer_sessions(sandbox):
    prefix = f"http://localhost:8080/{settings.staff_path}/api/v1/"
    async with browser() as client, browser(staff=True) as staff:
        await register(client, "test@example.org", sandbox)
        await admin(staff)
        # A session issued by the previous shared login must not open either portal.
        legacy = str(uuid4())
        async with sessions.begin() as db:
            account = await db.scalar(select(Account).where(Account.email == "admin@example.org"))
            secret = account.totp_secret
            db.add(
                LoginSession(
                    account_id=account.id, digest=digest(legacy), expires=now() + timedelta(hours=1)
                )
            )
        for root, cookie in [("", "sly_session"), (prefix, "sly_staff")]:
            response = await client.get(root + "auth/me", headers={"cookie": f"{cookie}={legacy}"})
            assert response.status_code == 401
        payload = {
            "email": "admin@example.org",
            "password": "admin-testing",
            "code": pyotp.TOTP(secret).now(),
        }
        denied = await client.post("auth/login", json=payload)
        unknown = await client.post("auth/login", json={**payload, "email": "other@example.org"})
        assert denied.status_code == unknown.status_code == 401
        assert denied.json() == unknown.json()
        assert "sly_staff" not in client.cookies
        code = await client.post("auth/code", json={"email": payload["email"]})
        fresh = await client.post("auth/code", json={"email": "other@example.org"})
        assert code.status_code == fresh.status_code == 202
        assert code.json() == fresh.json()
        assert (
            await client.post(
                prefix + "auth/login",
                json={"email": "test@example.org", "password": "secure-testing", "code": "123456"},
            )
        ).status_code == 401
        assert (await client.get(prefix + "orders")).status_code == 401
        assert (await client.get("customers/1")).status_code == 404
        assert (
            await staff.post("auth/code", json={"email": "test@example.org"})
        ).status_code == 404
        assert (
            settings.staff_path
            not in (await client.get("http://localhost:8080/api/openapi.json")).text
        )
        token = staff.cookies["sly_staff"]
        assert (
            await client.get("auth/me", headers={"cookie": "sly_session=" + token})
        ).status_code == 401
        assert (
            await client.get(
                prefix + "auth/me", headers={"cookie": "sly_staff=" + client.cookies["sly_session"]}
            )
        ).status_code == 401
        client.cookies.update(staff.cookies)
        assert (await client.get("auth/me")).json()["email"] == "test@example.org"
        assert (await client.get(prefix + "auth/me")).json()["email"] == "admin@example.org"
        await client.post("auth/logout")
        assert (await client.get("auth/me")).status_code == 401
        assert (await client.get(prefix + "auth/me")).status_code == 200
        await client.post(prefix + "auth/logout")
        assert (await staff.get("auth/me")).status_code == 401


@pytest.mark.asyncio
async def test_chat_pages_permissions_files_and_read_marks(sandbox):
    async with browser() as owner, browser() as other, browser(staff=True) as staff:
        order_id = (await submit(owner, str(uuid4()))).json()["id"]
        path = f"orders/{order_id}"
        assert (await owner.get(path + "/chat")).status_code == 401
        await register(owner, "test@example.org", sandbox)
        await register(other, "other@example.org", sandbox)
        await admin(staff)
        assert (await other.get(path + "/chat")).status_code == 404
        assert (
            await other.post(
                path + "/messages", data={"text": "test"}, headers={"Idempotency-Key": str(uuid4())}
            )
        ).status_code == 404
        async with sessions.begin() as db:
            account_id = await db.scalar(select(Account.id).where(Account.totp_secret.is_not(None)))
            db.add_all(
                [
                    Message(
                        account_id=account_id,
                        order_id=order_id,
                        text=str(i),
                        request_id=uuid4(),
                        is_admin=True,
                    )
                    for i in range(82)
                ]
            )
        first = (await owner.get(path + "/chat")).json()
        assert not first["older"] and first["newer"] and len(first["messages"]) == 40
        mid = first["messages"][-1]["id"]
        second = (await owner.get(path + f"/chat?after_id={mid}")).json()
        assert second["messages"][0]["text"] == "40" and second["newer"]
        assert (await owner.get(path + "/chat?after_id=1&before_id=2")).status_code == 422
        assert (await owner.post(path + f"/read/{mid}")).status_code == 200
        await owner.post(path + "/read/" + str(first["messages"][1]["id"]))
        unread = (await owner.get(path + "/chat")).json()
        assert (
            unread["last_read"] == mid
            and unread["older"]
            and unread["messages"] == second["messages"]
        )
        assert (await owner.get(path)).json()["unread"] == 42
        assert (await staff.get(path)).json()["unread"] == 0
        assert (await other.post(path + f"/read/{mid}")).status_code == 404
        await owner.post(path + "/read/" + str(second["messages"][-1]["id"]))
        tail = (await owner.get(path + "/chat")).json()
        assert tail["older"] and not tail["newer"] and tail["messages"][-1]["text"] == "81"
        before = tail["messages"][0]["id"]
        older = (await owner.get(path + f"/chat?before_id={before}")).json()
        assert older["messages"][-1]["text"] == "41"
        key = {"Idempotency-Key": str(uuid4())}
        files = {"files": ("схема.pdf", b"%PDF-1.6 drawing")}
        sent = await staff.post(path + "/messages", files=files, headers=key)
        retry = await staff.post(path + "/messages", files=files, headers=key)
        assert sent.status_code == retry.status_code == 201 and sent.json() == retry.json()
        latest = (
            await owner.get(path + "/chat?after_id=" + str(tail["messages"][-1]["id"]))
        ).json()["messages"]
        assert len(latest) == 1 and "admin@example.org" not in str(latest)
        attached = latest[0]["files"][0]
        assert attached["name"] == "схема.pdf"
        assert (await owner.get("files/" + attached["id"])).content == b"%PDF-1.6 drawing"
        assert (await other.get("files/" + attached["id"])).status_code == 404
        assert len((await owner.get(path + "?include_chat_files=false")).json()["files"]) == 2


@pytest.mark.asyncio
async def test_order_groups_privacy_sorting_and_input(sandbox):
    async with browser() as owner, browser() as other, browser(staff=True) as staff:
        await register(owner, "test@example.org", sandbox)
        await register(other, "second@example.org", sandbox)
        await admin(staff)
        ids = [(await submit(owner, str(uuid4()))).json()["id"] for _ in range(4)]
        async with sessions.begin() as db:
            for oid, state in zip(ids, ("ready", "delivered", "declined", "rejected"), strict=True):
                (await db.get(Order, oid)).status = state
        current = (await owner.get("orders?bucket=current&sort=asc")).json()
        assert (current["current"], current["archive"]) == (2, 2)
        assert [o["id"] for o in current["orders"]] == [ids[0], ids[2]]
        assert current["orders"][0]["quantity"] == 101
        filtered = (await staff.get("orders?bucket=current&status=ready")).json()
        assert (filtered["current"], filtered["archive"]) == (2, 2)
        assert [o["id"] for o in filtered["orders"]] == [ids[0]]
        assert filtered["by_status"]["ready"] == 1
        assert filtered["by_status"]["rejected"] == 1
        archive = (await owner.get("orders?bucket=archive")).json()
        assert [o["id"] for o in archive["orders"]] == [ids[3], ids[1]]
        assert (await other.get("orders?bucket=current&customer_id=1")).json() == {
            "current": 0,
            "archive": 0,
            "orders": [],
        }
        detail = f"orders/{ids[0]}"
        assert not {"email", "phone", "full_name"}.intersection((await owner.get(detail)).json())
        assert (await staff.get(detail)).json()["email"] == "test@example.org"
        for query in [
            {"sort": "newest"},
            {"bucket": "closed"},
            {"customer_id": "1+1"},
            {"offset": -1},
            {"status": "open"},
        ]:
            assert (await owner.get("orders", params=query)).status_code == 422
        assert (await owner.get("orders/" + str(2**100))).status_code == 422
        message = "Заказ O'Connor — M12; допуск <0,01 мм"
        assert (
            await owner.post(
                detail + "/messages",
                data={"text": message},
                headers={"Idempotency-Key": str(uuid4())},
            )
        ).status_code == 201
        assert (await staff.get(detail + "/chat")).json()["messages"][0]["text"] == message


@pytest.mark.asyncio
async def test_request_guards(sandbox):
    async with browser() as client:
        for headers in [
            {"origin": "https://external.example.org"},
            {"sec-fetch-site": "cross-site"},
            {"x-slywork": "0"},
        ]:
            assert (
                await client.post(
                    "auth/code", headers=headers, json={"email": "visitor@example.org"}
                )
            ).status_code == 403
        for _ in range(10):
            response = await client.post(
                "auth/login", json={"email": "client@example.org", "password": "short-pa"}
            )
            assert response.status_code == 422 and "short-pa" not in response.text
        response = await client.post("auth/login", json={})
        assert response.status_code == 429 and response.headers["retry-after"] == "60"


@pytest.mark.asyncio
async def test_restore_authorization_retry_and_integrity(sandbox, monkeypatch):
    from uuid import UUID

    from app.models import Attachment
    from pydantic import SecretStr

    async with browser() as owner, browser() as stranger:
        oid = (await submit(owner, str(uuid4()))).json()["id"]
        await register(owner, "test@example.org", sandbox)
        await register(stranger, "guest@example.org", sandbox)
        fid = (await owner.get(f"orders/{oid}")).json()["files"][0]["id"]
        path = settings.file_root / fid
        original = path.read_bytes()
        path.unlink()
        async with sessions.begin() as db:
            file = await db.get(Attachment, UUID(fid))
            file.disk_path = "app:/Клиенты/пример/модель.step"
        monkeypatch.setattr(settings, "storage_provider", "yandex")
        monkeypatch.setattr(settings, "yandex_disk_token", SecretStr("test-only"))
        downloads = []

        def remote(request):
            if request.url.host == "cloud-api.yandex.net":
                assert request.url.path.endswith("/download")
                assert request.headers["authorization"] == "OAuth test-only"
                downloads.append(request.url)
                return httpx.Response(
                    200, json={"href": f"https://downloader.dst.yandex.ru/disk/{len(downloads)}"}
                )
            if request.url.host == "downloader.dst.yandex.ru":
                if len(downloads) == 1:
                    return httpx.Response(403)
                return httpx.Response(
                    302, headers={"Location": "https://test.storage.yandex.net/file"}
                )
            assert request.url.host == "test.storage.yandex.net"
            assert "authorization" not in request.headers
            return httpx.Response(
                200, content=original if len(downloads) == 3 else b"x" * len(original)
            )

        async with httpx.AsyncClient(transport=httpx.MockTransport(remote)) as fake:
            disk = Disk(fake)
            with pytest.raises(httpx.HTTPStatusError):
                await disk.restore(file)
            with pytest.raises(ValueError):
                await disk.restore(file)
            assert not path.exists()

            async def open_disk(cls, client):
                return disk

            monkeypatch.setattr(Disk, "open", classmethod(open_disk))
            assert (await stranger.get("files/" + fid)).status_code == 404
            assert not await worker.run_one(["restore"])
            tasks = [asyncio.create_task(owner.get("files/" + fid)) for _ in range(2)]
            for _ in range(50):
                if await worker.run_one(["restore"]):
                    break
                await asyncio.sleep(0.03)
            responses = await asyncio.gather(*tasks)
            assert all(r.status_code == 200 and r.content == original for r in responses)
            assert len(downloads) == 3 and path.read_bytes() == original
            assert not await worker.run_one(["restore"])


@pytest.mark.asyncio
async def test_oauth_rotation(monkeypatch, tmp_path):
    from urllib.parse import parse_qs

    from app.disk_auth import credentials

    location = tmp_path / "oauth.json"
    monkeypatch.setattr(settings, "yandex_credentials", location)
    monkeypatch.setattr(settings, "yandex_client_id", "test-app")
    calls = []

    def exchange(req):
        assert req.url.host == "oauth.yandex.ru" and req.headers["authorization"].startswith(
            "Basic "
        )
        form = parse_qs(req.content.decode())
        calls.append(form["grant_type"][0])
        if len(calls) == 2:
            assert form["refresh_token"] == ["r1"]
        return httpx.Response(
            200,
            json={
                "access_token": f"a{len(calls)}",
                "refresh_token": f"r{len(calls)}",
                "expires_in": 86400,
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(exchange)) as client:
        assert (
            await credentials(client, code="1234567", verifier="synthetic", secret="test-only")
            == "a1"
        )
        assert location.stat().st_mode & 0o077 == 0
        data = json.loads(location.read_text())
        data["renew"] = 0
        location.write_text(json.dumps(data))
        assert await asyncio.gather(credentials(client), credentials(client)) == ["a2", "a2"]
        assert json.loads(location.read_text())["refresh_token"] == "r2"
        assert calls == ["authorization_code", "refresh_token"]


@pytest.mark.asyncio
async def test_upload_validation_and_cleanup(sandbox):
    async with browser() as owner:
        oid = (await submit(owner, str(uuid4()))).json()["id"]
        await register(owner, "test@example.org", sandbox)
        baseline = set(settings.file_root.iterdir())
        for batch in [
            [("модель.step", b"sample"), ("фото.jpg", b"incorrect format")],
            [("схема.pdf", b"plain text")],
            [("чертёж.webp", b"RIFF123456789")],
            [("тест.bin", b"data")],
            [("модель.step", b"test")] * 21,
        ]:
            res = await owner.post(
                f"orders/{oid}/messages",
                files=[("files", f) for f in batch],
                headers={"Idempotency-Key": str(uuid4())},
            )
            assert res.status_code in {400, 413, 422}
            assert set(settings.file_root.iterdir()) == baseline
        assert (await owner.get(f"orders/{oid}/chat")).json()["messages"] == []
