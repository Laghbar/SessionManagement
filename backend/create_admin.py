"""Create or reset the local University Portal administrator account.

Run from the backend directory:
    python create_admin.py

Credentials are entered interactively and are never written to source code.
"""

import os
from getpass import getpass
from datetime import datetime, timezone

from dotenv import load_dotenv
from pwdlib import PasswordHash
from pymongo import MongoClient

load_dotenv()

mongo_url = os.getenv("MONGODB_URL", "mongodb://localhost:27017")
database_name = os.getenv("MONGODB_DATABASE", "university_portal")

name = input("Admin name: ").strip()
email = input("Admin email: ").strip().lower()
password = getpass("Admin password (minimum 10 characters): ")
confirmation = getpass("Confirm admin password: ")

if len(name) < 2:
    raise SystemExit("Name must contain at least 2 characters.")
if "@" not in email or "." not in email.rsplit("@", 1)[-1]:
    raise SystemExit("Enter a valid email address.")
if len(password) < 10:
    raise SystemExit("Password must contain at least 10 characters.")
if password != confirmation:
    raise SystemExit("Passwords do not match.")

client = MongoClient(mongo_url, serverSelectionTimeoutMS=5000)

try:
    client.admin.command("ping")
    users = client[database_name]["users"]
    users.create_index("email", unique=True)

    existing = users.find_one({"email": email})
    if existing and existing.get("role") != "admin":
        raise SystemExit(
            "This email already belongs to a non-admin account. "
            "Choose a separate email; this script will not promote it."
        )

    password_hash = PasswordHash.recommended().hash(password)
    now = datetime.now(timezone.utc)

    if existing:
        users.update_one(
            {"_id": existing["_id"]},
            {
                "$set": {
                    "name": name,
                    "password_hash": password_hash,
                    "disabled": False,
                }
            },
        )
        print(f"Admin account updated: {email}")
    else:
        users.insert_one(
            {
                "name": name,
                "email": email,
                "password_hash": password_hash,
                "role": "admin",
                "disabled": False,
                "created_at": now,
            }
        )
        print(f"Admin account created: {email}")

    print(f"Database: {database_name}")
finally:
    client.close()
