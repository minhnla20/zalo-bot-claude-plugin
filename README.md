# Zalo Bot Claude Plugin

A standard [Claude Plugin](https://code.claude.com/docs/en/plugins/overview) and [MCPB Desktop Extension](https://github.com/modelcontextprotocol/mcpb) for the **Zalo Bot Platform** ([docs](https://bot.zaloplatforms.com/docs/webhook/)).

Zero external npm dependencies (pure Node.js ≥ 18) — supports all **12 official Zalo Bot Platform HTTP APIs** plus a built-in local **Webhook Listener** with strict `X-Bot-Api-Secret-Token` verification.

## Features

- **Secure API Configuration Input (`user_config`)**:
  - In **Claude Desktop (`.mcpb`)**, installing the extension opens a native configuration form where you enter your **Zalo Bot Token** (`sensitive: true`, masked and stored securely by the OS keychain), optional Webhook URL, Webhook Secret Token, and Default Chat ID.
  - In **Claude Code (`.mcp.json`)**, configure via environment variables (`ZALO_BOT_TOKEN`, `ZALO_WEBHOOK_URL`, `ZALO_WEBHOOK_SECRET_TOKEN`, `ZALO_DEFAULT_CHAT_ID`).
- **Full Zalo Bot Platform API Coverage (12 official methods + 3 local webhook tools)**:
  - Bot & Polling: `zalo_get_me`, `zalo_get_updates`
  - Webhook Management: `zalo_set_webhook`, `zalo_get_webhook_info`, `zalo_test_webhook`, `zalo_delete_webhook`
  - Outbound Messaging & Media: `zalo_send_message`, `zalo_send_photo`, `zalo_send_sticker`, `zalo_send_voice`, `zalo_send_file`, `zalo_send_chat_action`
  - Local Webhook Receiver: `zalo_start_webhook_listener`, `zalo_get_webhook_events`, `zalo_stop_webhook_listener`
- **Built-in Claude Skills**:
  - `/zalo-bot:zalo-bot-messaging` — Verify bot status, send text/rich messages, photos, files, voice notes, stickers, and typing indicators.
  - `/zalo-bot:zalo-bot-webhook` — Configure, test, and receive real-time Zalo Webhook events with `X-Bot-Api-Secret-Token` verification.
- **Automated CI/CD**: GitHub Actions workflows validate manifests, run full MCP & webhook integration tests, and build both `.zip` (Claude Plugin) and `.mcpb` (MCP Bundle) release artifacts with SHA-256 checksums.

## MCP Tools Exposed

| Tool | Zalo API / Function | Description |
| --- | --- | --- |
| `zalo_get_me` | `POST /getMe` | Verify Bot Token and get basic bot info |
| `zalo_get_updates` | `POST /getUpdates` | Long-polling updates (local/dev; mutually exclusive with Webhook) |
| `zalo_set_webhook` | `POST /setWebhook` | Register public HTTPS Webhook URL + `secret_token` (8–256 chars) |
| `zalo_get_webhook_info` | `POST /getWebhookInfo` | Inspect current Webhook URL and last update time |
| `zalo_test_webhook` | `POST /testWebhook` | Trigger an immediate connectivity test from Zalo to your Webhook URL |
| `zalo_delete_webhook` | `POST /deleteWebhook` | Remove Webhook configuration |
| `zalo_send_message` | `POST /sendMessage` | Send text (1–2000 chars) with optional `markdown`/`html` `parse_mode` or `text_styles` |
| `zalo_send_photo` | `POST /sendPhoto` | Send photo by HTTPS URL or local file upload (`multipart/form-data`) + `caption` |
| `zalo_send_sticker` | `POST /sendSticker` | Send Zalo sticker by ID |
| `zalo_send_voice` | `POST /sendVoice` | Send `.aac` voice message by HTTPS URL or local file upload |
| `zalo_send_file` | `POST /sendFile` | Send document/file by HTTPS URL or local file upload + `file_name` |
| `zalo_send_chat_action` | `POST /sendChatAction` | Show `typing` or `upload_photo` indicator |
| `zalo_start_webhook_listener` | Local HTTP Server | Listen on `127.0.0.1:3847/webhook` with `X-Bot-Api-Secret-Token` check |
| `zalo_get_webhook_events` | Local Event Buffer | Read buffered incoming webhook events (`message.text.received`, etc.) |
| `zalo_stop_webhook_listener` | Local HTTP Server | Stop the local webhook listener |

## Installation & Configuration

### 1. Claude Desktop (via `.mcpb` — Recommended)

1. Download `zalo-bot-v<version>.mcpb` from [GitHub Releases](../../releases) (or build locally with `npm run build`).
2. Open **Claude Desktop → Settings → Extensions** and install the `.mcpb` file (or double-click it).
3. In the Extension configuration dialog, enter:
   - **Zalo Bot Token** *(required)*: Your HTTP API token from [Zalo Bot Creator](https://zalo.me/s/botcreator/) (`<bot_id>:<secret>`).
   - **Webhook Secret Token** *(optional)*: A secret string (8–256 characters) for `X-Bot-Api-Secret-Token` verification.
   - **Default Webhook URL** *(optional)*: Your public HTTPS webhook URL.
   - **Default Chat ID** *(optional)*: Default recipient or group `chat_id`.

### 2. Claude Code (via Marketplace or local directory)

Export your Zalo Bot Token in your shell environment (never commit it to git):

```bash
export ZALO_BOT_TOKEN="<bot_id>:<secret>"
# Optional:
export ZALO_WEBHOOK_SECRET_TOKEN="your-8-to-256-char-secret"
export ZALO_WEBHOOK_URL="https://your-domain.com/webhook"
export ZALO_DEFAULT_CHAT_ID="your-default-chat-id"
```

Then install via Claude Code marketplace:

```bash
/plugin marketplace add minhnla20/zalo-bot-claude-plugin
/plugin install zalo-bot@zalo-bot-marketplace
```

Or test locally from a cloned copy:

```bash
claude --plugin-dir ./zalo-bot-claude-plugin
```

### 3. Claude.ai / Cowork (via `.zip`)

1. Download `zalo-bot-claude-plugin-v<version>.zip` from [GitHub Releases](../../releases).
2. In Claude Desktop (Cowork) or claude.ai, open **Settings → Plugins → Add → Upload plugin** and upload the `.zip` file.

## Repository Structure

```text
zalo-bot-claude-plugin/
├── .claude-plugin/
│   ├── plugin.json              # Standard Claude Plugin manifest
│   ├── marketplace.json         # Self-hosted Claude Code marketplace catalog
│   └── icon.png                 # Plugin icon
├── .mcp.json                    # Stdio MCP server config for Claude Code
├── skills/
│   ├── zalo-bot-messaging/SKILL.md
│   └── zalo-bot-webhook/SKILL.md
├── mcpb/
│   ├── manifest.json            # MCPB v0.3 bundle manifest with user_config
│   ├── .mcpbignore
│   ├── icon.png
│   └── server/
│       ├── index.js             # Zero-dependency stdio JSON-RPC 2.0 MCP server
│       ├── zalo-client.js       # Zalo Bot Platform HTTP/multipart API client
│       └── webhook-listener.js  # Local HTTP webhook receiver with secret verification
├── scripts/
│   ├── validate.mjs             # Manifest, version & structure validator
│   ├── test-server.mjs          # Automated MCP server & webhook integration tests
│   └── build.mjs                # Builds dist/*.zip, dist/*.mcpb & SHA256SUMS.txt
└── .github/workflows/
    ├── ci.yml                   # Validate, test & build on push/PR
    └── release.yml              # Publish .zip & .mcpb on v* tags
```

## Development & Building Locally

Requires Node.js ≥ 18 and `zip`.

```bash
# Validate manifests, tool parity, and plugin layout
npm run validate

# Run automated MCP server, API client, and webhook listener tests
npm test

# Optional: run live read-only smoke test against your real Zalo Bot (getMe + getWebhookInfo)
ZALO_BOT_TOKEN="<bot_id>:<secret>" node scripts/test-server.mjs --live

# Build dist/zalo-bot-claude-plugin-v*.zip and dist/zalo-bot-v*.mcpb
npm run build
```

## Security Best Practices

- Never hardcode or commit `ZALO_BOT_TOKEN` or `ZALO_WEBHOOK_SECRET_TOKEN` into git.
- In Claude Desktop, both fields are marked `"sensitive": true` in `mcpb/manifest.json` so they are masked in the UI and stored securely.
- All MCP server logs and error messages automatically redact the bot token.

## Author

**Nguyễn Lê Anh Minh ([minhnla20](https://github.com/minhnla20))**

## License

[MIT](LICENSE)
