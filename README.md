# University Portal — FastAPI, MongoDB and Redis

A role-based university portal with three roles: **Admin**, **Scolarité**, and **Student**.

## Architecture

- **Frontend:** HTML, Bootstrap 5 and JavaScript
- **Backend:** FastAPI
- **MongoDB:** user accounts, password hashes, roles, announcements and persistent session records
- **Redis:** active login sessions and expiration

MongoDB is expected to run in Docker on the Windows host. Redis runs on the Ubuntu VMware VM.

## Roles and permissions

| Role | Permissions |
|---|---|
| Admin | View active sessions, revoke sessions, list users, assign roles, disable accounts, publish/delete announcements |
| Scolarité | Publish and delete university announcements |
| Student | Register, log in and view announcements |

Public registration always creates a **student**. Only an administrator can promote an account to Scolarité or Admin.

## 1. Start the databases

### MongoDB in Docker (Windows PowerShell)

If the MongoDB container is not already running:

```powershell
docker ps
```

If the image is downloaded but no container exists:

```powershell
docker run -d --name university-mongo -p 27017:27017 -v mongo_data:/data/db mongo:latest
```

MongoDB connection string for FastAPI on Windows:

```text
mongodb://localhost:27017
```

### Redis in Ubuntu VM

```bash
sudo systemctl start redis-server
redis-cli ping
hostname -I
```

The expected ping response is `PONG`. Update `REDIS_HOST` if the VM IP changes. Redis must only be reachable on your private development network, never exposed to the public internet.

## 2. Configure FastAPI

In PowerShell, from the repository root:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Open `backend/.env` and set the correct Redis VM IP. Configure the first administrator credentials before starting the application:

```env
MONGODB_URL=mongodb://localhost:27017
MONGODB_DATABASE=university_portal
BOOTSTRAP_ADMIN_NAME=Portal Administrator
BOOTSTRAP_ADMIN_EMAIL=your-admin-email@example.com
BOOTSTRAP_ADMIN_PASSWORD=Use-A-Strong-Unique-Password
SESSION_TTL_SECONDS=3600
COOKIE_SECURE=false
```

Do not commit your real `.env` file or share the bootstrap password. The bootstrap administrator is created only when no administrator exists.

Start the API:

```powershell
uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000. API documentation: http://127.0.0.1:8000/docs.

## 3. Create or reset the administrator account

From PowerShell, run:

```powershell
cd backend
..venv\Scripts\Activate.ps1
python create_admin.py
```

Enter the administrator name, email, and a strong password when prompted. The password is entered privately and stored in MongoDB as an Argon2 hash. The script creates the admin if the email is new, or resets the password for an existing admin with that email. It will not promote an existing student or Scolarité account.

## 3. Admin dashboard and activity logs

The Admin dashboard has separate sections for session management, Scolarité publications, and user activity logs. The activity log records successful logins/logouts, student registration, account role/status changes, session revocations, and announcement creation/updates/deletions. It intentionally excludes passwords, password hashes, cookies, and session tokens. Logs begin accumulating after this feature is deployed; existing historical actions are not reconstructed.

## 4. Authentication and session design

- Passwords are hashed using Argon2.
- Login generates a cryptographically random opaque token.
- The raw token is sent only in an HttpOnly, SameSite=Lax cookie.
- MongoDB stores the SHA-256 token hash and session audit information, not the raw token.
- Redis stores the active session with a TTL.
- Logging out or an administrator revoking a session removes its Redis key and marks its MongoDB record revoked.
- Role checks are enforced by FastAPI on every protected endpoint; hiding frontend controls is not the security boundary.

## API overview

| Method | Endpoint | Access |
|---|---|---|
| POST | `/api/auth/register` | Public; creates Student |
| POST | `/api/auth/login` | Public |
| POST | `/api/auth/logout` | Authenticated |
| GET | `/api/auth/me` | Authenticated |
| GET | `/api/admin/sessions` | Admin |
| DELETE | `/api/admin/sessions/{session_id}` | Admin |
| GET | `/api/admin/users` | Admin |
| GET | `/api/admin/logs?limit=100&skip=0` | Admin |
| PATCH | `/api/admin/users/{user_id}/role` | Admin |
| PATCH | `/api/admin/users/{user_id}/status?disabled=true` | Admin |
| GET | `/api/announcements` | Authenticated |
| POST/PUT/DELETE | `/api/announcements` | Admin or Scolarité |

## Important development notes

This is a learning project, not yet a production-ready university system. Before public deployment, add HTTPS and set `COOKIE_SECURE=true`, CSRF protection, rate limiting for login/registration, account recovery, audit logging, and a stricter policy for which users can publish or edit announcements. Keep MongoDB and Redis private and protected with authentication/firewall rules.
