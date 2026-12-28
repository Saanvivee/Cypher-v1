"""Supabase-backed supervisor review state, accessed with the caller's JWT."""
import json

import httpx
from fastapi import HTTPException, Request

from ml_backend.api.auth import AUTH_REQUIRED, SUPABASE_KEY, SUPABASE_URL


async def _request(request: Request, method: str, path: str, **kwargs):
    if not AUTH_REQUIRED or not SUPABASE_URL or not SUPABASE_KEY:
        raise HTTPException(503, "Persistent review storage requires authenticated Supabase.")
    headers = {"apikey": SUPABASE_KEY, "Authorization": request.headers.get("authorization", "")}
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            response = await client.request(method, f"{SUPABASE_URL}/rest/v1/{path}", headers=headers, **kwargs)
        if response.status_code >= 400:
            raise HTTPException(503, "Persistent review storage is unavailable. Check the review migration.")
        return response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(503, "Persistent review storage is unavailable.") from exc


async def read_reviews(request: Request, call_ids: list[str]) -> list[dict]:
    params = {"select": "call_id,status,assigned_to,updated_by,updated_at"}
    if call_ids:
        params["call_id"] = "in.(" + ",".join(json.dumps(cid) for cid in call_ids) + ")"
    else:
        params["limit"] = "0"
    return await _request(request, "GET", "cypher_review_cases", params=params)


async def apply_review(request: Request, call_id: str, action: str) -> dict:
    return await _request(request, "POST", "rpc/cypher_apply_review_action",
                          json={"p_call_id": call_id, "p_action": action})
