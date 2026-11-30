import { Renderer } from './Renderer.js';
import { ObserverUI } from '../ui/observer.js';
import '../ui/statistics.js';
import { registry } from './registry.js';
import { SimFeed } from './sim-feed.js';
import { ClickToInspectSystem, ClickToInspectTreeSystem } from './inspect.js';
import { createSimClient } from './sim-client.js';

const app = document.getElementById('app');
if (!app) {
  throw new Error('renderer: #app container not found in index.html');
}

const feed = new SimFeed();
// The existing feed behaviour is a registration into the index.html registry.
// The bootstrap registers every system in the registry, so future pieces
// (click-to-inspect, overlays, …) plug in without editing index.html.
registry.registerSystem(feed);

/** Wire the renderer, the worker-backed SimBindings and the Observer UI
 *  together. index.html calls this; it reads the index.html registry, so any
 *  system registered there (built-in or added by a later step) is picked up
 *  without editing this file. */
export async function bootstrap(): Promise<void> {
  if (!app) {
    throw new Error('renderer: #app container not found in index.html');
  }
  const renderer = new Renderer(app);

  // Register every system in the index.html registry. Built-in behaviour
  // (SimFeed) and future pieces all live here; none require editing index.html.
  for (const system of registry.systems) {
    renderer.registerSystem(system);
  }

  const sim = createSimClient(renderer, feed);

  const ui = new ObserverUI(sim.bindings);
  ui.mount(document.body);
  renderer.registerSystem(new ClickToInspectSystem(ui));
  renderer.registerSystem(new ClickToInspectTreeSystem(ui));

  await renderer.init();
  sim.start();
}
