from collections import OrderedDict, deque
from time import monotonic

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import select

from . import auth, chat, orders
from .auth import DB, STAFF_PREFIX
from .db import settings
from .models import Order

app = FastAPI(
    title="SlyWork", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None
)


def write_header(
    request: Request,
    x_slywork: str | None = Header(default=None, description="При отправке данных укажите 1"),
):
    if request.method not in {"GET", "HEAD", "OPTIONS"} and x_slywork != "1":
        raise HTTPException(403, "Добавьте заголовок X-SlyWork: 1")


shared = (auth.sessions_router, orders.router, chat.router)
for router in (auth.router, orders.customer_router, *shared):
    app.include_router(router, prefix="/api/v1", dependencies=[Depends(write_header)])

for router in (auth.staff_router, orders.staff_router, *shared):
    app.include_router(
        router, prefix=STAFF_PREFIX, dependencies=[Depends(write_header)], include_in_schema=False
    )

# Bounded per-process limiter. The gateway replaces X-Real-IP on every API request.
attempts = OrderedDict()


def limited(client, action, limit):
    key = (client, action)
    instant = monotonic()
    window = attempts.pop(key, deque())
    while window and window[0] <= instant - 60:
        window.popleft()
    attempts[key] = window
    if len(attempts) > 10000:
        attempts.popitem(last=False)
    if len(window) >= limit:
        return True
    window.append(instant)
    return False


@app.exception_handler(RequestValidationError)
async def invalid_input(request: Request, exc: RequestValidationError):
    # Never echo passwords, OTP codes or uploaded data in validation errors.
    return JSONResponse({"detail": "Проверьте формат и длину полей запроса"}, status_code=422)


@app.middleware("http")
async def guard(request: Request, call_next):
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        if origin and origin != settings.public_url:
            return JSONResponse({"detail": "Недопустимый источник запроса"}, status_code=403)
        path = request.scope["path"].rstrip("/")
        if request.headers.get("x-slywork") != "1":
            return JSONResponse({"detail": "Добавьте заголовок X-SlyWork: 1"}, status_code=403)
        if request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse({"detail": "Недопустимый источник запроса"}, status_code=403)
        client = request.headers.get("x-real-ip") if settings.trust_gateway else None
        client = client or request.client.host
        action = path
        if path.endswith("/messages"):
            action = "chat"
            limit = 60
        elif path in (
            STAFF_PREFIX + "/auth/login",
            "/api/v1/auth/code",
            "/api/v1/auth/register",
            "/api/v1/auth/login",
            "/api/v1/orders",
        ):
            limit = 10
        else:
            action = "other"
            limit = 180
        if limited(client, action, limit):
            return JSONResponse(
                {"detail": "Повторите через минуту"}, status_code=429, headers={"Retry-After": "60"}
            )
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/health")
async def health(db: DB):
    await db.execute(select(Order.id).limit(1))
    return {"status": "ok"}
