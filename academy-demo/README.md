# Meridian Flight Academy: iframe + async queue demo

A teaching demo about two things that are easy to confuse:

1. **iframes and origins** (browser-side isolation)
2. **async message queues** (server-side decoupling)

The story: an academy that trains commercial interplanetary pilots. Cadets take
training modules inside an `<iframe>`; every click becomes an event that flows
through a queue-based backend; instructors watch it all in a Flight Ops view.

## Run it

Requires Node 18+ and no packages (`npm install` is not needed).

    npm start

Open http://localhost:3000. Flight Ops is at http://localhost:3000/#ops.
The Vue code is loaded from a CDN (unpkg), so you need internet access in the browser.

## Architecture

    lesson iframe (:3001)
        | postMessage                      <- the only channel across origins
        v
    cadet browser / Vue shell (:3000)
        | POST /api/events
        v
    Ingest API ---> 202 Accepted           <- returns without waiting for workers
        | publish
        v
    Topic "cadet-events"
        |-- progress queue ------> progress worker ------\
        |-- analytics queue -----> analytics worker -------+--> Database
        '-- certificates queue --> certificate worker ----/
              (filter: lesson.completed only)

### Two origins

`server.js` listens on two ports. `:3000` serves the app and the whole API.
`:3001` serves **only** the lesson page and lesson data. So the iframe cannot
reach the ingest API even if it wanted to, and the shell cannot read the
iframe's DOM. Use the **Iframe lab** in the Cadet Console to see this.

### The queue (`lib/queue.js`)

An in-process queue with the behavior that matters in a design discussion:

| Concept | Where to see it |
| --- | --- |
| Producer returns immediately (decoupling) | Ingest API answers 202 before any worker runs |
| Back-pressure | Certificates worker is slow on purpose; its queue depth grows in a burst |
| Retries with exponential backoff | "Inject poison message" |
| Dead-letter queue + redrive | Poison message lands in the Progress DLQ; deploy the hotfix, then redrive |
| Fan-out and filtering | One event, three queues; certificates only gets `lesson.completed` |
| Consumer isolation | The poison message only breaks the Progress worker |
| At-least-once delivery + idempotency | Duplicate redelivery slider; counts stay exact because workers dedupe by `eventId` |
| Consumer outage | "Take offline": messages wait, nothing is lost |

## Mapping to real systems

| Demo piece | AWS | Cloudflare | Node (self-hosted) |
| --- | --- | --- | --- |
| Topic | SNS | (producer sends to several queues) | Redis pub/sub, RabbitMQ exchange |
| Queue | SQS | Cloudflare Queues | BullMQ (Redis), RabbitMQ |
| Worker | Lambda / ECS | Queue consumer Worker | Node process |
| DLQ | SQS dead-letter queue | Queue dead-letter queue | BullMQ failed set |
| Database | DynamoDB / RDS | D1 / Durable Objects | Postgres |
| Content origin | S3 + CloudFront on its own domain | R2 / Pages on its own domain | separate host |

`lib/queue.js` exposes `enqueue(body)`, `start(handler)` and `redrive()`. To
swap in a real broker, replace that file and keep `workers.js` as is.

## Files

    server.js            two origins, API routes, SSE telemetry
    lib/queue.js         the message queue
    lib/workers.js       topic, workers, ingest logic, simulation controls
    lib/bus.js           counters + log feeding the telemetry stream
    lib/state.js         in-memory "database" and settings
    data/lessons.json    lesson content ("content database")
    public/lesson.html   the page inside the iframe
    public/js/*          Vue app (CDN, no build step)

## Limits

This is a single process with an in-memory queue: restart the server and
everything resets. That keeps it easy to run and explain; it is not durable,
which is exactly what a real broker adds.
