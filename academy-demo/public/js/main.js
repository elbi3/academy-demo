import { createApp, ref } from './vue.js';
import { connect } from './store.js';
import { CadetView } from './CadetView.js';
import { OpsView } from './OpsView.js';

createApp({
  components: { CadetView, OpsView },
  setup() {
    const view = ref(location.hash === '#ops' ? 'ops' : 'cadet');
    function go(v) {
      view.value = v;
      history.replaceState(null, '', v === 'ops' ? '#ops' : '#cadet');
    }
    connect(); // open the telemetry stream once, for the whole app
    return { view, go };
  },
  template: `
    <header class="top">
      <div class="brand">
        <span class="logo">◐</span>
        <div><b>Meridian Flight Academy</b><div class="muted">Interplanetary pilot training</div></div>
      </div>
      <nav>
        <button :class="{ active: view === 'cadet' }" @click="go('cadet')">Cadet Console</button>
        <button :class="{ active: view === 'ops' }" @click="go('ops')">Flight Ops</button>
      </nav>
    </header>
    <main>
      <CadetView v-show="view === 'cadet'" @ops="go('ops')" />
      <OpsView v-if="view === 'ops'" />
    </main>
  `,
}).mount('#app');
