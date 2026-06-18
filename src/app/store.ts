import type { FractalPreset } from './preset.js';
import type { RuntimeState } from './runtime.js';

export type StoreState = { preset: FractalPreset; runtime: RuntimeState };
type Listener = (state: StoreState, prev: StoreState) => void;

// Typed pub/sub over { preset, runtime } — decision #4.
// Shallow equality: no notification if every supplied key is the same reference.
export class Store {
  private _state: StoreState;
  private _listeners = new Set<Listener>();

  constructor(initial: StoreState) {
    this._state = initial;
  }

  get(): StoreState {
    return this._state;
  }

  set(update: Partial<StoreState>): void {
    const curr = this._state;
    const presetChanged  = update.preset  !== undefined && update.preset  !== curr.preset;
    const runtimeChanged = update.runtime !== undefined && update.runtime !== curr.runtime;
    if (!presetChanged && !runtimeChanged) return;
    const prev = curr;
    this._state = {
      preset:  presetChanged  ? update.preset!  : curr.preset,
      runtime: runtimeChanged ? update.runtime! : curr.runtime,
    };
    this._notify(prev);
  }

  subscribe(listener: Listener): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  private _notify(prev: StoreState): void {
    for (const l of this._listeners) l(this._state, prev);
  }
}
