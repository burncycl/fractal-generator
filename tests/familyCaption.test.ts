import { describe, it, expect } from 'vitest';
import { describeFamily } from '../src/ui/familyCaption.js';
import { DEFAULT_PRESET } from '../src/app/preset.js';
import { randomizeFlamePreset, FLAME_STYLES, FLAME_STYLE_INFO } from '../src/flame/randomizeFlame.js';
import { generateFractalPreset, FRACTAL_STYLES, FRACTAL_STYLE_INFO } from '../src/randomizer/generateFractal.js';

// The caption at the bottom of the screen says which family the image on screen
// landed on. It is worked out from the design itself (its name carries the
// family), so it is right for a freshly generated image, a resumed session and
// an opened design file alike.

describe('describeFamily', () => {
  it('names the family of a generated flame, for every flame family', () => {
    for (const style of FLAME_STYLES) {
      const preset = randomizeFlamePreset(7, { style });
      const view = describeFamily(preset);
      // A style that cannot compose for this seed falls through to another one;
      // the caption must follow what was actually produced (the name), not the request.
      const produced = preset.name.replace(/ #\d+$/, '');
      expect(view, `no caption for ${preset.name}`).not.toBeNull();
      expect(view!.kind).toBe('Flame');
      expect(view!.label).toBe(produced);
      expect(view!.text).toBe(`Flame · ${produced}`);
      expect(Object.values(FLAME_STYLE_INFO).map(i => i.label)).toContain(view!.label);
      expect(view!.hint.length).toBeGreaterThan(8);
    }
  });

  it('names the family of a generated fractal, for every fractal family', () => {
    for (const style of FRACTAL_STYLES) {
      const preset = generateFractalPreset(11, { style });
      const view = describeFamily(preset);
      expect(view, `no caption for ${preset.name}`).not.toBeNull();
      expect(view!.kind).toBe('Fractal');
      expect(view!.label).toBe(FRACTAL_STYLE_INFO[style].label);
      expect(view!.text).toBe(`Fractal · ${FRACTAL_STYLE_INFO[style].label}`);
      expect(preset.name.startsWith(`${view!.label} #`)).toBe(true);
    }
  });

  it('has nothing to say about the default image', () => {
    expect(describeFamily(DEFAULT_PRESET)).toBeNull();
  });

  it('has nothing to say when the name carries no known family', () => {
    const flame = randomizeFlamePreset(7, { style: 'silk' });
    expect(describeFamily({ ...flame, name: 'Flame #123' })).toBeNull();          // fallback genome / older designs
    expect(describeFamily({ ...flame, name: 'My favourite' })).toBeNull();
    expect(describeFamily({ ...flame, name: 'Silk' })).toBeNull();                // no "#seed": not a generator name
    expect(describeFamily({ ...flame, name: 'Silken #5' })).toBeNull();
  });

  it('does not read a flame family into an escape-time design, or the reverse', () => {
    const flame = randomizeFlamePreset(7, { style: 'silk' });
    expect(describeFamily({ ...DEFAULT_PRESET, name: flame.name })).toBeNull();
    const fractal = generateFractalPreset(11, { style: 'julia' });
    expect(describeFamily({ ...flame, name: fractal.name })).toBeNull();
  });
});
