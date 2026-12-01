// Live telemetry from the server (Server-Sent Events) lives in one reactive store.
import { reactive } from './vue.js';
import { LANES } from './geometry.js';

export const store = reactive({
  connected: false,
  queues: {},
  db: { cadets: 0, completions: 0, certificates: 0, eventsByType: {} },
  settings: { duplicateRate: 0.05, hotfix: false },
  log: [],
  history: { progress: [], analytics: [], certificates: [] },
  throughput: 0,
  dots: [],
});

let dotId = 0;

// Spawn a few animated dots on an edge. A tick can represent hundreds of
// messages, so we cap the number of dots: the map shows activity, the
// counters show the exact numbers.
function spawn(edge, n = 0, kind = 'ok') {
  const count = Math.min(n, 4);
  for (let i = 0; i < count; i++) {
    const id = ++dotId;
    store.dots.push({ id, edge, kind, dur: 0.7 + Math.random() * 0.4, born: performance.now() });
    setTimeout(() => {
      const idx = store.dots.findIndex((d) => d.id === id);
      if (idx >= 0) store.dots.splice(idx, 1);
    }, 1300);
  }
}

function onTick(tick) {
  store.connected = true;
  store.queues = tick.queues;
  store.db = tick.db;
  store.settings = tick.settings;

  for (const entry of tick.logs ?? []) store.log.unshift(entry);
  if (store.log.length > 60) store.log.length = 60;

  const d = tick.deltas ?? {};
  let acks = 0;
  spawn('shell-api', d['api:ingest']);
  spawn('api-topic', d['topic:publish']);
  for (const { name } of LANES) {
    const h = store.history[name];
    h.push(tick.queues[name]?.depth ?? 0);
    if (h.length > 80) h.shift();
    spawn(`topic-${name}`, d[`${name}:enqueue`]);
    spawn(`${name}-worker`, d[`${name}:deliver`]);
    spawn(`worker-${name}-db`, d[`${name}:ack`]);
    spawn(`${name}-retry`, d[`${name}:retry`], 'warn');
    acks += d[`${name}:ack`] ?? 0;
  }
  store.throughput = Math.round(acks / 0.25);
}

export function connect() {
  const es = new EventSource('/api/telemetry');
  es.onmessage = (e) => onTick(JSON.parse(e.data));
  es.onerror = () => { store.connected = false; }; // EventSource reconnects by itself
}
