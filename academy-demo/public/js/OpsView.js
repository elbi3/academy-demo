// Flight Ops: the instructor/admin view of the whole system.
import { ref } from './vue.js';
import { post } from './api.js';
import { store } from './store.js';
import { LANES } from './geometry.js';
import { ArchMap } from './ArchMap.js';

const DELAYS = [15, 30, 100, 250, 500, 1500];

export const OpsView = {
  components: { ArchMap },
  setup() {
    const cadets = ref(300);

    const spark = (history) => {
      if (!history.length) return '';
      const max = Math.max(10, ...history);
      const step = 120 / Math.max(1, history.length - 1);
      return history.map((v, i) => `${(i * step).toFixed(1)},${(28 - (v / max) * 26).toFixed(1)}`).join(' ');
    };
    const time = (t) => new Date(t).toLocaleTimeString();

    const launch = () => post('/api/sim/burst', { cadets: cadets.value });
    const toggleWorker = (name) => post('/api/sim/worker', { name, online: !store.queues[name].online });
    const setDelay = (name, value) => post('/api/sim/worker', { name, delayMs: Number(value) });
    const poison = () => post('/api/sim/poison');
    const hotfix = () => post('/api/sim/hotfix', { on: !store.settings.hotfix });
    const redrive = () => post('/api/sim/redrive');
    const reset = () => post('/api/sim/reset');
    const setDuplicates = (rate) => post('/api/sim/duplicates', { rate: Number(rate) });

    const totalEvents = () => Object.values(store.db.eventsByType).reduce((a, b) => a + b, 0);

    return { store, LANES, DELAYS, cadets, spark, time, launch, toggleWorker, setDelay, poison, hotfix, redrive, reset, setDuplicates, totalEvents };
  },
  template: `
    <div class="view">
      <div class="bar">
        <span class="pill" :class="store.connected ? 'ok' : 'bad'">{{ store.connected ? 'Live telemetry' : 'Disconnected' }}</span>
        <span class="metric"><b>{{ store.throughput }}</b> msg/s processed</span>
        <span class="metric"><b>{{ store.db.cadets }}</b> cadets</span>
        <span class="metric"><b>{{ store.db.completions }}</b> modules completed</span>
        <span class="metric"><b>{{ store.db.certificates }}</b> certificates</span>
        <span class="metric"><b>{{ totalEvents() }}</b> events analysed</span>
      </div>

      <section class="card map"><ArchMap /></section>

      <div class="cols">
        <section class="card">
          <h2>Queues and workers</h2>
          <table>
            <thead><tr><th>Queue</th><th>Depth (last 20 s)</th><th>Depth</th><th>Done</th><th>Retried</th><th>DLQ</th><th>Worker speed</th><th></th></tr></thead>
            <tbody>
              <tr v-for="lane in LANES" :key="lane.name" :class="{ off: store.queues[lane.name] && !store.queues[lane.name].online }">
                <td>{{ lane.label }}</td>
                <td><svg class="spark" viewBox="0 0 120 28"><polyline :points="spark(store.history[lane.name])" /></svg></td>
                <td>{{ store.queues[lane.name]?.depth ?? 0 }}</td>
                <td>{{ store.queues[lane.name]?.processed ?? 0 }}</td>
                <td>{{ store.queues[lane.name]?.retried ?? 0 }}</td>
                <td :class="{ bad: (store.queues[lane.name]?.dlq ?? 0) > 0 }">{{ store.queues[lane.name]?.dlq ?? 0 }}</td>
                <td>
                  <select :value="store.queues[lane.name]?.delayMs" @change="setDelay(lane.name, $event.target.value)">
                    <option v-for="d in DELAYS" :key="d" :value="d">{{ d }} ms / msg</option>
                  </select>
                </td>
                <td><button @click="toggleWorker(lane.name)">{{ store.queues[lane.name]?.online === false ? 'Bring online' : 'Take offline' }}</button></td>
              </tr>
            </tbody>
          </table>
          <template v-for="lane in LANES" :key="'d' + lane.name">
            <div v-for="m in (store.queues[lane.name]?.dlqSample ?? [])" :key="m.id" class="dlq-row">
              Dead letter in <b>{{ lane.name }}</b>: message {{ m.id }}, <code>{{ m.error }}</code>
            </div>
          </template>
        </section>

        <section class="card">
          <h2>Scenarios</h2>
          <div class="row">
            <input type="number" min="1" max="2000" v-model.number="cadets" />
            <button class="primary" @click="launch">Launch cadets</button>
            <span class="muted">each runs a module: 4 events</span>
          </div>
          <div class="row">
            <button @click="poison">Inject poison message</button>
            <button @click="hotfix">{{ store.settings.hotfix ? 'Roll back hotfix' : 'Deploy hotfix' }}</button>
            <button @click="redrive">Redrive dead letters</button>
          </div>
          <div class="row">
            <label>Duplicate redelivery
              <select :value="store.settings.duplicateRate" @change="setDuplicates($event.target.value)">
                <option :value="0">0%</option>
                <option :value="0.05">5%</option>
                <option :value="0.25">25%</option>
                <option :value="0.5">50%</option>
              </select>
            </label>
            <button @click="reset">Reset</button>
          </div>
          <h3>Try this</h3>
          <ol class="steps">
            <li>Launch 300 cadets: the slow Certificates queue backs up while the others keep up.</li>
            <li>Take a worker offline, launch more, then bring it back: nothing is lost.</li>
            <li>Inject a poison message: it retries with backoff, then lands in the Progress DLQ. The other queues handled the same event fine.</li>
            <li>Deploy the hotfix, then redrive: the message is processed and the DLQ empties.</li>
            <li>Set duplicates to 50% and launch: counts stay exact because every consumer is idempotent.</li>
          </ol>
        </section>
      </div>

      <section class="card">
        <h2>Event log</h2>
        <div class="console">
          <div v-if="!store.log.length" class="muted">Quiet so far. Launch some cadets.</div>
          <div v-for="(l, i) in store.log" :key="i" :class="l.level"><span class="muted">{{ time(l.t) }}</span> {{ l.text }}</div>
        </div>
      </section>
    </div>
  `,
};
