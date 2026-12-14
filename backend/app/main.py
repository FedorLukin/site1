from collections import defaultdict, deque
from time import monotonic

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text

from . import auth, chat, orders
from .auth import DB
from .db import settings

app = FastAPI(
    title="SlyWork", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None
)


def write_header(
    request: Request,
    x_slywork: str | None = Header(default=None, description="При отправке данных укажите 1"),
):
    if request.method not in {"GET", "HEAD", "OPTIONS"} and x_slywork != "1":
        raise HTTPException(403, "Добавьте заголовок X-SlyWork: 1")


for router in [auth.router, orders.router, chat.router]:
    app.include_router(router, prefix="/api/v1", dependencies=[Depends(write_header)])

attempts = defaultdict(deque)


@app.middleware("http")
async def guard(request: Request, call_next):
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        if origin and origin != settings.public_url:
            return JSONResponse({"detail": "Недопустимый источник запроса"}, status_code=403)
        if request.url.path in (
            "/api/v1/auth/code",
            "/api/v1/auth/register",
            "/api/v1/auth/login",
            "/api/v1/orders",
        ):
            key = (request.client.host, request.url.path)
            now = monotonic()
            window = attempts[key]
            while window and window[0] < now - 60:
                window.popleft()
            if len(window) >= 10:
                return JSONResponse({"detail": "Повторите через минуту"}, status_code=429)
            window.append(now)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/health")
async def health(db: DB):
    await db.execute(text("SELECT 1 FROM orders LIMIT 1"))
    return {"status": "ok"}
