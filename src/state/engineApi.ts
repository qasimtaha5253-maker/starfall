import type { Engine } from '../engine/Engine';

let engineRef: Engine | null = null;

/** Registers the singleton engine so UI components can issue commands. */
export function setEngine(engine: Engine): void {
  engineRef = engine;
}

export function getEngine(): Engine {
  if (!engineRef) throw new Error('Engine not initialised');
  return engineRef;
}
