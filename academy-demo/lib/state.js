// Shared mutable state: tunable simulation settings and the "database".
// The database is just in-memory Maps. In a real system this would be
// Postgres / D1 / DynamoDB; the workers would be the only writers.

export const settings = {
  duplicateRate: 0.05, // chance the queue redelivers a message after acking it
  hotfix: false, // "deployed" fix for the poison-message bug
};

export const db = {
  cadets: new Map(), // cadetId -> { id, completed:Set, events, lastType }
  certificates: [], // { id, cadetId, lessonId, issuedAt }
  eventsByType: {}, // type -> count (analytics)
  completions: 0,
};

export function resetDb() {
  db.cadets = new Map();
  db.certificates = [];
  db.eventsByType = {};
  db.completions = 0;
  settings.duplicateRate = 0.05;
  settings.hotfix = false;
}
