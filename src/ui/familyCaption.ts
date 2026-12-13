import type { Store } from '../app/store.js';
import type { FractalPreset } from '../app/preset.js';
import { FLAME_STYLES, FLAME_STYLE_INFO } from '../flame/randomizeFlame.js';
import { FRACTAL_STYLES, FRACTAL_STYLE_INFO } from '../randomizer/generateFractal.js';

// Family caption: one small line at the bottom-left that says which family the
// image on screen landed on ("Flame · Nebula"). With every family enabled a
// Generate is random, so this is how the user learns what they got — and which
// family to focus on if they want more like it.
//
// The family is read from the design itself: generators name their output
// `${family label} #${seed}`. Nothing extra is stored, so the caption is equally
// right after a reload or after Open Design, and it is empty for anything a
// generator did not name (the default image, older designs).

export type FamilyView = {
  kind: 'Flame' | 'Fractal';
  /** The family's menu label, e.g. "Nebula". */
  label: string;
  /** One line describing the family. */
  hint: string;
  /** What the caption shows. */
  text: string;
};

type FamilyInfo = { label: string; hint: string };

function findFamily(name: string, families: readonly FamilyInfo[]): FamilyInfo | null {
  const label = /^(.+) #\d+$/.exec(name)?.[1];
  if (label === undefined) return null;
  return families.find(f => f.label === label) ?? null;
}

const FLAME_FAMILIES: readonly FamilyInfo[] = FLAME_STYLES.map(id => FLAME_STYLE_INFO[id]);
const FRACTAL_FAMILIES: readonly FamilyInfo[] = FRACTAL_STYLES.map(id => FRACTAL_STYLE_INFO[id]);

/** Pure: the caption for a design, or null when it names no known family. */
export function describeFamily(preset: Pick<FractalPreset, 'name' | 'renderer'>): FamilyView | null {
  const isFlame = preset.renderer === 'flame';
  const family = findFamily(preset.name, isFlame ? FLAME_FAMILIES : FRACTAL_FAMILIES);
  if (!family) return null;
  const kind = isFlame ? 'Flame' : 'Fractal';
  return { kind, label: family.label, hint: family.hint, text: `${kind} · ${family.label}` };
}

export function initFamilyCaption(store: Store, parent: HTMLElement = document.body): () => void {
  const root = document.createElement('div');
  root.id = 'image-family';
  // Announced politely when a new image lands on a family.
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  Object.assign(root.style, {
    position: 'fixed', left: '8px', bottom: '8px', zIndex: '100',
    maxWidth: '164px', boxSizing: 'border-box', padding: '3px 8px', borderRadius: '4px',
    background: 'rgba(0,0,0,0.55)', color: 'rgba(255,255,255,0.82)',
    font: '12px/1.3 system-ui, sans-serif', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
    display: 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  parent.appendChild(root);

  let shown: string | null = null;

  const paint = (preset: FractalPreset): void => {
    // Subscribers fire on every store change (each drag mousemove): only the
    // design's name and renderer matter here, so everything else is a no-op.
    const key = `${preset.renderer ?? ''}\n${preset.name}`;
    if (key === shown) return;
    shown = key;
    const view = describeFamily(preset);
    if (!view) {
      root.style.display = 'none';
      root.textContent = '';
      root.removeAttribute('title');
      return;
    }
    root.textContent = view.text;
    root.title = `${preset.name} — ${view.hint}`;
    root.style.display = 'block';
  };

  paint(store.get().preset);
  const unsubscribe = store.subscribe(({ preset }) => paint(preset));

  return () => {
    unsubscribe();
    root.remove();
  };
}
