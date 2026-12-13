// Family picker — a compact "which families may the generator draw from" control.
//
// A button that opens a checklist of families (styles) above it. The selection is
// a generator setting, not image state: it is never written into a FractalPreset.
// Pure DOM, no store access — the caller reads `selected()` when it generates, so
// the same selection can later drive an automated generator.

export type Family<Id extends string = string> = {
  id: Id;
  /** Short menu name. */
  label: string;
  /** One line describing what the family looks like. */
  hint: string;
};

export type FamilyPicker<Id extends string = string> = {
  /** The button + its popover; append it wherever the control should sit. */
  element: HTMLElement;
  /**
   * Ids the generator may draw from, in `families` order. May be empty: the
   * user can switch every family off, and the caller then has nothing to
   * generate from (it disables its Generate button until one is chosen).
   */
  selected(): Id[];
  /** True when every family is enabled (the generator's own default draw). */
  isAll(): boolean;
  dispose(): void;
};

export type FamilyPickerOptions<Id extends string> = {
  /** What is being generated, e.g. "Flame" — used in labels and aria text. */
  noun: string;
  families: readonly Family<Id>[];
  /** Families enabled at start (e.g. restored settings). Default: all of them. */
  initial?: readonly Id[];
  onChange?: (selected: Id[]) => void;
};

const POPOVER_STYLE: Partial<CSSStyleDeclaration> = {
  position: 'absolute', bottom: 'calc(100% + 6px)', right: '0', zIndex: '110',
  width: '330px', maxWidth: 'calc(100vw - 24px)',
  // Tall enough to show every family without scrolling on an ordinary window;
  // on a short one the list scrolls and the footer stays in view.
  maxHeight: 'calc(100vh - 110px)', overflowY: 'auto',
  padding: '8px 10px 0', boxSizing: 'border-box',
  background: 'rgba(16,18,24,0.96)', color: '#fff',
  border: '1px solid rgba(255,255,255,0.25)', borderRadius: '6px',
  boxShadow: '0 6px 24px rgba(0,0,0,0.55)',
  fontFamily: 'system-ui, sans-serif', fontSize: '13px',
  display: 'none',
};

const BUTTON_STYLE: Partial<CSSStyleDeclaration> = {
  padding: '5px 9px', fontSize: '13px', fontFamily: 'system-ui, sans-serif',
  background: 'rgba(0,0,0,0.65)', color: '#fff',
  border: '1px solid rgba(255,255,255,0.25)', borderRadius: '4px',
  cursor: 'pointer', whiteSpace: 'nowrap',
};

/** Button text for a selection: "All families", "No families", one family's name, or a count. */
export function summariseFamilies<Id extends string>(
  families: readonly Family<Id>[],
  selected: readonly Id[],
): string {
  if (selected.length === 0) return 'No families';
  if (selected.length >= families.length) return 'All families';
  if (selected.length === 1) return families.find(f => f.id === selected[0])?.label ?? '1 family';
  return `${selected.length} families`;
}

export function createFamilyPicker<Id extends string>(
  opts: FamilyPickerOptions<Id>,
): FamilyPicker<Id> {
  const { noun, families, initial, onChange } = opts;
  const known = families.map(f => f.id);
  const start = initial ? known.filter(id => initial.includes(id)) : known;
  // An empty or unusable *starting* selection means "all": the app never opens
  // on a generator with nothing to draw from. (The user may empty it afterwards.)
  const enabled = new Set<Id>(start.length > 0 ? start : known);

  const selected = (): Id[] => families.filter(f => enabled.has(f.id)).map(f => f.id);
  const isAll = (): boolean => enabled.size === families.length;

  const root = document.createElement('span');
  root.className = 'fg-family-picker';
  Object.assign(root.style, { position: 'relative', display: 'inline-flex' } satisfies Partial<CSSStyleDeclaration>);

  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  Object.assign(button.style, BUTTON_STYLE);

  const popover = document.createElement('div');
  popover.setAttribute('role', 'group');
  popover.setAttribute('aria-label', `${noun} families`);
  Object.assign(popover.style, POPOVER_STYLE);

  const heading = document.createElement('div');
  heading.textContent = `${noun} families to draw from`;
  Object.assign(heading.style, {
    fontWeight: '600', marginBottom: '6px', color: 'rgba(255,255,255,0.9)',
  } satisfies Partial<CSSStyleDeclaration>);

  const list = document.createElement('div');
  Object.assign(list.style, { display: 'flex', flexDirection: 'column', gap: '2px' } satisfies Partial<CSSStyleDeclaration>);

  const boxes = new Map<Id, HTMLInputElement>();

  // Footer line; its wording follows the selection (see paint()).
  const note = document.createElement('span');
  Object.assign(note.style, { fontSize: '11px' } satisfies Partial<CSSStyleDeclaration>);

  const paint = (): void => {
    for (const [id, box] of boxes) box.checked = enabled.has(id);
    const text = summariseFamilies(families, selected());
    button.textContent = `${text} ▾`;
    const none = enabled.size === 0;
    button.title = none
      ? `${noun} families: none selected. Choose at least one to generate.`
      : isAll()
        ? `${noun} families: all. Click to choose which families the generator may use.`
        : `${noun} families: ${selected().map(id => families.find(f => f.id === id)?.label ?? id).join(', ')}`;
    button.setAttribute('aria-label', `${noun} families: ${text}`);
    button.style.borderColor = none
      ? 'rgba(255,190,90,0.95)'
      : isAll() ? 'rgba(255,255,255,0.25)' : 'rgba(127,212,255,0.8)';
    note.textContent = none ? 'Choose at least one family to generate.' : 'Each new image picks one at random.';
    note.style.color = none ? 'rgba(255,200,120,0.95)' : 'rgba(255,255,255,0.62)';
  };

  const commit = (): void => {
    paint();
    onChange?.(selected());
  };

  for (const family of families) {
    const row = document.createElement('label');
    row.title = family.hint;
    Object.assign(row.style, {
      display: 'grid', gridTemplateColumns: '18px 1fr', columnGap: '6px', alignItems: 'start',
      padding: '2px 2px', cursor: 'pointer', borderRadius: '3px',
    } satisfies Partial<CSSStyleDeclaration>);

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset['family'] = family.id;
    box.style.margin = '2px 0 0';
    box.addEventListener('change', () => {
      if (box.checked) enabled.add(family.id);
      else enabled.delete(family.id);
      // Every family may be switched off; the caller greys out its Generate
      // button until one is chosen again.
      commit();
    });
    boxes.set(family.id, box);

    const text = document.createElement('span');
    const name = document.createElement('span');
    name.textContent = family.label;
    const hint = document.createElement('span');
    hint.textContent = family.hint;
    Object.assign(hint.style, {
      display: 'block', fontSize: '11px', lineHeight: '1.25', color: 'rgba(255,255,255,0.62)',
    } satisfies Partial<CSSStyleDeclaration>);
    text.append(name, hint);

    row.append(box, text);
    list.appendChild(row);
  }

  const footer = document.createElement('div');
  Object.assign(footer.style, {
    display: 'flex', gap: '6px', marginTop: '6px', justifyContent: 'space-between', alignItems: 'center',
    position: 'sticky', bottom: '0', padding: '6px 0 8px',
    background: 'rgba(16,18,24,0.98)', borderTop: '1px solid rgba(255,255,255,0.12)',
  } satisfies Partial<CSSStyleDeclaration>);

  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.textContent = 'All';
  allBtn.title = 'Enable every family';
  Object.assign(allBtn.style, { ...BUTTON_STYLE, padding: '3px 9px', fontSize: '12px' });
  allBtn.addEventListener('click', () => {
    for (const f of families) enabled.add(f.id);
    commit();
  });

  const noneBtn = document.createElement('button');
  noneBtn.type = 'button';
  noneBtn.textContent = 'None';
  noneBtn.title = 'Clear the list, then tick just the families you want';
  Object.assign(noneBtn.style, { ...BUTTON_STYLE, padding: '3px 9px', fontSize: '12px' });
  noneBtn.addEventListener('click', () => {
    enabled.clear();
    commit();
  });

  const quick = document.createElement('span');
  Object.assign(quick.style, { display: 'inline-flex', gap: '4px', flex: 'none' } satisfies Partial<CSSStyleDeclaration>);
  quick.append(noneBtn, allBtn);

  footer.append(note, quick);
  popover.append(heading, list, footer);

  // ---- open / close -------------------------------------------------------
  const isOpen = (): boolean => popover.style.display !== 'none';
  const close = (): void => {
    if (!isOpen()) return;
    popover.style.display = 'none';
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
  };
  const open = (): void => {
    popover.style.display = 'block';
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey, true);
  };
  function onOutside(e: Event): void {
    if (e.target instanceof Node && root.contains(e.target)) return;
    close();
  }
  function onKey(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return;
    close();
    button.focus();
  }
  button.addEventListener('click', () => (isOpen() ? close() : open()));

  root.append(button, popover);
  paint();

  return {
    element: root,
    selected,
    isAll,
    dispose: () => {
      close();
      root.remove();
    },
  };
}
