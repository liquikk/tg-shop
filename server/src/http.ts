// Небольшой роутер поверх node:http: маршруты, JSON, раздача собранного фронтенда.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { AppError } from './db.ts';

export interface Req {
  raw: http.IncomingMessage;
  method: string;
  path: string;
  query: URLSearchParams;
  params: Record<string, string>;
  ip: string;
  json<T = any>(): Promise<T>;
  bytes(limit: number): Promise<Uint8Array>;
}

export type Result =
  | { status?: number; json: unknown }
  | { status?: number; body: Uint8Array | string; type: string; headers?: Record<string, string> }
  | void;

type Handler = (req: Req) => Promise<Result> | Result;

interface Route { method: string; parts: string[]; handler: Handler }

export class Router {
  private routes: Route[] = [];
  add(method: string, pattern: string, handler: Handler) {
    this.routes.push({ method, parts: pattern.split('/').filter(Boolean), handler });
    return this;
  }
  get(p: string, h: Handler) { return this.add('GET', p, h); }
  post(p: string, h: Handler) { return this.add('POST', p, h); }
  put(p: string, h: Handler) { return this.add('PUT', p, h); }
  patch(p: string, h: Handler) { return this.add('PATCH', p, h); }
  delete(p: string, h: Handler) { return this.add('DELETE', p, h); }

  match(method: string, pathname: string): { handler: Handler; params: Record<string, string> } | 'method' | null {
    const parts = pathname.split('/').filter(Boolean);
    let methodMismatch = false;
    for (const r of this.routes) {
      if (r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        if (r.parts[i].startsWith(':')) params[r.parts[i].slice(1)] = decodeURIComponent(parts[i]);
        else if (r.parts[i] !== parts[i]) { ok = false; break; }
      }
      if (!ok) continue;
      if (r.method !== method) { methodMismatch = true; continue; }
      return { handler: r.handler, params };
    }
    return methodMismatch ? 'method' : null;
  }
}

function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tooBig = () => new AppError(413, 'Слишком большой запрос');
    // Размер известен заранее — отказываем сразу, не читая тело
    if (Number(req.headers['content-length']) > limit) return reject(tooBig());
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (c: Buffer) => {
      if (over) return;
      size += c.length;
      if (size > limit) {
        // Остаток тела не храним; соединение закроется после ответа (Connection: close)
        over = true;
        chunks.length = 0;
        reject(tooBig());
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Мини-приложение открывается во фрейме веб-версий Telegram, поэтому frame-ancestors разрешает их
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://telegram.org",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",
  ].join('; '),
};

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

export interface ServerOptions {
  router: Router;
  staticDir: string | null;
  /** Сколько своих прокси стоит перед сервером (0 — обращения идут напрямую) */
  trustProxyHops: number;
  /** Перехват запросов до роутера (webhook бота) */
  raw?: (req: http.IncomingMessage, res: http.ServerResponse, pathname: string) => boolean;
}

export function createServer(opts: ServerOptions): http.Server {
  const server = http.createServer(async (req, res) => {
    let url: URL;
    let pathname: string;
    try {
      url = new URL(req.url || '/', 'http://localhost');
      pathname = url.pathname;
      decodeURIComponent(pathname); // «%E0» и подобное — сразу 400, а не ошибка где-то дальше
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Bad request');
    }
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    if (req.headers['x-forwarded-proto'] === 'https') res.setHeader('Strict-Transport-Security', 'max-age=31536000');

    try {
      if (opts.raw?.(req, res, pathname)) return;

      if (pathname.startsWith('/api/')) {
        const m = opts.router.match(req.method || 'GET', pathname);
        if (m === null) return send(res, 404, { error: 'Не найдено' });
        if (m === 'method') return send(res, 405, { error: 'Метод не поддерживается' });
        // Защита от CSRF: запросы, меняющие данные, принимаются только как JSON или фото с нашего же сайта
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          const site = req.headers['sec-fetch-site'];
          if (site && site !== 'same-origin' && site !== 'none') return send(res, 403, { error: 'Запрос с чужого сайта' });
        }
        const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
        const r: Req = {
          raw: req,
          method: req.method || 'GET',
          path: pathname,
          query: url.searchParams,
          params: m.params,
          ip: clientIp(fwd, opts.trustProxyHops, req.socket.remoteAddress),
          async json() {
            const ct = String(req.headers['content-type'] || '');
            if (!ct.startsWith('application/json')) throw new AppError(415, 'Ожидается JSON');
            const buf = await readBody(req, 256 * 1024);
            try {
              return buf.length ? JSON.parse(buf.toString('utf8')) : {};
            } catch {
              throw new AppError(400, 'Неверный JSON');
            }
          },
          async bytes(limit) {
            return new Uint8Array(await readBody(req, limit));
          },
        };
        const result = await m.handler(r);
        if (!result) return send(res, 204, null);
        if ('json' in result) return send(res, result.status ?? 200, result.json);
        res.writeHead(result.status ?? 200, { 'Content-Type': result.type, ...(result.headers || {}) });
        res.end(result.body);
        return;
      }

      if (opts.staticDir && (req.method === 'GET' || req.method === 'HEAD')) return serveStatic(opts.staticDir, pathname, res);
      send(res, 404, { error: 'Не найдено' });
    } catch (e) {
      if (e instanceof AppError) return send(res, e.status, { error: e.message, field: e.field, details: e.details });
      console.error(e);
      send(res, 500, { error: 'Ошибка сервера, попробуйте ещё раз' });
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return server;
}

/**
 * Адрес клиента. Каждый прокси дописывает в X-Forwarded-For адрес, от которого получил запрос,
 * поэтому доверять можно только последним hops записям — начало списка клиент может подделать.
 */
export function clientIp(fwd: string[], hops: number, socketIp: string | undefined): string {
  if (hops > 0 && fwd.length) return fwd[Math.max(0, fwd.length - hops)];
  return socketIp || '';
}

function send(res: http.ServerResponse, status: number, body: unknown) {
  if (res.headersSent) return res.end();
  if (status === 204 || body === null) {
    res.writeHead(status === 200 ? 204 : status);
    return res.end();
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (status === 413) headers.Connection = 'close';
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function serveStatic(dir: string, pathname: string, res: http.ServerResponse) {
  let rel = decodeURIComponent(pathname);
  if (rel.includes('\0')) return send(res, 400, { error: 'Неверный путь' });
  let file = path.join(dir, path.normalize(rel));
  if (!file.startsWith(dir)) return send(res, 403, { error: 'Нет доступа' });
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // Приложение одностраничное: неизвестные пути отдают index.html
    file = path.join(dir, 'index.html');
    if (!fs.existsSync(file)) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Фронтенд не собран: выполните npm run build');
    }
  }
  const ext = path.extname(file);
  const immutable = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}
