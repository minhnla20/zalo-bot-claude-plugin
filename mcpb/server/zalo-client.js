'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const DEFAULT_API_BASE_URL = 'https://bot-api.zaloplatforms.com';

/**
 * Resolve an environment variable, ignoring unexpanded MCPB / Claude Plugin placeholders.
 */
function resolveEnv(name, fallback = '') {
  const raw = process.env[name];
  if (typeof raw !== 'string') {
    return fallback;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return fallback;
  }
  if (trimmed.includes('${user_config.') || (trimmed.startsWith('${') && trimmed.endsWith('}'))) {
    return fallback;
  }
  return trimmed;
}

function getConfig() {
  const apiBaseUrl = resolveEnv('ZALO_API_BASE_URL', DEFAULT_API_BASE_URL).replace(/\/+$/, '');
  return {
    botToken: resolveEnv('ZALO_BOT_TOKEN', ''),
    webhookUrl: resolveEnv('ZALO_WEBHOOK_URL', ''),
    webhookSecretToken: resolveEnv('ZALO_WEBHOOK_SECRET_TOKEN', ''),
    defaultChatId: resolveEnv('ZALO_DEFAULT_CHAT_ID', ''),
    apiBaseUrl,
  };
}

function redactToken(text, token) {
  if (!text || !token) {
    return String(text || '');
  }
  return String(text).split(token).join('[REDACTED_BOT_TOKEN]');
}

function isPrivateOrLocalHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }
  // IPv4 private/loopback ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
  }
  return false;
}

function validateWebhookUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error(
      'Webhook URL is required. Pass `url` or configure `ZALO_WEBHOOK_URL` in Extension Settings.'
    );
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid Webhook URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Zalo Bot Webhook URL must use HTTPS (e.g. https://your-domain.com/webhook).');
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new Error(
      `Webhook URL hostname "${parsed.hostname}" is local/private and will be rejected by Zalo Bot Platform. Use a public HTTPS domain or a tunnel (Cloudflare Tunnel / ngrok).`
    );
  }
  return parsed.toString();
}

function validateSecretToken(secret) {
  if (!secret || typeof secret !== 'string') {
    throw new Error(
      'Webhook secret_token is required (8–256 characters). Pass `secret_token` or configure `ZALO_WEBHOOK_SECRET_TOKEN` in Extension Settings.'
    );
  }
  if (secret.length < 8 || secret.length > 256) {
    throw new Error(
      `Webhook secret_token length must be between 8 and 256 characters (got ${secret.length}).`
    );
  }
  return secret;
}

function requireBotToken(config) {
  if (!config.botToken) {
    throw new Error(
      'ZALO_BOT_TOKEN is not configured. Open Claude Desktop → Settings → Extensions → Zalo Bot to enter your Zalo Bot Token, or export ZALO_BOT_TOKEN in your environment.'
    );
  }
  return config.botToken;
}

function resolveChatId(explicitChatId, config) {
  const chatId = (explicitChatId || config.defaultChatId || '').trim();
  if (!chatId) {
    throw new Error(
      'chat_id is required. Pass `chat_id` or configure `ZALO_DEFAULT_CHAT_ID` in Extension Settings.'
    );
  }
  return chatId;
}

async function parseZaloResponse(response, method, token) {
  const rawText = await response.text();
  let parsed = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const detail = parsed ? JSON.stringify(parsed) : rawText.slice(0, 500);
    throw new Error(
      redactToken(`Zalo API ${method} failed with HTTP ${response.status}: ${detail}`, token)
    );
  }

  if (parsed && parsed.ok === false) {
    const code = parsed.error_code !== undefined ? ` (error_code: ${parsed.error_code})` : '';
    const desc = parsed.description || JSON.stringify(parsed);
    throw new Error(redactToken(`Zalo API ${method} error${code}: ${desc}`, token));
  }

  return parsed ?? { ok: true, raw: rawText };
}

async function callJsonApi(method, payload, options = {}) {
  const config = getConfig();
  const token = requireBotToken(config);
  const url = `${config.apiBaseUrl}/bot${token}/${method}`;

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs || 35_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const fetchOptions = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      signal: controller.signal,
    };

    if (payload && Object.keys(payload).length > 0) {
      fetchOptions.body = JSON.stringify(payload);
    }

    const response = await fetch(url, fetchOptions);
    return await parseZaloResponse(response, method, token);
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Zalo API ${method} timed out after ${timeoutMs}ms.`);
    }
    throw new Error(redactToken(err.message, token));
  } finally {
    clearTimeout(timer);
  }
}

async function callMultipartApi(method, fields, fileFieldName, filePath, explicitFileName) {
  const config = getConfig();
  const token = requireBotToken(config);
  const url = `${config.apiBaseUrl}/bot${token}/${method}`;

  const resolvedPath = path.resolve(filePath);
  let fileBuffer;
  try {
    fileBuffer = await fs.readFile(resolvedPath);
  } catch (err) {
    throw new Error(`Failed to read local file "${filePath}": ${err.message}`);
  }

  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null && value !== '') {
      form.append(key, String(value));
    }
  }

  const uploadName = explicitFileName || path.basename(resolvedPath);
  const blob = new Blob([fileBuffer]);
  form.append(fileFieldName, blob, uploadName);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
      },
      body: form,
      signal: controller.signal,
    });
    return await parseZaloResponse(response, method, token);
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Zalo API ${method} file upload timed out after 60000ms.`);
    }
    throw new Error(redactToken(err.message, token));
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  DEFAULT_API_BASE_URL,
  resolveEnv,
  getConfig,
  redactToken,
  validateWebhookUrl,
  validateSecretToken,
  requireBotToken,
  resolveChatId,
  callJsonApi,
  callMultipartApi,
};
