import os

from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv()

mongo_client = MongoClient(
    os.getenv("MONGODB_URL", "mongodb://localhost:27017"),
    serverSelectionTimeoutMS=5000,
)
database = mongo_client[os.getenv("MONGODB_DATABASE", "university_portal")]

users_collection = database["users"]
sessions_collection = database["sessions"]
announcements_collection = database["announcements"]
audit_logs_collection = database["audit_logs"]
