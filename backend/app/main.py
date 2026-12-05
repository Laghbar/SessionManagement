from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import redis
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .redis_client import redis_client

app = FastAPI(
    title="Session Management API",
    description="A learning project using FastAPI and Redis to manage sessions.",
    version="1.0.0",
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
FRONTEND_DIR = PROJECT_ROOT / "frontend"

app.mount(
    "/static",
    StaticFiles(directory=FRONTEND_DIR / "static"),
    name="static",
)


class SessionCreate(BaseModel):
    user_id: str = Field(min_length=1, max_length=100)
    ttl_seconds: int = Field(default=300, ge=5, le=86400)


class SessionRefresh(BaseModel):
    ttl_seconds: int = Field(default=300, ge=5, le=86400)


def get_session_key(session_id: str) -> str:
    return f"session:{session_id}"


def ensure_redis_available() -> None:
    try:
        redis_client.ping()
    except redis.RedisError as exc:
        raise HTTPException(
            status_code=503,
            detail="Redis is unavailable. Check the Redis server and connection settings.",
        ) from exc


@app.get("/")
def home():
    return FileResponse(FRONTEND_DIR / "index.html")


@app.get("/api/health")
def health():
    ensure_redis_available()
    return {"status": "ok", "redis": "connected"}


@app.post("/api/sessions", status_code=201)
def create_session(payload: SessionCreate):
    ensure_redis_available()

    session_id = str(uuid4())
    key = get_session_key(session_id)
    created_at = datetime.now(timezone.utc).isoformat()

    try:
        redis_client.hset(
            key,
            mapping={
                "session_id": session_id,
                "user_id": payload.user_id,
                "created_at": created_at,
            },
        )
        redis_client.expire(key, payload.ttl_seconds)
        return {
            "session_id": session_id,
            "user_id": payload.user_id,
            "created_at": created_at,
            "ttl": payload.ttl_seconds,
        }
    except redis.RedisError as exc:
        raise HTTPException(status_code=503, detail="Could not create session.") from exc


@app.get("/api/sessions")
def list_sessions():
    ensure_redis_available()
    sessions = []

    try:
        for key in redis_client.scan_iter(match="session:*", count=100):
            data = redis_client.hgetall(key)
            if data:
                sessions.append({**data, "ttl": redis_client.ttl(key)})
        return {"sessions": sessions, "count": len(sessions)}
    except redis.RedisError as exc:
        raise HTTPException(status_code=503, detail="Could not list sessions.") from exc


@app.get("/api/sessions/{session_id}")
def check_session(session_id: str):
    ensure_redis_available()
    key = get_session_key(session_id)

    try:
        data = redis_client.hgetall(key)
        if not data:
            return {"active": False, "session_id": session_id}

        return {
            "active": True,
            "session": data,
            "ttl": redis_client.ttl(key),
        }
    except redis.RedisError as exc:
        raise HTTPException(status_code=503, detail="Could not check session.") from exc


@app.post("/api/sessions/{session_id}/refresh")
def refresh_session(session_id: str, payload: SessionRefresh):
    ensure_redis_available()
    key = get_session_key(session_id)

    try:
        if not redis_client.exists(key):
            raise HTTPException(status_code=404, detail="Session not found or expired.")

        redis_client.expire(key, payload.ttl_seconds)
        return {"message": "Session expiration refreshed.", "ttl": payload.ttl_seconds}
    except redis.RedisError as exc:
        raise HTTPException(status_code=503, detail="Could not refresh session.") from exc


@app.delete("/api/sessions/{session_id}")
def delete_session(session_id: str):
    ensure_redis_available()
    key = get_session_key(session_id)

    try:
        deleted = redis_client.delete(key)
        if not deleted:
            raise HTTPException(status_code=404, detail="Session not found or already expired.")
        return {"message": "Session deleted.", "session_id": session_id}
    except redis.RedisError as exc:
        raise HTTPException(status_code=503, detail="Could not delete session.") from exc
