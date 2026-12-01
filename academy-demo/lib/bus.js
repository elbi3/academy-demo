// Tiny telemetry collector. Everything interesting that happens (a message was
// enqueued, delivered, acknowledged...) increments a counter here. Every 250 ms
// the server drains the counters and pushes them to the Ops view over SSE.
// Counting instead of streaming every event keeps a 1,000-message burst cheap.

const counters = new Map();
let logs = [];

export function count(key, n = 1) {
  counters.set(key, (counters.get(key) ?? 0) + n);
}

// level: 'info' | 'warn' | 'error' | 'ok'
export function log(level, text) {
  logs.push({ t: Date.now(), level, text });
  if (logs.length > 200) logs = logs.slice(-200);
}

export function drain() {
  const deltas = Object.fromEntries(counters);
  counters.clear();
  const out = logs.slice(-30);
  logs = [];
  return { deltas, logs: out };
}
