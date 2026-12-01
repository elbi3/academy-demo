// A small in-process message queue with the semantics that matter in an
// architecture discussion (they mirror SQS / BullMQ / Cloudflare Queues):
//
//   - producers enqueue and return immediately (decoupling)
//   - consumers pull with limited concurrency (back-pressure shows up as depth)
//   - a handler that throws is retried with exponential backoff
//   - after maxAttempts the message goes to a dead-letter queue (DLQ)
//   - delivery is AT LEAST ONCE: a message may arrive twice, so consumers
//     must be idempotent (see the dedupe in workers.js)
import { randomUUID } from 'node:crypto';
import { count, log } from './bus.js';
import { settings } from './state.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Queue {
  constructor(name, { delayMs = 30, concurrency = 4, maxAttempts = 3, backoffMs = 400 } = {}) {
    this.name = name;
    this.defaultDelayMs = delayMs; // simulated processing time per message
    this.concurrency = concurrency;
    this.maxAttempts = maxAttempts;
    this.backoffMs = backoffMs;
    this.handler = null;
    this.epoch = 0;
    this.reset();
  }

  reset() {
    this.epoch++; // invalidates handlers that are still running
    this.pending = [];
    this.inflight = new Set();
    this.dlq = [];
    this.online = true;
    this.delayMs = this.defaultDelayMs;
    this.stats = { enqueued: 0, processed: 0, retried: 0, deadLettered: 0, redelivered: 0 };
  }

  enqueue(body) {
    this.pending.push({ id: randomUUID(), body, attempts: 0, availableAt: Date.now() });
    this.stats.enqueued++;
    count(`${this.name}:enqueue`);
  }

  start(handler) {
    this.handler = handler;
    setInterval(() => this.pump(), 20);
  }

  pump() {
    if (!this.online) return; // consumer is down: messages just wait
    const now = Date.now();
    while (this.inflight.size < this.concurrency) {
      const i = this.pending.findIndex((m) => m.availableAt <= now);
      if (i < 0) break;
      const [message] = this.pending.splice(i, 1);
      this.deliver(message);
    }
  }

  async deliver(message) {
    const epoch = this.epoch;
    message.attempts++;
    this.inflight.add(message);
    count(`${this.name}:deliver`);
    try {
      await sleep(this.delayMs);
      if (epoch !== this.epoch) return; // reset happened while we were "working": drop it
      await this.handler(message.body, { attempt: message.attempts });
      if (epoch !== this.epoch) return;
      this.inflight.delete(message);
      this.stats.processed++;
      count(`${this.name}:ack`);
      // At-least-once delivery: occasionally deliver the same message again.
      if (Math.random() < settings.duplicateRate) {
        this.stats.redelivered++;
        this.pending.push({ ...message, id: randomUUID(), attempts: 0, availableAt: Date.now() + 100 });
      }
    } catch (err) {
      if (epoch !== this.epoch) return;
      this.inflight.delete(message);
      if (message.attempts >= this.maxAttempts) {
        this.dlq.push({ ...message, error: err.message });
        this.stats.deadLettered++;
        count(`${this.name}:dlq`);
        log('error', `${this.name}: message ${message.id.slice(0, 6)} dead-lettered after ${message.attempts} attempts (${err.message})`);
      } else {
        message.availableAt = Date.now() + this.backoffMs * 2 ** (message.attempts - 1);
        this.pending.push(message);
        this.stats.retried++;
        count(`${this.name}:retry`);
        log('warn', `${this.name}: attempt ${message.attempts} failed (${err.message}), retrying`);
      }
    }
  }

  // Move everything in the DLQ back onto the queue ("redrive").
  redrive() {
    const n = this.dlq.length;
    for (const message of this.dlq) {
      this.pending.push({ ...message, attempts: 0, availableAt: Date.now() });
      count(`${this.name}:enqueue`);
    }
    this.dlq = [];
    return n;
  }

  snapshot() {
    return {
      depth: this.pending.length,
      inflight: this.inflight.size,
      dlq: this.dlq.length,
      dlqSample: this.dlq.slice(0, 3).map((m) => ({ id: m.id.slice(0, 6), error: m.error })),
      ...this.stats,
      online: this.online,
      delayMs: this.delayMs,
      concurrency: this.concurrency,
    };
  }
}
