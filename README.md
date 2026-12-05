# Session Management with FastAPI and Redis

A learning project demonstrating session creation, lookup, listing, expiration, refreshing, and deletion using FastAPI and Redis.

## Architecture

- **Frontend:** HTML, CSS, Bootstrap 5, JavaScript Fetch API
- **Backend:** Python and FastAPI
- **Storage:** Redis on an Ubuntu VMware virtual machine

## Project structure

```text
SessionManagement/
├── backend/
│   ├── .env.example
│   ├── requirements.txt
│   └── app/
│       ├── __init__.py
│       ├── main.py
│       └── redis_client.py
├── frontend/
│   ├── index.html
│   └── static/
│       ├── css/style.css
│       └── js/app.js
└── README.md
```

## 1. Redis on Ubuntu VM

Start Redis:

```bash
sudo systemctl start redis-server
sudo systemctl status redis-server
redis-cli ping
```

The expected response to the ping command is `PONG`.

Find the VM IP address:

```bash
hostname -I
```

The example configuration uses `192.168.11.200`. If your VM address changes, update `REDIS_HOST` in the backend environment file.

Redis must accept connections from the Windows host on the VM's private network. Configure Redis and the Ubuntu firewall for your private development network only. Do not expose Redis to the public internet.

## 2. Run FastAPI on Windows

Open PowerShell in the repository:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Edit `.env` if your Redis IP or port is different.

Start the application:

```powershell
uvicorn app.main:app --reload
```

Open the dashboard at http://127.0.0.1:8000.

Interactive API documentation is available at http://127.0.0.1:8000/docs.

## API endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Check API and Redis connectivity |
| POST | `/api/sessions` | Create a session |
| GET | `/api/sessions` | List active sessions |
| GET | `/api/sessions/{session_id}` | Check a session |
| POST | `/api/sessions/{session_id}/refresh` | Refresh session expiration |
| DELETE | `/api/sessions/{session_id}` | Delete a session |

## Important note

This is an educational session-management demo, not a complete production authentication system. It does not yet implement user login, password verification, authorization, or browser cookie security.
