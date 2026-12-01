// The live architecture map: boxes and arrows, with dots moving along the
// arrows whenever the server reports messages moving through that hop.
import { ref, onMounted, onUnmounted } from './vue.js';
import { store } from './store.js';
import { NODES, LANES, EDGES } from './geometry.js';

export const ArchMap = {
  setup() {
    const visibleEdges = Object.entries(EDGES).filter(([, e]) => !e.hidden);

    // Dots are positioned by a small requestAnimationFrame loop (plain linear
    // interpolation along each straight edge).
    const now = ref(performance.now());
    let raf = 0;
    const loop = () => { now.value = performance.now(); raf = requestAnimationFrame(loop); };
    onMounted(loop);
    onUnmounted(() => cancelAnimationFrame(raf));

    function dotPos(d) {
      const e = EDGES[d.edge];
      const t = Math.max(0, Math.min(1, (now.value - d.born) / (d.dur * 1000)));
      return { cx: e.x1 + (e.x2 - e.x1) * t, cy: e.y1 + (e.y2 - e.y1) * t, opacity: 1 - t ** 5 };
    }
    const fill = (name) => Math.min(1, (store.queues[name]?.depth ?? 0) / 150);

    return { store, NODES, LANES, visibleEdges, dotPos, fill };
  },
  template: `
    <svg viewBox="0 0 960 460" class="arch" role="img" aria-label="Live architecture map">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0 L10 5 L0 10 z" class="arrowhead" />
        </marker>
      </defs>

      <path v-for="[k, e] in visibleEdges" :key="k" :d="e.d" class="edge" marker-end="url(#arrow)" />
      <template v-for="[k, e] in visibleEdges" :key="'l' + k">
        <text v-if="e.label" :x="e.label.x" :y="e.label.y" class="edge-label">{{ e.label.text }}</text>
      </template>

      <g v-for="(n, k) in NODES" :key="k" class="node">
        <rect :x="n.x" :y="n.y" :width="n.w" :height="n.h" rx="9" />
        <text class="t1" :x="n.x + n.w / 2" :y="n.y + 24" text-anchor="middle">{{ n.title }}</text>
        <text class="t2" :x="n.x + n.w / 2" :y="n.y + 41" text-anchor="middle">{{ n.sub }}</text>
      </g>
      <text class="t3" :x="NODES.db.x + NODES.db.w / 2" :y="NODES.db.y + 60" text-anchor="middle">
        {{ store.db.cadets }} cadets · {{ store.db.certificates }} certs
      </text>

      <g v-for="lane in LANES" :key="lane.name">
        <g :class="['node', 'queue', { offline: store.queues[lane.name] && !store.queues[lane.name].online, backlog: (store.queues[lane.name]?.depth ?? 0) > 0 }]">
          <rect :x="lane.queue.x" :y="lane.y" :width="lane.queue.w" :height="lane.queue.h" rx="9" />
          <text class="t1" :x="lane.queue.x + 12" :y="lane.y + 22">{{ lane.label }} queue</text>
          <text class="t2" :x="lane.queue.x + 12" :y="lane.y + 38">
            depth {{ store.queues[lane.name]?.depth ?? 0 }} · in flight {{ store.queues[lane.name]?.inflight ?? 0 }}
          </text>
          <rect class="bar-bg" :x="lane.queue.x + 12" :y="lane.y + 46" :width="lane.queue.w - 24" height="8" rx="4" />
          <rect class="bar-fill" :x="lane.queue.x + 12" :y="lane.y + 46" :width="(lane.queue.w - 24) * fill(lane.name)" height="8" rx="4" />
          <g v-if="(store.queues[lane.name]?.dlq ?? 0) > 0">
            <rect class="dlq-badge" :x="lane.queue.x + lane.queue.w - 70" :y="lane.y - 12" width="66" height="20" rx="10" />
            <text class="dlq-text" :x="lane.queue.x + lane.queue.w - 37" :y="lane.y + 2" text-anchor="middle">DLQ {{ store.queues[lane.name].dlq }}</text>
          </g>
        </g>
        <g :class="['node', 'worker', { offline: store.queues[lane.name] && !store.queues[lane.name].online }]">
          <rect :x="lane.worker.x" :y="lane.y" :width="lane.worker.w" :height="lane.queue.h" rx="9" />
          <text class="t1" :x="lane.worker.x + lane.worker.w / 2" :y="lane.y + 26" text-anchor="middle">{{ lane.label }} worker</text>
          <text class="t2" :x="lane.worker.x + lane.worker.w / 2" :y="lane.y + 44" text-anchor="middle">
            {{ store.queues[lane.name]?.online === false ? 'OFFLINE' : (store.queues[lane.name]?.processed ?? 0) + ' done' }}
          </text>
        </g>
      </g>

      <circle v-for="d in store.dots" :key="d.id" r="4.5" :class="['dot', d.kind]"
              :cx="dotPos(d).cx" :cy="dotPos(d).cy" :opacity="dotPos(d).opacity" />
    </svg>
  `,
};
