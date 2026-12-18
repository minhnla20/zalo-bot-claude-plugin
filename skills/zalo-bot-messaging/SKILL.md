---
name: zalo-bot-messaging
description: Send text messages, rich-formatted messages, photos, files, voice notes, stickers, and typing indicators using the connected Zalo Bot MCP server. Use when the user asks to message a Zalo user or group, check bot status, or poll recent updates.
---

# Zalo Bot Messaging

Use the connected `zalo-bot` MCP server to interact with Zalo Bot Platform (`https://bot-api.zaloplatforms.com`).

## Workflow

1. **Verify bot configuration first** (if unsure whether the token is valid):
   - Call `zalo_get_me` to confirm the Bot Token is configured and inspect `id`, `account_name`, `account_type`, and `can_join_groups`.
   - If `ZALO_BOT_TOKEN` is missing, instruct the user to open **Claude Desktop → Settings → Extensions → Zalo Bot** (for `.mcpb`) or set `ZALO_BOT_TOKEN` in their environment (for Claude Code).

2. **Send typing indicator for longer replies** (optional):
   - Call `zalo_send_chat_action` with `chat_id` and `action: "typing"` before preparing a long response.

3. **Send messages or media**:
   - **Text (`zalo_send_message`)**:
     - `text` must be 1–2000 characters. Split longer content into multiple messages.
     - Optional `parse_mode`: `"markdown"` or `"html"`. (Do not combine `parse_mode` with `text_styles`; `parse_mode` takes precedence.)
     - `chat_id` can be omitted if `ZALO_DEFAULT_CHAT_ID` is configured in Extension Settings.
   - **Photo (`zalo_send_photo`)**: Pass either a direct HTTPS `photo` URL or a local `file_path` (uploaded via `multipart/form-data`), plus optional `caption` (1–2000 chars).
   - **File (`zalo_send_file`)**: Pass either `file_url` or local `file_path`, plus optional display `file_name`.
   - **Voice (`zalo_send_voice`)**: Pass either `voice_url` (`.aac` HTTPS URL) or local `.aac` `file_path`.
   - **Sticker (`zalo_send_sticker`)**: Pass `sticker` ID from `https://stickers.zaloapp.com/`.

4. **Check incoming messages in Polling mode** (development only):
   - Call `zalo_get_updates` with optional `timeout` (seconds).
   - Remember: `getUpdates` is mutually exclusive with Webhook mode. If a webhook is active, either use the Webhook workflow (`/zalo-bot:zalo-bot-webhook`) or call `zalo_delete_webhook` first.

## Security Reminder
- Never print or echo the user's raw `ZALO_BOT_TOKEN` in chat messages, logs, or committed files.
