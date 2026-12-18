#!/usr/bin/env node
'use strict';

/**
 * Zero-dependency MCP Server (stdio, JSON-RPC 2.0) for Zalo Bot Platform.
 *
 * Implements all 12 official Zalo Bot Platform HTTP APIs + 3 local Webhook
 * listener tools with X-Bot-Api-Secret-Token verification.
 */

const readline = require('node:readline');
const {
  getConfig,
  redactToken,
  validateWebhookUrl,
  validateSecretToken,
  resolveChatId,
  callJsonApi,
  callMultipartApi,
} = require('./zalo-client');
const { WebhookListener } = require('./webhook-listener');

const SERVER_INFO = {
  name: 'zalo-bot',
  version: '1.0.0',
};

const SUPPORTED_PROTOCOL_VERSION = '2025-03-26';
const webhookListener = new WebhookListener();

const TOOLS = [
  {
    name: 'zalo_get_me',
    description:
      'Verify the configured Zalo Bot Token and return basic bot information (id, account_name, account_type, can_join_groups).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_get_updates',
    description:
      'Receive new updates from Zalo Bot via long polling (development/local use). Note: getUpdates does not work while a Webhook is active; call zalo_delete_webhook first if switching from Webhook to Polling.',
    inputSchema: {
      type: 'object',
      properties: {
        timeout: {
          type: 'integer',
          description: 'HTTP long-polling timeout in seconds (e.g. 5 to 30).',
          minimum: 1,
          maximum: 60,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_set_webhook',
    description:
      'Configure a public HTTPS Webhook URL and secret_token (8-256 characters) for the Zalo Bot. Zalo will send POST events with header X-Bot-Api-Secret-Token.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description:
            'Public HTTPS Webhook URL (cannot be localhost/127.0.0.1/private IP). Optional if ZALO_WEBHOOK_URL is configured.',
        },
        secret_token: {
          type: 'string',
          description:
            'Secret token (8 to 256 characters) sent by Zalo in the X-Bot-Api-Secret-Token header. Optional if ZALO_WEBHOOK_SECRET_TOKEN is configured.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_get_webhook_info',
    description: 'Retrieve the current Webhook URL configuration and last updated timestamp.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_test_webhook',
    description:
      'Trigger an immediate connectivity test from Zalo Bot Platform to the currently configured Webhook URL.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_delete_webhook',
    description:
      'Remove the current Webhook configuration (required before using zalo_get_updates polling).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_send_message',
    description:
      'Send a text message (1 to 2000 characters) to a Zalo user or group chat, optionally formatted with parse_mode (markdown/html) or text_styles.',
    inputSchema: {
      type: 'object',
      properties: {
        chat_id: {
          type: 'string',
          description: 'Recipient user ID or group chat ID. Optional if ZALO_DEFAULT_CHAT_ID is set.',
        },
        text: {
          type: 'string',
          description: 'Message text (1 to 2000 characters).',
          minLength: 1,
          maxLength: 2000,
        },
        parse_mode: {
          type: 'string',
          enum: ['markdown', 'html'],
          description: 'Optional rich-text parser mode: "markdown" or "html".',
        },
        text_styles: {
          type: 'array',
          description:
            'Optional array of raw text style runs (ignored by Zalo if parse_mode is also set).',
          items: { type: 'object' },
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_send_photo',
    description:
      'Send an image to a Zalo user or group via a direct HTTPS URL (`photo`) OR a local file upload (`file_path`), with an optional caption (1-2000 chars).',
    inputSchema: {
      type: 'object',
      properties: {
        chat_id: {
          type: 'string',
          description: 'Recipient user ID or group chat ID. Optional if ZALO_DEFAULT_CHAT_ID is set.',
        },
        photo: {
          type: 'string',
          description: 'Direct HTTPS URL to the image. Mutually exclusive with file_path.',
        },
        file_path: {
          type: 'string',
          description:
            'Absolute local path to an image file to upload via multipart/form-data. Mutually exclusive with photo.',
        },
        caption: {
          type: 'string',
          description: 'Optional caption text (1 to 2000 characters).',
          maxLength: 2000,
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_send_sticker',
    description: 'Send a Zalo sticker by sticker ID to a user or group chat.',
    inputSchema: {
      type: 'object',
      properties: {
        chat_id: {
          type: 'string',
          description: 'Recipient user ID or group chat ID. Optional if ZALO_DEFAULT_CHAT_ID is set.',
        },
        sticker: {
          type: 'string',
          description: 'Sticker ID from https://stickers.zaloapp.com/.',
        },
      },
      required: ['sticker'],
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_send_voice',
    description:
      'Send an .aac voice message to a Zalo user or group via HTTPS `voice_url` OR local file upload (`file_path`).',
    inputSchema: {
      type: 'object',
      properties: {
        chat_id: {
          type: 'string',
          description: 'Recipient user ID or group chat ID. Optional if ZALO_DEFAULT_CHAT_ID is set.',
        },
        voice_url: {
          type: 'string',
          description: 'Direct HTTPS URL to an .aac audio file. Mutually exclusive with file_path.',
        },
        file_path: {
          type: 'string',
          description:
            'Absolute local path to an .aac audio file to upload via multipart/form-data. Mutually exclusive with voice_url.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_send_file',
    description:
      'Send a document/file to a Zalo user or group via HTTPS `file_url` OR local file upload (`file_path`), with an optional display `file_name`.',
    inputSchema: {
      type: 'object',
      properties: {
        chat_id: {
          type: 'string',
          description: 'Recipient user ID or group chat ID. Optional if ZALO_DEFAULT_CHAT_ID is set.',
        },
        file_url: {
          type: 'string',
          description: 'Direct HTTPS URL to the file. Mutually exclusive with file_path.',
        },
        file_path: {
          type: 'string',
          description:
            'Absolute local path to a file to upload via multipart/form-data. Mutually exclusive with file_url.',
        },
        file_name: {
          type: 'string',
          description: 'Optional display filename shown in the Zalo conversation.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_send_chat_action',
    description:
      'Display a temporary chat action indicator (`typing` or `upload_photo`) in a Zalo conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        chat_id: {
          type: 'string',
          description: 'Recipient user ID or group chat ID. Optional if ZALO_DEFAULT_CHAT_ID is set.',
        },
        action: {
          type: 'string',
          enum: ['typing', 'upload_photo'],
          description: 'Chat action type: "typing" or "upload_photo".',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_start_webhook_listener',
    description:
      'Start a local HTTP server (default http://127.0.0.1:3847/webhook) to receive Zalo Webhook POST events with X-Bot-Api-Secret-Token verification. Expose it via Cloudflare Tunnel or ngrok, then register the public HTTPS URL with zalo_set_webhook.',
    inputSchema: {
      type: 'object',
      properties: {
        port: {
          type: 'integer',
          description: 'Local TCP port to listen on (default: 3847; use 0 for an ephemeral port).',
          minimum: 0,
          maximum: 65535,
        },
        path: {
          type: 'string',
          description: 'Webhook endpoint path (default: "/webhook").',
        },
        secret_token: {
          type: 'string',
          description:
            'Expected X-Bot-Api-Secret-Token header value. Falls back to ZALO_WEBHOOK_SECRET_TOKEN if configured.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_get_webhook_events',
    description:
      'Read buffered Zalo Webhook events received by the local webhook listener (message.text.received, message.image.received, etc.).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          description: 'Maximum number of recent events to return (default: 20).',
          minimum: 1,
          maximum: 200,
        },
        clear: {
          type: 'boolean',
          description: 'If true, clear returned events from the in-memory buffer (default: false).',
        },
        event_name: {
          type: 'string',
          description:
            'Optional filter by Zalo event_name (e.g. "message.text.received", "message.image.received").',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'zalo_stop_webhook_listener',
    description: 'Stop the currently running local Zalo Webhook listener HTTP server.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

function writeStdout(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function writeResult(id, result) {
  if (id === undefined || id === null) return;
  writeStdout({ jsonrpc: '2.0', id, result });
}

function writeError(id, code, message, data) {
  if (id === undefined || id === null) return;
  const error = { code, message };
  if (data !== undefined) {
    error.data = data;
  }
  writeStdout({ jsonrpc: '2.0', id, error });
}

function toolSuccess(data) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function toolError(message) {
  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: message,
      },
    ],
  };
}

async function handleToolCall(name, args = {}) {
  const config = getConfig();

  switch (name) {
    case 'zalo_get_me': {
      const data = await callJsonApi('getMe', {});
      return toolSuccess(data);
    }

    case 'zalo_get_updates': {
      const payload = {};
      let timeoutMs = 35_000;
      if (args.timeout !== undefined) {
        const secs = Number(args.timeout);
        payload.timeout = String(secs);
        timeoutMs = (secs + 10) * 1000;
      }
      const data = await callJsonApi('getUpdates', payload, { timeoutMs });
      return toolSuccess(data);
    }

    case 'zalo_set_webhook': {
      const url = validateWebhookUrl(args.url || config.webhookUrl);
      const secretToken = validateSecretToken(args.secret_token || config.webhookSecretToken);
      const data = await callJsonApi('setWebhook', {
        url,
        secret_token: secretToken,
      });
      return toolSuccess(data);
    }

    case 'zalo_get_webhook_info': {
      try {
        const data = await callJsonApi('getWebhookInfo', {});
        return toolSuccess({ configured: Boolean(data?.result?.url), ...data });
      } catch (err) {
        if (err.message.includes('error_code: 404')) {
          return toolSuccess({
            ok: true,
            configured: false,
            result: {
              url: '',
              note: 'No webhook is currently configured for this bot (Zalo returned error_code 404). Use zalo_set_webhook to register one, or zalo_get_updates for polling.',
            },
          });
        }
        throw err;
      }
    }

    case 'zalo_test_webhook': {
      const data = await callJsonApi('testWebhook', {});
      return toolSuccess(data);
    }

    case 'zalo_delete_webhook': {
      const data = await callJsonApi('deleteWebhook', {});
      return toolSuccess(data);
    }

    case 'zalo_send_message': {
      const chatId = resolveChatId(args.chat_id, config);
      if (typeof args.text !== 'string' || args.text.length < 1 || args.text.length > 2000) {
        throw new Error('`text` must be a string between 1 and 2000 characters.');
      }
      const payload = {
        chat_id: chatId,
        text: args.text,
      };
      if (args.parse_mode) {
        payload.parse_mode = args.parse_mode;
      } else if (Array.isArray(args.text_styles) && args.text_styles.length > 0) {
        payload.text_styles = args.text_styles;
      }
      const data = await callJsonApi('sendMessage', payload);
      return toolSuccess(data);
    }

    case 'zalo_send_photo': {
      const chatId = resolveChatId(args.chat_id, config);
      const hasUrl = Boolean(args.photo);
      const hasFile = Boolean(args.file_path);
      if (hasUrl === hasFile) {
        throw new Error('Provide exactly one of `photo` (HTTPS URL) or `file_path` (local image file).');
      }
      if (hasFile) {
        const fields = { chat_id: chatId };
        if (args.caption) fields.caption = args.caption;
        const data = await callMultipartApi('sendPhoto', fields, 'photo', args.file_path);
        return toolSuccess(data);
      }
      const payload = { chat_id: chatId, photo: args.photo };
      if (args.caption) payload.caption = args.caption;
      const data = await callJsonApi('sendPhoto', payload);
      return toolSuccess(data);
    }

    case 'zalo_send_sticker': {
      const chatId = resolveChatId(args.chat_id, config);
      if (!args.sticker || typeof args.sticker !== 'string') {
        throw new Error('`sticker` ID is required.');
      }
      const data = await callJsonApi('sendSticker', {
        chat_id: chatId,
        sticker: args.sticker,
      });
      return toolSuccess(data);
    }

    case 'zalo_send_voice': {
      const chatId = resolveChatId(args.chat_id, config);
      const hasUrl = Boolean(args.voice_url);
      const hasFile = Boolean(args.file_path);
      if (hasUrl === hasFile) {
        throw new Error(
          'Provide exactly one of `voice_url` (HTTPS .aac URL) or `file_path` (local .aac file).'
        );
      }
      if (hasFile) {
        const data = await callMultipartApi('sendVoice', { chat_id: chatId }, 'voice', args.file_path);
        return toolSuccess(data);
      }
      const data = await callJsonApi('sendVoice', {
        chat_id: chatId,
        voice_url: args.voice_url,
      });
      return toolSuccess(data);
    }

    case 'zalo_send_file': {
      const chatId = resolveChatId(args.chat_id, config);
      const hasUrl = Boolean(args.file_url);
      const hasFile = Boolean(args.file_path);
      if (hasUrl === hasFile) {
        throw new Error('Provide exactly one of `file_url` (HTTPS URL) or `file_path` (local file).');
      }
      if (hasFile) {
        const fields = { chat_id: chatId };
        if (args.file_name) fields.file_name = args.file_name;
        const data = await callMultipartApi(
          'sendFile',
          fields,
          'file',
          args.file_path,
          args.file_name
        );
        return toolSuccess(data);
      }
      const payload = { chat_id: chatId, file_url: args.file_url };
      if (args.file_name) payload.file_name = args.file_name;
      const data = await callJsonApi('sendFile', payload);
      return toolSuccess(data);
    }

    case 'zalo_send_chat_action': {
      const chatId = resolveChatId(args.chat_id, config);
      if (!['typing', 'upload_photo'].includes(args.action)) {
        throw new Error('`action` must be "typing" or "upload_photo".');
      }
      const data = await callJsonApi('sendChatAction', {
        chat_id: chatId,
        action: args.action,
      });
      return toolSuccess(data);
    }

    case 'zalo_start_webhook_listener': {
      const secretToken = args.secret_token || config.webhookSecretToken || '';
      const status = await webhookListener.start({
        port: args.port !== undefined ? args.port : 3847,
        path: args.path || '/webhook',
        secretToken,
      });
      return toolSuccess({
        ...status,
        note: secretToken
          ? 'X-Bot-Api-Secret-Token verification is ENABLED.'
          : 'WARNING: No secret_token provided; incoming webhook requests will not be header-verified.',
      });
    }

    case 'zalo_get_webhook_events': {
      const result = webhookListener.getEvents({
        limit: args.limit,
        clear: Boolean(args.clear),
        eventName: args.event_name,
      });
      return toolSuccess(result);
    }

    case 'zalo_stop_webhook_listener': {
      const result = await webhookListener.stop();
      return toolSuccess(result);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleMessage(rawLine) {
  let msg;
  try {
    msg = JSON.parse(rawLine);
  } catch (err) {
    process.stderr.write(`[zalo-bot-mcp] Invalid JSON from stdin: ${err.message}\n`);
    writeError(null, -32700, 'Parse error');
    return;
  }

  const { id, method, params } = msg;

  // Notifications have no id and expect no response
  if (method && method.startsWith('notifications/')) {
    return;
  }

  try {
    switch (method) {
      case 'initialize': {
        const clientVersion = params?.protocolVersion || SUPPORTED_PROTOCOL_VERSION;
        writeResult(id, {
          protocolVersion: clientVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
        });
        return;
      }

      case 'ping': {
        writeResult(id, {});
        return;
      }

      case 'tools/list': {
        writeResult(id, { tools: TOOLS });
        return;
      }

      case 'tools/call': {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        if (!toolName || typeof toolName !== 'string') {
          writeError(id, -32602, 'Invalid params: missing tool name');
          return;
        }
        try {
          const result = await handleToolCall(toolName, toolArgs);
          writeResult(id, result);
        } catch (err) {
          const config = getConfig();
          const safeMsg = redactToken(err.message || String(err), config.botToken);
          writeResult(id, toolError(safeMsg));
        }
        return;
      }

      default:
        writeError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    const config = getConfig();
    const safeMsg = redactToken(err.message || String(err), config.botToken);
    process.stderr.write(`[zalo-bot-mcp] Internal error: ${safeMsg}\n`);
    writeError(id, -32603, safeMsg);
  }
}

let queue = Promise.resolve();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  queue = queue.then(() => handleMessage(trimmed)).catch((err) => {
    process.stderr.write(`[zalo-bot-mcp] Unhandled error: ${err.stack || err.message}\n`);
  });
});

async function shutdown() {
  try {
    await webhookListener.stop();
  } catch {
    // ignore cleanup error
  }
  process.exit(0);
}

rl.on('close', () => {
  queue.finally(() => shutdown());
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
