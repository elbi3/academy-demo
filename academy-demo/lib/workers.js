// The "backend" of the academy: ingest -> topic -> queues -> workers -> database.
import { randomUUID } from 'node:crypto';
import { Queue } from './queue.js';
import { count, log } from './bus.js';
import { db, settings, resetDb } from './state.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---- Queues (one per consumer, like SQS queues subscribed to one SNS topic) ----
export const queues = {
  progress: new Queue('progress', { delayMs: 30, concurrency: 6 }),
  analytics: new Queue('analytics', { delayMs: 15, concurrency: 8 }),
  // Deliberately the slow one, so a burst makes its queue visibly back up.
  certificates: new Queue('certificates', { delayMs: 250, concurrency: 3 }),
};

// Topic subscriptions. The certificates queue has a filter: it only wants
// completed lessons (like an SNS filter policy).
const subscriptions = [
  { queue: 'progress', accepts: () => true },
  { queue: 'analytics', accepts: () => true },
  { queue: 'certificates', accepts: (e) => e.type === 'lesson.completed' },
];

export function publish(event) {
  count('topic:publish');
  for (const sub of subscriptions) {
    if (sub.accepts(event)) queues[sub.queue].enqueue(event);
  }
}

// ---- Idempotent consumers ----
// Delivery is at-least-once, so each worker remembers which eventIds it has
// already handled and ignores repeats.
const seen = { progress: new Set(), analytics: new Set(), certificates: new Set() };

function alreadyHandled(worker, event) {
  if (seen[worker].has(event.eventId)) {
    count(`${worker}:dupignored`);
    return true;
  }
  return false;
}

queues.progress.start(async (event) => {
  if (alreadyHandled('progress', event)) return;
  // The "bug": a producer sent lessonId = null and this code does not expect it.
  // After the hotfix it handles null gracefully.
  if (event.lessonId == null && !settings.hotfix) {
    throw new Error('TypeError: lessonId is null');
  }
  const cadet = db.cadets.get(event.cadetId) ?? { id: event.cadetId, completed: new Set(), events: 0, lastType: null };
  cadet.events++;
  cadet.lastType = event.type;
  if (event.type === 'lesson.completed' && event.lessonId != null && !cadet.completed.has(event.lessonId)) {
    cadet.completed.add(event.lessonId);
    db.completions++;
  }
  db.cadets.set(cadet.id, cadet);
  seen.progress.add(event.eventId);
});

queues.analytics.start(async (event) => {
  if (alreadyHandled('analytics', event)) return;
  db.eventsByType[event.type] = (db.eventsByType[event.type] ?? 0) + 1;
  seen.analytics.add(event.eventId);
});

queues.certificates.start(async (event) => {
  if (alreadyHandled('certificates', event)) return;
  seen.certificates.add(event.eventId);
  if (event.lessonId == null) return;
  db.certificates.push({ id: randomUUID().slice(0, 8), cadetId: event.cadetId, lessonId: event.lessonId, issuedAt: Date.now() });
  const n = db.certificates.length;
  if (n <= 3 || n % 50 === 0) log('ok', `certificates: issued certificate #${n} to ${event.cadetId} (module ${event.lessonId})`);
});

// ---- Ingest API logic ----
const TYPES = new Set(['lesson.started', 'lesson.progress', 'quiz.answered', 'lesson.completed']);

// Validate, stamp, publish, and return immediately. The API does NOT wait for
// workers: that is what lets it answer 202 Accepted in microseconds.
export function ingest(raw) {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, 'body must be a JSON object');
  const { cadetId, type, lessonId, payload } = raw;
  if (typeof cadetId !== 'string' || cadetId.length === 0 || cadetId.length > 64) throw new HttpError(400, 'cadetId must be a string up to 64 chars');
  if (!TYPES.has(type)) throw new HttpError(400, 'unknown event type');
  if (!Number.isInteger(lessonId) || lessonId < 1 || lessonId > 99) throw new HttpError(400, 'lessonId must be an integer 1-99');
  const event = { eventId: randomUUID(), cadetId, type, lessonId, payload: payload ?? null, receivedAt: Date.now() };
  count('api:ingest');
  publish(event);
  return event.eventId;
}

// ---- Simulation controls (used by the Ops view) ----
let generation = 0;

export function burst(cadets = 100, spreadMs = 3000) {
  cadets = Math.max(1, Math.min(2000, Math.floor(cadets) || 1));
  const gen = generation;
  for (let i = 0; i < cadets; i++) {
    const cadetId = `cadet-${String(i + 1).padStart(4, '0')}`;
    const lessonId = 1 + (i % 3);
    const steps = [
      ['lesson.started', null],
      ['lesson.progress', { percent: 100 }],
      ['quiz.answered', { correct: Math.random() < 0.8 }],
      ['lesson.completed', null],
    ];
    let at = Math.random() * spreadMs;
    for (const [type, payload] of steps) {
      at += 50 + Math.random() * 400;
      setTimeout(() => {
        if (gen !== generation) return; // a reset happened: drop it
        try { ingest({ cadetId, type, lessonId, payload }); } catch { /* ignore */ }
      }, at);
    }
  }
  log('info', `Launched ${cadets} cadets (${cadets * 4} events over ~${Math.round(spreadMs / 1000)}s)`);
}

export function configureWorker(name, { online, delayMs }) {
  const q = queues[name];
  if (!q) throw new HttpError(404, 'unknown worker');
  if (typeof online === 'boolean' && online !== q.online) {
    q.online = online;
    log(online ? 'ok' : 'warn', `${name} worker ${online ? 'back online' : 'taken offline'}`);
  }
  if (Number.isFinite(delayMs)) q.delayMs = Math.max(0, Math.min(5000, delayMs));
}

export function setDuplicateRate(rate) {
  settings.duplicateRate = Math.max(0, Math.min(0.5, Number(rate) || 0));
  log('info', `Duplicate redelivery rate set to ${Math.round(settings.duplicateRate * 100)}%`);
}

// A malformed event that slipped past a different producer's validation.
export function injectPoison() {
  const event = { eventId: randomUUID(), cadetId: 'cadet-poison', type: 'lesson.completed', lessonId: null, payload: null, receivedAt: Date.now() };
  count('api:ingest');
  publish(event);
  log('warn', 'Injected a malformed event (lessonId = null)');
}

export function setHotfix(on) {
  settings.hotfix = Boolean(on);
  log('ok', settings.hotfix ? 'Hotfix deployed: progress worker now handles null lessonId' : 'Hotfix rolled back');
}

export function redriveDlq() {
  let moved = 0;
  for (const q of Object.values(queues)) moved += q.redrive();
  log('info', `Redrove ${moved} message(s) from dead-letter queues`);
  return moved;
}

export function resetAll() {
  generation++;
  for (const q of Object.values(queues)) q.reset();
  for (const s of Object.values(seen)) s.clear();
  resetDb();
  log('info', 'Simulation reset');
}

export function snapshot() {
  return {
    queues: Object.fromEntries(Object.entries(queues).map(([name, q]) => [name, q.snapshot()])),
    db: {
      cadets: db.cadets.size,
      completions: db.completions,
      certificates: db.certificates.length,
      eventsByType: db.eventsByType,
    },
    settings: { ...settings },
  };
}
