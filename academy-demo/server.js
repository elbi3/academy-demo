// Zero-dependency Node server that listens on TWO ports = two origins.
//
//   :3000  "app origin"     the Vue shell + the whole API (ingest, telemetry, sim)
//   :3001  "content origin" ONLY serves lesson pages and lesson data
//
// The lesson iframe lives on :3001, so it is cross-origin to the shell. It has
// no way to reach the ingest API (that route does not exist on :3001) and the
// shell cannot read its DOM. The two sides can only talk through postMessage.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HttpError, snapshot, ingest, burst, resetAll, queues, configureWorker,
  setDuplicateRate, injectPoison, setHotfix, redriveDlq,
} from './lib/workers.js';
import { drain } from './lib/bus.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const APP_ORIGIN = 'http://localhost:3000';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': MIME['.json'] });
  res.end(JSON.stringify(body));
}

async function readJson(req, limit = 100_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'body too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid JSON');
  }
}

// ---- Telemetry: Server-Sent Events, one tick every 250 ms ----
const clients = new Set();

setInterval(() => {
  const tick = { t: Date.now(), ...snapshot(), ...drain() }; // drain() resets the counters
  const data = `data: ${JSON.stringify(tick)}\n\n`;
  for (const res of clients) res.write(data);
}, 250);

function openStream(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  res.write(`data: ${JSON.stringify({ t: Date.now(), ...snapshot(), deltas: {}, logs: [] })}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
}

// ---- "Database" for lesson content ----
async function getLesson(id) {
  const raw = await readFile(path.join(__dirname, 'data', 'lessons.json'), 'utf8');
  return JSON.parse(raw).find((l) => String(l.id) === String(id));
}

async function handleApi(role, req, res, url) {
  // Available on BOTH origins: the lesson page loads its own content.
  if (req.method === 'GET' && url.pathname === '/api/lesson') {
    const lesson = await getLesson(url.searchParams.get('id') ?? '1');
    return json(res, lesson ? 200 : 404, lesson ?? { error: 'not found' });
  }

  // Everything else exists only on the app origin.
  if (role !== 'app') throw new HttpError(404, 'not available on the content origin');

  switch (`${req.method} ${url.pathname}`) {
    case 'POST /api/events': {
      const eventId = ingest(await readJson(req));
      return json(res, 202, { eventId }); // 202 Accepted: queued, not yet processed
    }
    case 'GET /api/telemetry':
      return openStream(req, res);
    case 'GET /api/state':
      return json(res, 200, snapshot());
    case 'POST /api/sim/burst': {
      const { cadets } = await readJson(req);
      burst(Number(cadets));
      return json(res, 202, { ok: true });
    }
    case 'POST /api/sim/worker': {
      const { name, online, delayMs } = await readJson(req);
      configureWorker(name, { online, delayMs });
      return json(res, 200, { ok: true });
    }
    case 'POST /api/sim/duplicates': {
      setDuplicateRate((await readJson(req)).rate);
      return json(res, 200, { ok: true });
    }
    case 'POST /api/sim/poison':
      injectPoison();
      return json(res, 202, { ok: true });
    case 'POST /api/sim/hotfix': {
      setHotfix((await readJson(req)).on);
      return json(res, 200, { ok: true });
    }
    case 'POST /api/sim/redrive':
      return json(res, 200, { moved: redriveDlq() });
    case 'POST /api/sim/reset':
      resetAll();
      return json(res, 200, { ok: true });
    default:
      throw new HttpError(404, 'no such route');
  }
}

function makeHandler(role) {
  return async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) return await handleApi(role, req, res, url);

      const rel = url.pathname === '/' ? '/index.html' : url.pathname;
      // The content origin only serves the lesson page.
      if (role === 'content' && rel !== '/lesson.html') throw new HttpError(404, 'Not found');

      const file = path.normalize(path.join(PUBLIC_DIR, rel));
      if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(403, 'Forbidden');

      const body = await readFile(file);
      const headers = { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' };
      // The server decides who may embed a page (this is the anti-clickjacking header).
      if (rel === '/lesson.html') headers['Content-Security-Policy'] = `frame-ancestors ${APP_ORIGIN}`;
      res.writeHead(200, headers);
      res.end(body);
    } catch (err) {
      if (err instanceof HttpError) return json(res, err.status, { error: err.message });
      if (err.code === 'ENOENT' || err.code === 'EISDIR') return json(res, 404, { error: 'Not found' });
      console.error(err);
      json(res, 500, { error: 'Server error' });
    }
  };
}

http.createServer(makeHandler('app')).listen(3000, () => console.log('App origin     http://localhost:3000'));
http.createServer(makeHandler('content')).listen(3001, () => console.log('Content origin http://localhost:3001'));
console.log(`\nOpen ${APP_ORIGIN} in your browser.\n`);
