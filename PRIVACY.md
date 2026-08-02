# Bread Chat — Privacy Policy

_Last updated: 2 August 2026_

Bread Chat ("the app") is a private messenger. This policy explains what data the app handles.

## The short version

Your messages, photos, videos, and voice notes are **end-to-end encrypted**. They're encrypted on your device before they leave it, and only the people in a chat can read them. Our servers only ever store and relay **ciphertext** — we cannot read your messages. No ads, no third-party analytics, no tracking.

## Information the app handles

**Account.** You create an account on a Matrix homeserver with a username and password. The server stores your username, a hashed password, and identifiers for your devices.

**Messages and media.** These are end-to-end encrypted using the Matrix protocol (Olm/Megolm). Encrypted content is stored on the homeserver so it can be delivered across devices, but it stays ciphertext the server operator cannot decrypt. Encryption keys live on your device, protected by a PIN and an encrypted key backup.

**Profile.** A display name or profile photo you set is stored on the homeserver and visible to people you chat with. (Profile photos are not end-to-end encrypted.)

**Push notifications.** If you enable notifications, the app registers a push token from Apple Push Notification service (APNs) or Firebase Cloud Messaging (FCM) with a push gateway so the server can wake your device. Notification content is decrypted on your device — the push service receives a wake signal, not your message content.

**GIFs (optional).** If you use the GIF picker, your search terms are sent to GIPHY to return results, subject to [GIPHY's privacy policy](https://support.giphy.com/hc/en-us/articles/360020027752-GIPHY-Privacy-Policy).

## What we don't do

- No advertising.
- No third-party analytics, tracking, or advertising SDKs.
- We do not sell your data.

## Retention and deletion

Encrypted messages remain on the homeserver until deleted. You can delete messages, and you can request account deletion by contacting us (see below).

## Where your data lives

Bread Chat works with a Matrix homeserver; the operator of the homeserver you connect to controls where that (encrypted) data is stored.

## Children

Bread Chat is not directed at children under 13 (or the minimum age in your country).

## Changes

We may update this policy; the date above reflects the latest version.

## Contact

Questions or requests? Please [open an issue](https://github.com/Absolute-Benjamin-Harris/Bread-Chat/issues).
