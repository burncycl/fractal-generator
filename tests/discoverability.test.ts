import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { FLAME_STYLES, FLAME_STYLE_INFO } from '../src/flame/randomizeFlame.js';
import { FRACTAL_STYLES, FRACTAL_STYLE_INFO } from '../src/randomizer/generateFractal.js';

// What a crawler, a link preview or a screen reader can learn about the app
// without running it. The app itself is one <canvas>, so everything here has to
// be in the static HTML and the files served beside it.

const ROOT = path.join(import.meta.dirname, '..');
const SITE = 'https://fractal.burncycl.net/';
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const pub = (name: string): string => path.join(ROOT, 'public', name);

/** content="" of the first <meta> whose name/property equals `key`. */
function meta(key: string): string | null {
  const re = new RegExp(`<meta\\s+(?:name|property)="${key}"\\s+content="([^"]*)"`, 'i');
  return re.exec(html)?.[1] ?? null;
}

/** Visible text of the static page: tags, scripts and styles removed. */
function pageText(): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

describe('discoverability — head tags', () => {
  it('has a descriptive title that fits a search result', () => {
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '';
    expect(title).toContain('Fractal Background Generator');
    expect(title.length).toBeGreaterThanOrEqual(30);
    expect(title.length).toBeLessThanOrEqual(65);
  });

  it('has a meta description of search-snippet length that says what the app does', () => {
    const d = meta('description') ?? '';
    expect(d.length).toBeGreaterThanOrEqual(110);
    expect(d.length).toBeLessThanOrEqual(170);
    for (const word of ['fractal', 'flame', 'Mandelbrot', '4K', 'browser']) {
      expect(d.toLowerCase()).toContain(word.toLowerCase());
    }
  });

  it('declares the canonical address and allows indexing', () => {
    expect(html).toContain(`<link rel="canonical" href="${SITE}"`);
    expect(meta('robots')).toMatch(/index/);
    expect(meta('robots')).not.toMatch(/noindex/);
  });

  it('has Open Graph and Twitter card tags with an absolute preview image', () => {
    expect(meta('og:type')).toBe('website');
    expect(meta('og:url')).toBe(SITE);
    expect(meta('og:title')).toBeTruthy();
    expect(meta('og:description')).toBeTruthy();
    expect(meta('og:site_name')).toBeTruthy();
    expect(meta('og:image')).toBe(`${SITE}og-image.jpg`);
    expect(meta('og:image:width')).toBe('1200');
    expect(meta('og:image:height')).toBe('630');
    expect(meta('og:image:alt')).toBeTruthy();
    expect(meta('twitter:card')).toBe('summary_large_image');
    expect(meta('twitter:image')).toBe(`${SITE}og-image.jpg`);
  });

  it('keeps the page language and viewport declarations', () => {
    expect(html).toMatch(/<html lang="en"/);
    expect(meta('viewport')).toContain('width=device-width');
  });
});

describe('discoverability — structured data', () => {
  const block = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1];

  it('has one JSON-LD block that parses', () => {
    expect(block).toBeTruthy();
    expect(() => JSON.parse(block!)).not.toThrow();
  });

  it('describes a free web application at the canonical address', () => {
    const data = JSON.parse(block!) as Record<string, unknown>;
    expect(data['@context']).toBe('https://schema.org');
    expect(data['@type']).toBe('WebApplication');
    expect(data['url']).toBe(SITE);
    expect(data['name']).toBe('Fractal Background Generator');
    expect(String(data['description']).length).toBeGreaterThan(80);
    expect(data['applicationCategory']).toBeTruthy();
    expect(data['operatingSystem']).toBeTruthy();
    expect(data['browserRequirements']).toMatch(/WebGL2/);
    expect(data['isAccessibleForFree']).toBe(true);
    expect((data['offers'] as Record<string, unknown>)['price']).toBe('0');
    expect(data['image']).toBe(`${SITE}og-image.jpg`);
    expect(Array.isArray(data['featureList'])).toBe(true);
    expect((data['featureList'] as string[]).length).toBeGreaterThanOrEqual(5);
  });
});

describe('discoverability — text on the page itself', () => {
  const text = pageText();

  it('has exactly one <h1>, naming the app', () => {
    const h1 = html.match(/<h1[\s>][\s\S]*?<\/h1>/gi) ?? [];
    expect(h1).toHaveLength(1);
    expect(h1[0]).toContain('Fractal Background Generator');
  });

  it('explains what the app makes and how, in plain words', () => {
    for (const phrase of [
      'fractal flame', 'Mandelbrot', 'Julia', 'wallpaper', 'PNG', 'JPEG', '3840', 'WebGL2',
      'Generate Flame', 'Generate Fractal', 'Download Image', 'Save Design',
    ]) {
      expect(text, `missing "${phrase}"`).toContain(phrase);
    }
  });

  it('names every flame family the generator offers', () => {
    for (const id of FLAME_STYLES) {
      expect(text, `flame family "${FLAME_STYLE_INFO[id].label}" is not described on the page`)
        .toContain(FLAME_STYLE_INFO[id].label);
    }
  });

  it('names every fractal family the generator offers', () => {
    for (const id of FRACTAL_STYLES) {
      expect(text, `fractal family "${FRACTAL_STYLE_INFO[id].label}" is not described on the page`)
        .toContain(FRACTAL_STYLE_INFO[id].label);
    }
  });

  it('the description is in the static HTML, in a dialog opened by a real button', () => {
    expect(html).toMatch(/<button id="about-button"[^>]*aria-haspopup="dialog"[^>]*>About<\/button>/);
    const dialog = /<dialog id="about-dialog"[^>]*>([\s\S]*?)<\/dialog>/.exec(html)?.[1] ?? '';
    // The heading and the whole description are inside it — not injected by script.
    expect(dialog).toContain('<h1 id="about-title">Fractal Background Generator</h1>');
    for (const phrase of ['How to use it', 'Flame families', 'Mandelbrot and Julia fractals', 'Privacy and requirements']) {
      expect(dialog, `missing section "${phrase}"`).toContain(phrase);
    }
    expect(dialog).toMatch(/data-close-about/);
  });

  it('the picture in the dialog has alt text and does not load until it is needed', () => {
    const img = /<img id="about-hero"[^>]*>/.exec(html)?.[0] ?? '';
    expect(img).toMatch(/alt="[^"]{20,}"/);
    expect(img).toContain('loading="lazy"');
    expect(img).toContain('src="/og-image.jpg"');
  });

  it('tells visitors without JavaScript what they are missing', () => {
    expect(html).toMatch(/<noscript>[\s\S]*JavaScript[\s\S]*<\/noscript>/);
  });

  it('labels the canvas for assistive technology', () => {
    expect(html).toMatch(/<canvas id="fractal-canvas"[^>]*aria-label="[^"]{10,}"/);
  });
});

describe('discoverability — files served beside the page', () => {
  it('robots.txt allows everything and points at the sitemap', () => {
    const robots = fs.readFileSync(pub('robots.txt'), 'utf8');
    expect(robots).toMatch(/^User-agent: \*$/m);
    expect(robots).toMatch(/^Allow: \/$/m);
    expect(robots).not.toMatch(/^Disallow: \/\s*$/m);
    expect(robots).toContain(`Sitemap: ${SITE}sitemap.xml`);
  });

  it('sitemap.xml lists the canonical address', () => {
    const sitemap = fs.readFileSync(pub('sitemap.xml'), 'utf8');
    expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(sitemap).toContain(`<loc>${SITE}</loc>`);
  });

  it('the preview image exists, is a JPEG, and is 1200×630', () => {
    const bytes = fs.readFileSync(pub('og-image.jpg'));
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xff, 0xd8, 0xff]);
    // Find the SOF0/SOF2 marker and read height/width.
    let i = 2, w = 0, h = 0;
    while (i < bytes.length - 9) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1]!;
      const len = bytes.readUInt16BE(i + 2);
      if (marker === 0xc0 || marker === 0xc2) { h = bytes.readUInt16BE(i + 5); w = bytes.readUInt16BE(i + 7); break; }
      i += 2 + len;
    }
    expect([w, h]).toEqual([1200, 630]);
    expect(bytes.length).toBeLessThan(400_000);   // link previews skip heavy images
  });

  it('has an icon and a web manifest, both referenced from the page', () => {
    expect(fs.existsSync(pub('favicon.svg'))).toBe(true);
    expect(html).toContain('<link rel="icon" href="/favicon.svg"');
    const manifest = JSON.parse(fs.readFileSync(pub('site.webmanifest'), 'utf8')) as Record<string, unknown>;
    expect(manifest['name']).toBe('Fractal Background Generator');
    expect(String(manifest['description']).length).toBeGreaterThan(40);
    expect(html).toContain('<link rel="manifest" href="/site.webmanifest"');
  });
});
