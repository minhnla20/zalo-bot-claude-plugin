#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverPath = path.join(rootDir, 'mcpb', 'server', 'index.js');
const manifestPath = path.join(rootDir, 'mcpb', 'manifest.json');

const LIVE_MODE = process.argv.includes('--live');

function createMcpClient(env) {
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const pending = new Map();
  let nextId = 1;
  let stderrLog = '';

  child.stderr.on('data', (chunk) => {
    stderrLog += chunk.toString('utf8');
  });

  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const msg = JSON.parse(trimmed);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  function send(method, params) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for response to ${method}`));
      }, 15_000);
      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  function notify(method, params) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  async function close() {
    child.stdin.end();
    const exitCode = await new Promise((resolve) => child.on('close', resolve));
    return { exitCode, stderrLog };
  }

  return { send, notify, close };
}

async function runMockTests() {
  const TEST_TOKEN = 'mock-bot-999:mock-secret-for-unit-tests';
  const TEST_WEBHOOK_SECRET = 'my-super-secret-webhook-token-2026';
  const recordedCalls = [];

  const mockServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const contentType = req.headers['content-type'] || '';
      const parsedBody = contentType.includes('application/json') && rawBody ? JSON.parse(rawBody) : rawBody;

      recordedCalls.push({
        method: req.method,
        url: req.url,
        contentType,
        body: parsedBody,
      });

      const prefix = `/bot${TEST_TOKEN}/`;
      if (!req.url.startsWith(prefix)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error_code: 401, description: `Unauthorized token in ${req.url}` }));
        return;
      }

      const apiMethod = req.url.slice(prefix.length);

      switch (apiMethod) {
        case 'getMe':
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              result: {
                id: '999999999999999999',
                account_name: 'bot.mocktest',
                account_type: 'BASIC',
                can_join_groups: true,
              },
            })
          );
          return;

        case 'sendMessage':
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              result: { message_id: 'msg-001', date: 1750000000000 },
            })
          );
          return;

        case 'sendPhoto':
        case 'sendFile':
        case 'sendVoice':
        case 'sendSticker':
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              result: { message_id: `msg-${apiMethod}`, date: 1750000000001 },
            })
          );
          return;

        case 'sendChatAction':
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;

        case 'setWebhook':
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              result: { url: parsedBody.url, updated_at: 1750000000002 },
            })
          );
          return;

        case 'getWebhookInfo':
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              result: { url: 'https://bot.example.com/webhook', updated_at: 1750000000002 },
            })
          );
          return;

        case 'testWebhook':
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, result: { status: 'ok', http_status: 200 } }));
          return;

        case 'deleteWebhook':
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, result: { url: '', updated_at: 1750000000003 } }));
          return;

        case 'getUpdates':
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              result: {
                event_name: 'message.text.received',
                message: { text: 'Hello bot', chat: { id: 'chat-42' } },
              },
            })
          );
          return;

        default:
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error_code: 404, description: 'Not Found' }));
      }
    });
  });

  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const { port } = mockServer.address();
  const mockBaseUrl = `http://127.0.0.1:${port}`;

  const tmpFile = path.join(os.tmpdir(), `zalo-bot-test-${Date.now()}.txt`);
  fs.writeFileSync(tmpFile, 'hello from multipart upload test', 'utf8');

  try {
    // --- Test Suite A: Full happy-path + validation + webhook listener ---
    const client = createMcpClient({
      ZALO_BOT_TOKEN: TEST_TOKEN,
      ZALO_API_BASE_URL: mockBaseUrl,
      ZALO_WEBHOOK_SECRET_TOKEN: TEST_WEBHOOK_SECRET,
      ZALO_DEFAULT_CHAT_ID: 'default-chat-123',
    });

    const initRes = await client.send('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'test-runner', version: '1.0.0' },
    });
    assert.equal(initRes.result.serverInfo.name, 'zalo-bot');
    client.notify('notifications/initialized', {});

    const pingRes = await client.send('ping', {});
    assert.deepEqual(pingRes.result, {});

    // Verify tool list matches mcpb/manifest.json exactly
    const listRes = await client.send('tools/list', {});
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.deepEqual(
      listRes.result.tools.map((t) => t.name),
      manifest.tools.map((t) => t.name),
      'Server tools/list must match mcpb/manifest.json tools'
    );

    // 1. zalo_get_me
    const meRes = await client.send('tools/call', { name: 'zalo_get_me', arguments: {} });
    assert.ok(!meRes.result.isError);
    assert.equal(JSON.parse(meRes.result.content[0].text).result.account_name, 'bot.mocktest');

    // 2. zalo_send_message (using default_chat_id fallback + parse_mode)
    const msgRes = await client.send('tools/call', {
      name: 'zalo_send_message',
      arguments: { text: '**Xin chào** Zalo!', parse_mode: 'markdown' },
    });
    assert.ok(!msgRes.result.isError);
    const sendMsgCall = recordedCalls.find((c) => c.url.endsWith('/sendMessage'));
    assert.equal(sendMsgCall.body.chat_id, 'default-chat-123');
    assert.equal(sendMsgCall.body.parse_mode, 'markdown');

    // 3. zalo_send_photo (URL) + zalo_send_file (multipart upload)
    const photoRes = await client.send('tools/call', {
      name: 'zalo_send_photo',
      arguments: { photo: 'https://example.com/pic.png', caption: 'Demo' },
    });
    assert.ok(!photoRes.result.isError);

    const fileRes = await client.send('tools/call', {
      name: 'zalo_send_file',
      arguments: { file_path: tmpFile, file_name: 'report.txt' },
    });
    assert.ok(!fileRes.result.isError);
    const fileCall = recordedCalls.find((c) => c.url.endsWith('/sendFile'));
    assert.ok(fileCall.contentType.includes('multipart/form-data'));
    assert.ok(String(fileCall.body).includes('hello from multipart upload test'));

    // 4. zalo_send_sticker, zalo_send_voice, zalo_send_chat_action
    assert.ok(!(await client.send('tools/call', { name: 'zalo_send_sticker', arguments: { sticker: 'stk1' } })).result.isError);
    assert.ok(!(await client.send('tools/call', { name: 'zalo_send_voice', arguments: { voice_url: 'https://example.com/a.aac' } })).result.isError);
    assert.ok(!(await client.send('tools/call', { name: 'zalo_send_chat_action', arguments: { action: 'typing' } })).result.isError);

    // 5. Webhook validation & APIs
    const badWebhookLocal = await client.send('tools/call', {
      name: 'zalo_set_webhook',
      arguments: { url: 'https://localhost:3847/webhook' },
    });
    assert.equal(badWebhookLocal.result.isError, true, 'Should reject localhost webhook URL');

    const badWebhookShortSecret = await client.send('tools/call', {
      name: 'zalo_set_webhook',
      arguments: { url: 'https://bot.example.com/webhook', secret_token: 'short' },
    });
    assert.equal(badWebhookShortSecret.result.isError, true, 'Should reject secret_token < 8 chars');

    const goodWebhook = await client.send('tools/call', {
      name: 'zalo_set_webhook',
      arguments: { url: 'https://bot.example.com/webhook' },
    });
    assert.ok(!goodWebhook.result.isError);

    assert.ok(!(await client.send('tools/call', { name: 'zalo_get_webhook_info', arguments: {} })).result.isError);
    assert.ok(!(await client.send('tools/call', { name: 'zalo_test_webhook', arguments: {} })).result.isError);
    assert.ok(!(await client.send('tools/call', { name: 'zalo_delete_webhook', arguments: {} })).result.isError);
    assert.ok(!(await client.send('tools/call', { name: 'zalo_get_updates', arguments: { timeout: 5 } })).result.isError);

    // 6. Local Webhook Listener with X-Bot-Api-Secret-Token verification
    const startRes = await client.send('tools/call', {
      name: 'zalo_start_webhook_listener',
      arguments: { port: 0, path: '/zalo-hook' },
    });
    assert.ok(!startRes.result.isError);
    const listenerInfo = JSON.parse(startRes.result.content[0].text);
    assert.equal(listenerInfo.running, true);
    assert.equal(listenerInfo.secretTokenConfigured, true);

    // Health check
    const healthResp = await fetch(listenerInfo.healthUrl);
    assert.equal(healthResp.status, 200);

    // Unauthorized webhook POST (wrong secret -> 403)
    const unauthResp = await fetch(listenerInfo.localUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bot-Api-Secret-Token': 'wrong-secret',
      },
      body: JSON.stringify({ event_name: 'message.text.received' }),
    });
    assert.equal(unauthResp.status, 403);

    // Authorized webhook POST (valid secret -> 200)
    const okResp = await fetch(listenerInfo.localUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bot-Api-Secret-Token': TEST_WEBHOOK_SECRET,
      },
      body: JSON.stringify({
        event_name: 'message.text.received',
        message: { text: 'Ping from Zalo', chat: { id: 'user-99' } },
      }),
    });
    assert.equal(okResp.status, 200);

    // Read & clear buffered events
    const eventsRes = await client.send('tools/call', {
      name: 'zalo_get_webhook_events',
      arguments: { clear: true, event_name: 'message.text.received' },
    });
    const eventsData = JSON.parse(eventsRes.result.content[0].text);
    assert.equal(eventsData.count, 1);
    assert.equal(eventsData.events[0].payload.message.text, 'Ping from Zalo');
    assert.equal(eventsData.totalBuffered, 0);

    const stopRes = await client.send('tools/call', {
      name: 'zalo_stop_webhook_listener',
      arguments: {},
    });
    assert.equal(JSON.parse(stopRes.result.content[0].text).stopped, true);

    const { exitCode } = await client.close();
    assert.equal(exitCode, 0, 'MCP server should exit cleanly with code 0');

    // --- Test Suite B: Missing / unexpanded token + redaction ---
    const unconfiguredClient = createMcpClient({
      ZALO_BOT_TOKEN: '${user_config.bot_token}',
      ZALO_API_BASE_URL: mockBaseUrl,
    });
    const missingTokenRes = await unconfiguredClient.send('tools/call', {
      name: 'zalo_get_me',
      arguments: {},
    });
    assert.equal(missingTokenRes.result.isError, true);
    assert.ok(missingTokenRes.result.content[0].text.includes('ZALO_BOT_TOKEN is not configured'));
    await unconfiguredClient.close();

    // Redaction check on 401 error
    const badToken = 'mock-bad-111:invalid-token-must-never-leak';
    const badClient = createMcpClient({
      ZALO_BOT_TOKEN: badToken,
      ZALO_API_BASE_URL: mockBaseUrl,
    });
    const errRes = await badClient.send('tools/call', { name: 'zalo_get_me', arguments: {} });
    assert.equal(errRes.result.isError, true);
    assert.ok(
      !errRes.result.content[0].text.includes(badToken),
      'Error response must redact the raw bot token'
    );
    await badClient.close();

    console.log(
      '✔ All MCP server, Zalo API client, multipart upload, token redaction, and Webhook listener tests passed.'
    );
  } finally {
    mockServer.close();
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
}

async function runLiveSmokeTest() {
  if (!process.env.ZALO_BOT_TOKEN) {
    throw new Error('ZALO_BOT_TOKEN environment variable is required for --live smoke test.');
  }

  const client = createMcpClient({
    ZALO_BOT_TOKEN: process.env.ZALO_BOT_TOKEN,
  });

  try {
    await client.send('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'live-smoke-test', version: '1.0.0' },
    });
    client.notify('notifications/initialized', {});

    const meRes = await client.send('tools/call', { name: 'zalo_get_me', arguments: {} });
    assert.ok(!meRes.result.isError, `Live getMe failed: ${meRes.result.content[0].text}`);
    const meData = JSON.parse(meRes.result.content[0].text);
    assert.equal(meData.ok, true);

    const whRes = await client.send('tools/call', { name: 'zalo_get_webhook_info', arguments: {} });
    assert.ok(!whRes.result.isError, `Live getWebhookInfo failed: ${whRes.result.content[0].text}`);
    const whData = JSON.parse(whRes.result.content[0].text);
    assert.equal(whData.ok, true);

    console.log('✔ Live Zalo Bot API smoke test passed:');
    console.log('  - getMe:', JSON.stringify(meData.result));
    console.log('  - getWebhookInfo:', JSON.stringify(whData.result));
  } finally {
    await client.close();
  }
}

await runMockTests();
if (LIVE_MODE) {
  await runLiveSmokeTest();
}
