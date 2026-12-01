// Cadet Console: the lesson in an iframe, the event hops it triggers, and the
// "iframe lab" for same-origin vs cross-origin experiments.
import { ref, computed, onMounted, onUnmounted } from './vue.js';
import { post } from './api.js';
import { dbGet, dbPut } from './idb.js';

const CADET_ID = 'cadet-you';

export const CadetView = {
  emits: ['ops'],
  setup() {
    const frame = ref(null);
    const lessonId = ref(1);
    const frameOrigin = ref('http://localhost:3001'); // cross-origin by default (the realistic case)
    const frameSrc = computed(() => `${frameOrigin.value}/lesson.html?id=${lessonId.value}`);
    const here = location.origin;

    // ---- iframe -> shell -> API: the event path ----
    const feed = ref([]);
    const addFeed = (text, cls = '') => {
      feed.value.unshift({ t: new Date().toLocaleTimeString(), text, cls });
      if (feed.value.length > 14) feed.value.length = 14;
    };

    async function relay(event) {
      addFeed(`iframe → shell: ${event.type} (via postMessage)`);
      try {
        const res = await post('/api/events', { cadetId: CADET_ID, ...event });
        if (res.ok) addFeed(`shell → API: ${res.status} Accepted, event ${res.data.eventId.slice(0, 8)} is queued`, 'ok');
        else addFeed(`shell → API: ${res.status} ${res.data?.error ?? 'error'}`, 'err');
      } catch (e) {
        addFeed('shell → API: network error', 'err');
      }
    }

    // ---- Lab: request/response over postMessage ----
    const waiting = new Map();
    function onMessage(e) {
      if (e.origin !== frameOrigin.value) return; // only trust the page we embedded
      const d = e.data ?? {};
      if (d.type === 'academy.event' && d.event) return relay(d.event);
      if (d.requestId && waiting.has(d.requestId)) waiting.get(d.requestId)(d);
    }
    onMounted(() => window.addEventListener('message', onMessage));
    onUnmounted(() => window.removeEventListener('message', onMessage));

    function ask(type) {
      return new Promise((resolve, reject) => {
        const requestId = crypto.randomUUID();
        const timer = setTimeout(() => { waiting.delete(requestId); reject(new Error('no reply (the iframe did not answer)')); }, 1500);
        waiting.set(requestId, (d) => { clearTimeout(timer); waiting.delete(requestId); resolve(d); });
        frame.value.contentWindow.postMessage({ type, requestId }, frameOrigin.value);
      });
    }

    const labLog = ref([]);
    const extracted = ref('');
    const lab = (text, cls = 'info') => labLog.value.push({ text, cls });

    function tryDirectRead() {
      try {
        const text = frame.value.contentWindow.document.body.innerText;
        extracted.value = text;
        lab(`Direct read WORKED (same origin). Got ${text.length} characters.`, 'ok');
      } catch (e) {
        lab(`Direct read BLOCKED: ${e.name}: ${e.message}`, 'err');
      }
    }
    async function askText() {
      try {
        const r = await ask('getText');
        extracted.value = r.text;
        lab(`postMessage reply from ${r.from}: ${r.text.length} characters.`, 'ok');
      } catch (e) { lab(`postMessage failed: ${e.message}`, 'err'); }
    }
    async function writeParentDb() {
      await dbPut('writtenBy', 'shell @ ' + location.origin);
      await dbPut('parentNote', 'hello from the shell');
      lab(`Wrote to MY IndexedDB (${location.origin}).`);
    }
    async function readParentDb() {
      lab('MY DB: ' + JSON.stringify({
        writtenBy: (await dbGet('writtenBy')) ?? null,
        parentNote: (await dbGet('parentNote')) ?? null,
        lessonVisits: (await dbGet('lessonVisits')) ?? 0,
      }));
    }
    async function askDb() {
      try {
        const r = await ask('readDb');
        lab(`IFRAME's DB (${r.from}): ` + JSON.stringify({ writtenBy: r.writtenBy, parentNote: r.note, lessonVisits: r.lessonVisits }), 'ok');
      } catch (e) { lab(`postMessage failed: ${e.message}`, 'err'); }
    }

    return { frame, lessonId, frameOrigin, frameSrc, here, feed, labLog, extracted,
             tryDirectRead, askText, writeParentDb, readParentDb, askDb };
  },
  template: `
    <div class="view">
      <section class="card intro">
        <h2>Cadet Console</h2>
        <p>
          Welcome to <b>Meridian Interplanetary Flight Academy</b>, where commercial pilots train for the Mars–Ceres run.
          The training module below is an <code>&lt;iframe&gt;</code> served by a separate <i>content origin</i>.
          Take it, and watch each click travel through the whole system.
        </p>
      </section>

      <div class="cols">
        <section class="card">
          <div class="row">
            <label>Module
              <select v-model.number="lessonId">
                <option :value="1">1: Docking</option>
                <option :value="2">2: Delta-v</option>
                <option :value="3">3: Pressure loss</option>
              </select>
            </label>
            <label><input type="radio" value="http://localhost:3001" v-model="frameOrigin" /> Cross-origin (:3001)</label>
            <label><input type="radio" value="http://localhost:3000" v-model="frameOrigin" /> Same-origin (:3000)</label>
          </div>
          <iframe ref="frame" :src="frameSrc" title="Training module"></iframe>
          <div class="hint">This page is <code>{{ here }}</code> · iframe src: <code>{{ frameSrc }}</code></div>
        </section>

        <section class="card">
          <h2>What just happened</h2>
          <ol class="steps">
            <li>A click in the lesson calls <code>postMessage</code>. The iframe cannot call the API itself.</li>
            <li>The shell checks <code>event.origin</code>, then sends <code>POST /api/events</code>.</li>
            <li>The API validates it, publishes it to a topic, and answers <b>202 Accepted</b> without waiting for any worker.</li>
            <li>Queues fan the event out to the progress, analytics and certificate workers.</li>
          </ol>
          <div class="feed">
            <div v-if="!feed.length" class="muted">Interact with the module (answer the quiz, complete it) to see events here.</div>
            <div v-for="(f, i) in feed" :key="i" :class="f.cls"><span class="muted">{{ f.t }}</span> {{ f.text }}</div>
          </div>
          <button class="primary" @click="$emit('ops')">Watch it in Flight Ops →</button>
        </section>
      </div>

      <section class="card">
        <details>
          <summary><b>Iframe lab:</b> what can the shell see, and what is stored where?</summary>
          <p class="muted">Switch between same-origin and cross-origin above, then try each experiment.</p>
          <div class="row">
            <button @click="tryDirectRead">1. Read iframe DOM directly</button>
            <button @click="askText">2. Ask iframe for its text (postMessage)</button>
          </div>
          <div class="row">
            <button @click="writeParentDb">3a. Write in MY IndexedDB</button>
            <button @click="readParentDb">3b. Read MY IndexedDB</button>
            <button @click="askDb">3c. Ask iframe to read ITS IndexedDB</button>
          </div>
          <div class="console"><div v-for="(l, i) in labLog" :key="i" :class="l.cls">{{ l.text }}</div></div>
          <textarea v-if="extracted" readonly :value="extracted"></textarea>
        </details>
      </section>
    </div>
  `,
};
