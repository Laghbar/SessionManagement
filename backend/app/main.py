import hashlib
import json
import os
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from uuid import uuid4

import redis
from bson import ObjectId
from bson.errors import InvalidId
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field
from pwdlib import PasswordHash
from pymongo.errors import DuplicateKeyError, PyMongoError

from .mongo_client import announcements_collection, audit_logs_collection, mongo_client, sessions_collection, users_collection
from .redis_client import redis_client

load_dotenv()
Role = Literal["admin", "scolarite", "student"]
password_hash = PasswordHash.recommended()
SESSION_TTL = int(os.getenv("SESSION_TTL_SECONDS", "3600"))
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"

app = FastAPI(title="University Portal API", version="2.0.0")
PROJECT_ROOT = Path(__file__).resolve().parents[2]
FRONTEND_DIR = PROJECT_ROOT / "frontend"
app.mount("/static", StaticFiles(directory=FRONTEND_DIR / "static"), name="static")


class RegisterInput(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)


class LoginInput(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RoleUpdate(BaseModel):
    role: Role


class AnnouncementInput(BaseModel):
    title: str = Field(min_length=3, max_length=180)
    content: str = Field(min_length=3, max_length=10000)
    audience: Literal["all", "students"] = "students"


def now_utc():
    return datetime.now(timezone.utc)


def digest_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def session_key(digest: str) -> str:
    return f"session:{digest}"


def ensure_services():
    try:
        redis_client.ping()
        mongo_client.admin.command("ping")
    except (redis.RedisError, PyMongoError) as exc:
        raise HTTPException(status_code=503, detail="MongoDB or Redis is unavailable. Check database connections.") from exc


def serialize_user(user: dict) -> dict:
    return {
        "id": str(user["_id"]),
        "name": user["name"],
        "email": user["email"],
        "role": user["role"],
        "created_at": user["created_at"].isoformat(),
    }


def write_audit_log(actor: dict | None, action: str, target_type: str, target_id: str | None = None, details: dict | None = None):
    """Store a minimal audit event; never store passwords, cookies, or session tokens."""
    audit_logs_collection.insert_one({
        "actor_id": str(actor["_id"]) if actor else None,
        "actor_name": actor.get("name") if actor else "System",
        "actor_email": actor.get("email") if actor else None,
        "actor_role": actor.get("role") if actor else "system",
        "action": action,
        "target_type": target_type,
        "target_id": target_id,
        "details": details or {},
        "created_at": now_utc(),
    })


def revoke_user_sessions(user_id: str):
    for session in sessions_collection.find({"user_id": user_id, "revoked": False}):
        redis_client.delete(session_key(session["token_hash"]))
        sessions_collection.update_one(
            {"_id": session["_id"]},
            {"$set": {"revoked": True, "revoked_at": now_utc()}},
        )


def issue_session(user: dict, response: Response):
    token = secrets.token_urlsafe(48)
    token_hash = digest_token(token)
    created = now_utc()
    session_id = str(uuid4())
    sessions_collection.insert_one({
        "session_id": session_id,
        "token_hash": token_hash,
        "user_id": str(user["_id"]),
        "user_name": user["name"],
        "user_email": user["email"],
        "role": user["role"],
        "created_at": created,
        "revoked": False,
    })
    redis_client.set(
        session_key(token_hash),
        json.dumps({"session_id": session_id, "user_id": str(user["_id"]), "role": user["role"]}),
        ex=SESSION_TTL,
    )
    response.set_cookie(
        "session_token", token, httponly=True, secure=COOKIE_SECURE,
        samesite="lax", max_age=SESSION_TTL, path="/",
    )


def current_user(request: Request):
    token = request.cookies.get("session_token")
    if not token:
        raise HTTPException(status_code=401, detail="Please log in.")
    try:
        stored = redis_client.get(session_key(digest_token(token)))
        if not stored:
            raise HTTPException(status_code=401, detail="Session expired or revoked. Please log in again.")
        session = json.loads(stored)
        user = users_collection.find_one({"_id": ObjectId(session["user_id"])})
        if not user or user.get("disabled", False):
            raise HTTPException(status_code=401, detail="Account is unavailable.")
        if user["role"] != session["role"]:
            raise HTTPException(status_code=401, detail="Your role changed. Please log in again.")
        return user
    except (redis.RedisError, PyMongoError) as exc:
        raise HTTPException(status_code=503, detail="A database is unavailable.") from exc


def allow_roles(*roles: str):
    def check(user: dict = Depends(current_user)):
        if user["role"] not in roles:
            raise HTTPException(status_code=403, detail="You do not have permission to do this.")
        return user
    return check


@app.on_event("startup")
def startup():
    ensure_services()
    users_collection.create_index("email", unique=True)
    sessions_collection.create_index("session_id", unique=True)
    announcements_collection.create_index("created_at")
    audit_logs_collection.create_index("created_at")
    email = os.getenv("BOOTSTRAP_ADMIN_EMAIL", "").strip().lower()
    password = os.getenv("BOOTSTRAP_ADMIN_PASSWORD", "")
    if email and password and not users_collection.find_one({"role": "admin"}):
        users_collection.update_one(
            {"email": email},
            {"$setOnInsert": {
                "name": os.getenv("BOOTSTRAP_ADMIN_NAME", "Portal Administrator"),
                "email": email,
                "password_hash": password_hash.hash(password),
                "role": "admin",
                "disabled": False,
                "created_at": now_utc(),
            }},
            upsert=True,
        )


@app.get("/")
def home():
    return FileResponse(FRONTEND_DIR / "index.html")


@app.get("/api/health")
def health():
    ensure_services()
    return {"status": "ok", "mongodb": "connected", "redis": "connected"}


@app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterInput):
    email = str(payload.email).lower()
    try:
        result = users_collection.insert_one({
            "name": payload.name.strip(),
            "email": email,
            "password_hash": password_hash.hash(payload.password),
            "role": "student",
            "disabled": False,
            "created_at": now_utc(),
        })
    except DuplicateKeyError as exc:
        raise HTTPException(status_code=409, detail="This email is already registered.") from exc
    user = users_collection.find_one({"_id": result.inserted_id})
    write_audit_log(user, "account_registered", "user", str(user["_id"]))
    return {"message": "Student account created. Please log in.", "user": serialize_user(user)}


@app.post("/api/auth/login")
def login(payload: LoginInput, response: Response):
    ensure_services()
    user = users_collection.find_one({"email": str(payload.email).lower()})
    if not user or not password_hash.verify(payload.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Incorrect email or password.")
    if user.get("disabled", False):
        raise HTTPException(status_code=403, detail="This account is disabled.")
    try:
        issue_session(user, response)
        write_audit_log(user, "login_success", "user", str(user["_id"]))
    except (redis.RedisError, PyMongoError) as exc:
        raise HTTPException(status_code=503, detail="Could not create session.") from exc
    return {"message": "Login successful.", "user": serialize_user(user), "expires_in": SESSION_TTL}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get("session_token")
    if token:
        token_hash = digest_token(token)
        session_record = sessions_collection.find_one({"token_hash": token_hash})
        if session_record:
            write_audit_log({
                "_id": session_record.get("user_id"),
                "name": session_record.get("user_name"),
                "email": session_record.get("user_email"),
                "role": session_record.get("role"),
            }, "logout", "session", session_record.get("session_id"))
        redis_client.delete(session_key(token_hash))
        sessions_collection.update_one(
            {"token_hash": token_hash},
            {"$set": {"revoked": True, "revoked_at": now_utc()}},
        )
    response.delete_cookie("session_token", path="/", httponly=True, samesite="lax")
    return {"message": "Logged out."}


@app.get("/api/auth/me")
def me(user: dict = Depends(current_user)):
    return {"user": serialize_user(user)}


@app.get("/api/admin/sessions")
def admin_sessions(user: dict = Depends(allow_roles("admin"))):
    """List active sessions from Redis; MongoDB supplies user/session display metadata."""
    output = []
    try:
        # Redis is the source of truth for active sessions. Values are JSON strings,
        # not hashes, as written by issue_session().
        for key in redis_client.scan_iter(match="session:*", count=100):
            stored = redis_client.get(key)
            if not stored:
                continue

            try:
                session_data = json.loads(stored)
            except (TypeError, ValueError):
                # Ignore unrelated or malformed keys sharing the session: prefix.
                continue

            session_id = session_data.get("session_id")
            user_id = session_data.get("user_id")
            role = session_data.get("role")
            ttl = redis_client.ttl(key)

            # A positive TTL confirms that Redis still considers this session active.
            if not session_id or not user_id or ttl <= 0:
                continue

            session_record = sessions_collection.find_one({"session_id": session_id})
            try:
                account = users_collection.find_one({"_id": ObjectId(user_id)})
            except (InvalidId, TypeError):
                account = None

            output.append({
                "session_id": session_id,
                "user_id": user_id,
                "user_name": (
                    account.get("name") if account
                    else session_record.get("user_name", "Unknown") if session_record
                    else "Unknown"
                ),
                "user_email": (
                    account.get("email") if account
                    else session_record.get("user_email", "Unknown") if session_record
                    else "Unknown"
                ),
                "role": role or (account.get("role") if account else None),
                "created_at": (
                    session_record["created_at"].isoformat()
                    if session_record and session_record.get("created_at")
                    else None
                ),
                "ttl": ttl,
            })
    except redis.RedisError as exc:
        raise HTTPException(status_code=503, detail="Could not retrieve active sessions from Redis.") from exc

    output.sort(key=lambda item: item["created_at"] or "", reverse=True)
    return {"sessions": output, "count": len(output)}


@app.delete("/api/admin/sessions/{session_id}")
def admin_revoke_session(session_id: str, user: dict = Depends(allow_roles("admin"))):
    item = sessions_collection.find_one({"session_id": session_id, "revoked": False})
    if not item:
        raise HTTPException(status_code=404, detail="Session not found.")
    redis_client.delete(session_key(item["token_hash"]))
    sessions_collection.update_one(
        {"_id": item["_id"]},
        {"$set": {"revoked": True, "revoked_at": now_utc()}},
    )
    write_audit_log(user, "session_revoked", "session", session_id, {"target_email": item.get("user_email")})
    return {"message": "Session revoked."}


@app.get("/api/admin/logs")
def admin_logs(
    limit: int = 100,
    skip: int = 0,
    user: dict = Depends(allow_roles("admin")),
):
    """Return recent account and administrative activity; excludes credentials and tokens."""
    limit = max(1, min(limit, 200))
    skip = max(0, skip)
    logs = []
    cursor = audit_logs_collection.find(
        {},
        {"actor_id": 1, "actor_name": 1, "actor_email": 1, "actor_role": 1,
         "action": 1, "target_type": 1, "target_id": 1, "details": 1, "created_at": 1},
    ).sort("created_at", -1).skip(skip).limit(limit)
    for item in cursor:
        logs.append({
            "id": str(item["_id"]),
            "actor_name": item.get("actor_name", "Unknown"),
            "actor_email": item.get("actor_email"),
            "actor_role": item.get("actor_role"),
            "action": item.get("action"),
            "target_type": item.get("target_type"),
            "target_id": item.get("target_id"),
            "details": item.get("details", {}),
            "created_at": item["created_at"].isoformat(),
        })
    return {"logs": logs, "count": len(logs), "limit": limit, "skip": skip}


@app.get("/api/admin/users")
def admin_users(user: dict = Depends(allow_roles("admin"))):
    users = [serialize_user(item) for item in users_collection.find().sort("created_at", -1).limit(500)]
    return {"users": users, "count": len(users)}


@app.patch("/api/admin/users/{user_id}/role")
def update_user_role(user_id: str, payload: RoleUpdate, user: dict = Depends(allow_roles("admin"))):
    try:
        target_id = ObjectId(user_id)
    except InvalidId as exc:
        raise HTTPException(status_code=400, detail="Invalid user ID.") from exc
    target = users_collection.find_one({"_id": target_id})
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    if target_id == user["_id"] and payload.role != "admin":
        raise HTTPException(status_code=400, detail="You cannot remove your own admin role.")
    users_collection.update_one({"_id": target_id}, {"$set": {"role": payload.role}})
    write_audit_log(user, "user_role_changed", "user", user_id, {"target_email": target.get("email"), "new_role": payload.role})
    revoke_user_sessions(user_id)
    return {"message": "Role updated. User must log in again."}


@app.patch("/api/admin/users/{user_id}/status")
def update_user_status(user_id: str, disabled: bool, user: dict = Depends(allow_roles("admin"))):
    try:
        target_id = ObjectId(user_id)
    except InvalidId as exc:
        raise HTTPException(status_code=400, detail="Invalid user ID.") from exc
    target = users_collection.find_one({"_id": target_id})
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    if target_id == user["_id"]:
        raise HTTPException(status_code=400, detail="You cannot disable your own account.")
    users_collection.update_one({"_id": target_id}, {"$set": {"disabled": disabled}})
    write_audit_log(user, "user_status_changed", "user", user_id, {"target_email": target.get("email"), "disabled": disabled})
    if disabled:
        revoke_user_sessions(user_id)
    return {"message": "User status updated."}


@app.get("/api/announcements")
def list_announcements(user: dict = Depends(current_user)):
    query = {} if user["role"] in ("admin", "scolarite") else {"audience": {"$in": ["all", "students"]}}
    announcements = []
    for item in announcements_collection.find(query).sort("created_at", -1).limit(200):
        announcements.append({
            "id": str(item["_id"]), "title": item["title"], "content": item["content"],
            "audience": item["audience"], "author": item["author"],
            "created_at": item["created_at"].isoformat(),
        })
    return {"announcements": announcements, "count": len(announcements)}


@app.post("/api/announcements", status_code=status.HTTP_201_CREATED)
def create_announcement(payload: AnnouncementInput, user: dict = Depends(allow_roles("admin", "scolarite"))):
    now = now_utc()
    result = announcements_collection.insert_one({
        "title": payload.title, "content": payload.content, "audience": payload.audience,
        "author": user["name"], "author_id": str(user["_id"]),
        "created_at": now, "updated_at": now,
    })
    write_audit_log(user, "announcement_created", "announcement", str(result.inserted_id), {"title": payload.title})
    return {"message": "Announcement published.", "id": str(result.inserted_id)}


@app.put("/api/announcements/{announcement_id}")
def edit_announcement(announcement_id: str, payload: AnnouncementInput, user: dict = Depends(allow_roles("admin", "scolarite"))):
    try:
        item_id = ObjectId(announcement_id)
    except InvalidId as exc:
        raise HTTPException(status_code=400, detail="Invalid announcement ID.") from exc
    result = announcements_collection.update_one(
        {"_id": item_id},
        {"$set": {"title": payload.title, "content": payload.content, "audience": payload.audience, "updated_at": now_utc()}},
    )
    if not result.matched_count:
        raise HTTPException(status_code=404, detail="Announcement not found.")
    write_audit_log(user, "announcement_updated", "announcement", announcement_id, {"title": payload.title})
    return {"message": "Announcement updated."}


@app.delete("/api/announcements/{announcement_id}")
def delete_announcement(announcement_id: str, user: dict = Depends(allow_roles("admin", "scolarite"))):
    try:
        item_id = ObjectId(announcement_id)
    except InvalidId as exc:
        raise HTTPException(status_code=400, detail="Invalid announcement ID.") from exc
    result = announcements_collection.delete_one({"_id": item_id})
    if not result.deleted_count:
        raise HTTPException(status_code=404, detail="Announcement not found.")
    write_audit_log(user, "announcement_deleted", "announcement", announcement_id)
    return {"message": "Announcement deleted."}
