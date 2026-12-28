"""Optional Supabase authentication for a deployed Cypher API."""
import os

import httpx
from fastapi import HTTPException, Request

SUPABASE_URL = os.getenv("CYPHER_SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.getenv("CYPHER_SUPABASE_ANON_KEY", "")
AUTH_REQUIRED = os.getenv("CYPHER_REQUIRE_AUTH", "false").lower() == "true" or bool(SUPABASE_URL or SUPABASE_KEY)
if AUTH_REQUIRED and not (SUPABASE_URL and SUPABASE_KEY):
    raise RuntimeError("Set CYPHER_SUPABASE_URL and CYPHER_SUPABASE_ANON_KEY when API authentication is required.")


async def authenticate(request: Request) -> dict:
    token = request.headers.get("authorization", "")
    if not token.lower().startswith("bearer "):
        raise HTTPException(401, "A Supabase access token is required.")
    headers = {"apikey": SUPABASE_KEY, "Authorization": token}
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            user = await client.get(f"{SUPABASE_URL}/auth/v1/user", headers=headers)
            if user.status_code != 200 or not user.json().get("id"):
                raise HTTPException(401, "Invalid or expired access token.")
            user_id = user.json()["id"]
            profile = await client.get(f"{SUPABASE_URL}/rest/v1/agents",
                headers=headers, params={"user_id": f"eq.{user_id}", "select": "id,role", "limit": "1"})
            if profile.status_code != 200 or not profile.json():
                raise HTTPException(403, "An agent profile is required.")
            return profile.json()[0]
    except httpx.HTTPError as exc:
        raise HTTPException(503, "Authentication service unavailable.") from exc
