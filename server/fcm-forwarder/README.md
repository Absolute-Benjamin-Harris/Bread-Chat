# FCM forwarder (Android push gateway)

A ~130-line Matrix Push Gateway that delivers Bread Chat's **Android** pushes to Firebase
Cloud Messaging (FCM v1). It exists because on our home server **Sygnal's Twisted HTTP
client cannot POST to `fcm.googleapis.com`** (TLS "ConnectionLost"), even in Docker and on
a pinned Python — while iOS/APNs through Sygnal works fine. This service uses a plain
`requests` client (the google-auth + requests path we verified returns HTTP 200 on the box)
so it sidesteps the Twisted bug entirely.

```
iOS:      Conduwuit ──► Sygnal ──► APNs            (unchanged)
Android:  Conduwuit ──► fcm-forwarder ──► FCM v1   (this service)
```

Sygnal is **not** modified and **not** in the Android path. The Android app simply registers
its pusher with a different notify URL (this forwarder).

**Runs on the home server**, next to Conduwuit — it must be always-on and reachable by the
homeserver, and it reads the same Firebase service-account key Sygnal uses. It only relays
`event_id_only` (room_id/event_id) — never message content, so E2EE is preserved.

## Install (on the home server)

```bash
sudo mkdir -p /opt/fcm-forwarder
sudo cp forwarder.py requirements.txt /opt/fcm-forwarder/
sudo python3 -m venv /opt/fcm-forwarder/venv          # any Python 3.10+; Twisted is not used
sudo /opt/fcm-forwarder/venv/bin/pip install -r /opt/fcm-forwarder/requirements.txt
```

Point it at the same service-account JSON Sygnal uses (edit the path in the unit if different):

```bash
sudo cp fcm-forwarder.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now fcm-forwarder
systemctl status fcm-forwarder
curl -s localhost:5001/health          # -> {"ok": true, "project_id": "bread-chat-d4358"}
```

## Expose it to the homeserver

The Android pusher's `data.url` must be reachable by Conduwuit. Two options:

- **Same box (simplest):** if Conduwuit accepts an `http://localhost` pusher URL, register
  `http://127.0.0.1:5001/_matrix/push/v1/notify` and you're done — nothing is publicly exposed.
- **Reverse proxy (compatible everywhere):** keep the forwarder bound to `127.0.0.1` and add a
  path on your existing public host (the same one that fronts Sygnal). Example nginx:

  ```nginx
  location /fcm/_matrix/push/v1/notify {
      proxy_pass http://127.0.0.1:5001/_matrix/push/v1/notify;
      proxy_set_header Host $host;
  }
  ```
  Then the public URL is `https://homeserver.example.com/fcm/_matrix/push/v1/notify`.
  (Adapt to Caddy / `tailscale serve` if that's what fronts Sygnal.)

## Point the Android app at it

In the app's `.env.local`:

```
EXPO_PUBLIC_PUSH_GATEWAY_URL=https://homeserver.example.com/_matrix/push/v1/notify          # iOS → Sygnal (unchanged)
EXPO_PUBLIC_PUSH_GATEWAY_URL_ANDROID=https://homeserver.example.com/fcm/_matrix/push/v1/notify   # Android → this forwarder
```

Restart Metro (re-inlines env), reopen the app on the phone so it re-registers. The Android
pusher (`app_id: chat.bread.app.android`) now points at the forwarder; iOS is unaffected.

## Test

Kill the app on the phone → send a message from another account (**the account the phone is
signed into**). Watch the forwarder:

```bash
journalctl -u fcm-forwarder -f
```

A `200` from FCM means it's delivered. The notification may still not *display* until the
Android on-device decrypt service (phase 2) is built — but the message now reaches the device.
