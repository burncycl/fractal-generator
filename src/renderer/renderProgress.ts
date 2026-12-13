import type { RenderProgress } from './Renderer.js';

// Pure mapping from the pipeline's private accumulation counters to the coarse
// RenderProgress the Renderer port exposes. No GL, no state — unit-tested in Node.

/** Nothing left to render. Shared, frozen: callers must not mutate it. */
export const RENDER_DONE: RenderProgress = Object.freeze({ phase: 'done', fraction: 1 });

/**
 * Progress of a progressive flame accumulation.
 *
 * @param accumulated   samples accumulated so far
 * @param baseTarget    samples at which the image counts as converged
 * @param refineTarget  samples at which idle refinement stops (≥ baseTarget)
 *
 * While dragging, accumulation is capped far below `baseTarget`, so the result
 * simply stays in `converging` at a low fraction until the drag ends.
 */
export function flameProgress(
  accumulated: number,
  baseTarget: number,
  refineTarget: number,
): RenderProgress {
  if (!(baseTarget > 0)) return RENDER_DONE;
  const count = Math.max(0, accumulated);
  if (count < baseTarget) {
    return { phase: 'converging', fraction: count / baseTarget };
  }
  if (count < refineTarget) {
    return {
      phase: 'refining',
      fraction: (count - baseTarget) / (refineTarget - baseTarget),
    };
  }
  return RENDER_DONE;
}
