import type { Clock } from '../ports.js';

// Real Clock adapter using requestAnimationFrame + performance.now().
// Created in Phase 1 and reused unchanged by Phase 7 animation.
export class RafClock implements Clock {
  now(): number {
    return performance.now() / 1000;
  }

  onFrame(cb: (dtSeconds: number) => void): () => void {
    let rafId = 0;
    let lastTime = performance.now();

    const loop = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;
      cb(dt);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }
}
