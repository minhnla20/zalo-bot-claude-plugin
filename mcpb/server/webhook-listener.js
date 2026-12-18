'use strict';

const crypto = require('node:crypto');
const http = require('node:http');

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const DEFAULT_MAX_EVENTS = 200;

function timingSafeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

class WebhookListener {
  constructor() {
    this.server = null;
    this.port = null;
    this.host = '127.0.0.1';
    this.path = '/webhook';
    this.secretToken = '';
    this.maxEvents = DEFAULT_MAX_EVENTS;
    this.events = [];
    this.stats = {
      received: 0,
      rejectedUnauthorized: 0,
      rejectedInvalid: 0,
    };
  }

  isRunning() {
    return Boolean(this.server && this.server.listening);
  }

  getStatus() {
    return {
      running: this.isRunning(),
      host: this.host,
      port: this.port,
      path: this.path,
      localUrl: this.isRunning() ? `http://${this.host}:${this.port}${this.path}` : null,
      healthUrl: this.isRunning() ? `http://${this.host}:${this.port}/health` : null,
      secretTokenConfigured: Boolean(this.secretToken),
      bufferedEvents: this.events.length,
      stats: { ...this.stats },
    };
  }

  async start(options = {}) {
    if (this.isRunning()) {
      await this.stop();
    }

    const host = options.host || '127.0.0.1';
    const port = options.port !== undefined ? Number(options.port) : 3847;
    const rawPath = options.path || '/webhook';
    const normalizedPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const secretToken = options.secretToken || '';
    const maxEvents = options.maxEvents ? Math.max(1, Math.min(1000, Number(options.maxEvents))) : DEFAULT_MAX_EVENTS;

    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`Invalid port: ${options.port}. Must be an integer between 0 and 65535.`);
    }

    this.host = host;
    this.path = normalizedPath;
    this.secretToken = secretToken;
    this.maxEvents = maxEvents;

    const server = http.createServer((req, res) => {
      this._handleRequest(req, res);
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    this.server = server;
    const addr = server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : port;
    return this.getStatus();
  }

  async stop() {
    if (!this.server) {
      return { stopped: true, wasRunning: false };
    }
    const srv = this.server;
    this.server = null;
    this.port = null;
    await new Promise((resolve) => srv.close(() => resolve()));
    return { stopped: true, wasRunning: true };
  }

  getEvents(options = {}) {
    const { limit = 20, clear = false, eventName } = options;
    const safeLimit = Math.max(1, Math.min(this.maxEvents, Number(limit) || 20));

    let matched = this.events;
    if (eventName) {
      matched = matched.filter((evt) => evt.event_name === eventName);
    }

    const slice = matched.slice(-safeLimit);

    if (clear) {
      if (eventName) {
        this.events = this.events.filter((evt) => evt.event_name !== eventName);
      } else {
        this.events = [];
      }
    }

    return {
      running: this.isRunning(),
      count: slice.length,
      totalBuffered: this.events.length,
      events: slice,
    };
  }

  _handleRequest(req, res) {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, status: 'listening', path: this.path }));
      return;
    }

    if (reqUrl.pathname !== this.path) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, message: 'Not Found' }));
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, message: 'Method Not Allowed' }));
      return;
    }

    // Verify X-Bot-Api-Secret-Token header per Zalo Bot Platform Webhook docs
    if (this.secretToken) {
      const incomingSecret = req.headers['x-bot-api-secret-token'];
      if (
        typeof incomingSecret !== 'string' ||
        !timingSafeEqualString(incomingSecret, this.secretToken)
      ) {
        this.stats.rejectedUnauthorized += 1;
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, message: 'Unauthorized: invalid X-Bot-Api-Secret-Token' }));
        return;
      }
    }

    let size = 0;
    const chunks = [];
    let aborted = false;

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        aborted = true;
        this.stats.rejectedInvalid += 1;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, message: 'Payload Too Large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;

      const rawBody = Buffer.concat(chunks).toString('utf8');
      let payload;
      try {
        payload = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        this.stats.rejectedInvalid += 1;
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, message: 'Invalid JSON payload' }));
        return;
      }

      const eventRecord = {
        id: crypto.randomUUID(),
        received_at: new Date().toISOString(),
        event_name: payload?.event_name || payload?.result?.event_name || 'unknown',
        payload,
      };

      this.events.push(eventRecord);
      if (this.events.length > this.maxEvents) {
        this.events.splice(0, this.events.length - this.maxEvents);
      }
      this.stats.received += 1;

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  }
}

module.exports = {
  WebhookListener,
};
