#!/usr/bin/env python3
"""Bread Chat FCM forwarder — a minimal Matrix Push Gateway for Android.

Why this exists: on our home server, Sygnal's Twisted HTTP client cannot POST to
fcm.googleapis.com (TLS "ConnectionLost"), so Android push never leaves the box —
while iOS/APNs via Sygnal works fine. This service implements the Android half of the
Matrix Push Gateway API and forwards to FCM v1 using a plain `requests` client — the
exact google-auth + requests path we proved returns HTTP 200 on this host.

Deployment: runs on the SAME machine as the homeserver (Conduwuit), so Conduwuit can
POST to it over localhost. iOS is untouched: iOS pushers keep pointing at Sygnal.

Privacy: Bread Chat registers `event_id_only` pushers, so the notify payload carries
only room_id/event_id — never message plaintext. This forwarder relays exactly that
and nothing more; on-device crypto decrypts the event for display.

Endpoint:  POST /_matrix/push/v1/notify   (Matrix Push Gateway API)
Response:  {"rejected": ["<pushkey>", ...]}  dead FCM tokens for the homeserver to prune

Env:
  FCM_SERVICE_ACCOUNT_FILE  path to the Firebase service-account JSON (same as Sygnal's)
  FCM_PROJECT_ID            optional; defaults to project_id inside the SA file
  FCM_FWD_HOST              bind host (default 127.0.0.1 — localhost only)
  FCM_FWD_PORT              bind port (default 5001)
"""
from __future__ import annotations

import json
import logging
import os
import threading
from typing import Optional

import requests
from flask import Flask, jsonify, request
from google.oauth2 import service_account
import google.auth.transport.requests as gart

SA_PATH = os.environ["FCM_SERVICE_ACCOUNT_FILE"]
with open(SA_PATH) as _f:
    PROJECT_ID = os.environ.get("FCM_PROJECT_ID") or json.load(_f)["project_id"]

FCM_URL = f"https://fcm.googleapis.com/v1/projects/{PROJECT_ID}/messages:send"
SCOPES = ["https://www.googleapis.com/auth/firebase.messaging"]

_creds = service_account.Credentials.from_service_account_file(SA_PATH, scopes=SCOPES)
_creds_lock = threading.Lock()

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("fcm-forwarder")

# FCM data-only messages default to NORMAL priority, which Android Doze batches for
# minutes — so we must send HIGH to wake the device promptly ("high" lowercase is the
# correct v1 value). Logged at import so a stale/un-restarted deploy is obvious: if the
# running process doesn't print this, it predates the priority fix and pushes will lag.
FCM_PRIORITY = "high"
log.info("fcm-forwarder loaded — android message priority = %s", FCM_PRIORITY)

app = Flask(__name__)


def _access_token() -> str:
    """Thread-safe OAuth token, refreshed on expiry (google-auth caches until ~expiry)."""
    with _creds_lock:
        if not _creds.valid:
            _creds.refresh(gart.Request())
        return _creds.token


def _send_one(pushkey: str, data: dict) -> Optional[str]:
    """Send one FCM v1 data message. Returns the pushkey if it should be REJECTED
    (token permanently invalid), else None."""
    body = {
        "message": {
            "token": pushkey,
            # Data-only (no `notification` block) so the app's FirebaseMessagingService
            # always handles it and decrypts on-device — matches iOS event_id_only.
            "data": {k: str(v) for k, v in data.items()},
            "android": {"priority": FCM_PRIORITY},
        }
    }
    r = requests.post(
        FCM_URL,
        headers={
            "Authorization": f"Bearer {_access_token()}",
            "Content-Type": "application/json",
        },
        json=body,
        timeout=10,
    )
    if r.status_code == 200:
        return None
    try:
        status = r.json().get("error", {}).get("status")
    except ValueError:
        status = None
    # Dead token → tell the homeserver to prune this pusher.
    if r.status_code == 404 or status in ("NOT_FOUND", "UNREGISTERED", "INVALID_ARGUMENT"):
        log.info("rejecting dead pushkey %s… (%s %s)", pushkey[:12], r.status_code, status)
        return pushkey
    # Transient (5xx / quota / auth): do NOT reject — the homeserver will retry later.
    log.warning("transient FCM error for %s… : %s %s", pushkey[:12], r.status_code, r.text[:200])
    return None


@app.post("/_matrix/push/v1/notify")
def notify():
    payload = request.get_json(force=True, silent=True) or {}
    n = payload.get("notification", {}) or {}
    devices = n.get("devices", []) or []

    base: dict = {}
    if n.get("event_id"):
        base["event_id"] = n["event_id"]
    if n.get("room_id"):
        base["room_id"] = n["room_id"]
    unread = (n.get("counts") or {}).get("unread")
    if unread is not None:
        base["unread"] = unread

    rejected: list[str] = []
    for d in devices:
        pushkey = d.get("pushkey")
        if not pushkey:
            continue
        try:
            if _send_one(pushkey, base):
                rejected.append(pushkey)
        except Exception as e:  # never 500 the homeserver over one bad device
            log.warning("send failed for %s… : %s", str(pushkey)[:12], e)
    return jsonify({"rejected": rejected})


@app.get("/health")
def health():
    return jsonify({"ok": True, "project_id": PROJECT_ID})


if __name__ == "__main__":
    host = os.environ.get("FCM_FWD_HOST", "127.0.0.1")
    port = int(os.environ.get("FCM_FWD_PORT", "5001"))
    log.info("FCM forwarder listening on %s:%s → project %s", host, port, PROJECT_ID)
    app.run(host=host, port=port, threaded=True)
