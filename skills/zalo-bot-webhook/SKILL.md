---
name: zalo-bot-webhook
description: Set up, verify, test, and receive real-time Zalo Bot Webhook events with X-Bot-Api-Secret-Token verification. Use when the user asks to configure a Zalo Bot webhook, debug webhook delivery, or listen for incoming Zalo messages locally via a tunnel.
---

# Zalo Bot Webhook Setup & Event Handling

Follow the official Zalo Bot Platform Webhook specification (`https://bot.zaloplatforms.com/docs/webhook/`).

## Key Rules from Zalo Bot Platform
- Webhooks and `getUpdates` (long polling) are **mutually exclusive**.
- Webhook `url` **must be publicly reachable over HTTPS**. `localhost`, `127.0.0.1`, and private LAN IPs (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`) are rejected.
- `secret_token` must be **8 to 256 characters**. Zalo sends it on every `POST` request in the `X-Bot-Api-Secret-Token` HTTP header. Always verify it and return HTTP `403` on mismatch.

## Workflow

### 1. Inspect Current Webhook State
- Call `zalo_get_webhook_info` to see whether a webhook is currently configured.

### 2. Local Development with Built-in Webhook Listener + Tunnel
If the user wants to receive live events locally inside Claude:
1. Start the local listener:
   - Call `zalo_start_webhook_listener` with `port` (default `3847`), `path` (default `"/webhook"`), and a strong `secret_token` (8–256 chars, or reuse `ZALO_WEBHOOK_SECRET_TOKEN`).
2. Expose the local port over public HTTPS using Cloudflare Tunnel or ngrok:
   ```bash
   cloudflared tunnel --url http://127.0.0.1:3847
   # or
   ngrok http 3847
   ```
3. Register the public HTTPS URL + `/webhook` path:
   - Call `zalo_set_webhook` with `url: "https://<tunnel-domain>/webhook"` and the same `secret_token`.
4. Verify connectivity:
   - Call `zalo_test_webhook` immediately after `zalo_set_webhook` to confirm Zalo can reach the endpoint and receives HTTP `200`.
5. Read & reply to incoming events:
   - Call `zalo_get_webhook_events` (optionally filtering by `event_name` such as `message.text.received`, `message.image.received`, `message.sticker.received`, `message.voice.received`, `message.file.received`, `message.link.received`).
   - Extract `chat.id` / `sender.id` from the event payload and reply using `zalo_send_message`.
6. Clean up when done:
   - Call `zalo_stop_webhook_listener` (and `zalo_delete_webhook` if switching back to `getUpdates`).

### 3. Production Webhook Management
- Register or update: `zalo_set_webhook` with production HTTPS `url` and `secret_token`.
- Diagnose delivery issues: `zalo_get_webhook_info` → `zalo_test_webhook`.
- Disable webhook: `zalo_delete_webhook`.
