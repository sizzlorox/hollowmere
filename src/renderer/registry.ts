import type { RendererSystem } from './Renderer.js';

/**
 * The index.html registry.
 *
 * Presentation systems register themselves here (modules add themselves at
 * module scope). The bootstrap in src/renderer/index.ts consumes the registry
 * and registers every system into the Renderer, so adding a new piece
 * (click-to-inspect, overlays, chronicle panel, …) never requires editing
 * index.html.
 *
 * index.html imports this module and exposes it as `window.Hollowmere`, so
 * inline or non-module pieces can also register without touching index.html.
 */
export interface RendererRegistry {
  readonly systems: RendererSystem[];
  /** Register a system. Called by modules at module scope. */
  registerSystem(system: RendererSystem): void;
}

export const registry: RendererRegistry = {
  systems: [],
  registerSystem(system: RendererSystem): void {
    this.systems.push(system);
  },
};
