// Layout of the architecture map (SVG units, viewBox 0 0 960 460) and the
// straight-line edges that animated "message dots" travel along.

export const NODES = {
  iframe: { x: 20, y: 50, w: 130, h: 56, title: 'Lesson iframe', sub: 'content origin :3001' },
  shell: { x: 20, y: 210, w: 130, h: 56, title: 'Cadet browser', sub: 'Vue shell :3000' },
  api: { x: 190, y: 210, w: 120, h: 56, title: 'Ingest API', sub: 'validate, then 202' },
  topic: { x: 345, y: 210, w: 110, h: 56, title: 'Topic', sub: 'cadet-events' },
  db: { x: 860, y: 200, w: 90, h: 76, title: 'Database', sub: 'in memory' },
};

// One lane per consumer: queue box, then worker box.
export const LANES = [
  { name: 'progress', label: 'Progress', y: 50, queue: { x: 500, w: 150, h: 64 }, worker: { x: 690, w: 120, h: 64 } },
  { name: 'analytics', label: 'Analytics', y: 206, queue: { x: 500, w: 150, h: 64 }, worker: { x: 690, w: 120, h: 64 } },
  { name: 'certificates', label: 'Certificates', y: 362, queue: { x: 500, w: 150, h: 64 }, worker: { x: 690, w: 120, h: 64 } },
];

function edge(x1, y1, x2, y2, extra = {}) {
  return { x1, y1, x2, y2, d: `M ${x1} ${y1} L ${x2} ${y2}`, ...extra };
}

// Edge key -> straight line (+ optional label, or hidden: true for dots-only edges)
export const EDGES = {
  'iframe-shell': edge(85, 106, 85, 210, { label: { x: 92, y: 162, text: 'postMessage' } }),
  'shell-api': edge(150, 238, 190, 238, { label: { x: 156, y: 228, text: 'POST' } }),
  'api-topic': edge(310, 238, 345, 238),
};

for (const lane of LANES) {
  const cy = lane.y + lane.queue.h / 2;
  EDGES[`topic-${lane.name}`] = edge(455, 238, lane.queue.x, cy);
  EDGES[`${lane.name}-worker`] = edge(lane.queue.x + lane.queue.w, cy, lane.worker.x, cy);
  EDGES[`worker-${lane.name}-db`] = edge(lane.worker.x + lane.worker.w, cy, NODES.db.x, 238);
  // Retries: the message travels back from the worker to the queue (drawn just above the main edge).
  EDGES[`${lane.name}-retry`] = edge(lane.worker.x, cy - 18, lane.queue.x + lane.queue.w, cy - 18, { hidden: true });
}
