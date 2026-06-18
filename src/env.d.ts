/// <reference types="vite/client" />

// GLSL files imported via vite-plugin-glsl resolve to a string at build/dev time.
declare module '*.glsl' { const src: string; export default src; }
declare module '*.vert' { const src: string; export default src; }
declare module '*.frag' { const src: string; export default src; }

// pixelmatch ships no bundled types; declaration provided here.
declare module 'pixelmatch' {
  function pixelmatch(
    img1: Uint8Array | Uint8ClampedArray,
    img2: Uint8Array | Uint8ClampedArray,
    output: Uint8Array | Uint8ClampedArray | null,
    width: number,
    height: number,
    options?: {
      threshold?: number;
      includeAA?: boolean;
      alpha?: number;
      aaColor?: number[];
      diffColor?: number[];
      diffMask?: boolean;
    },
  ): number;
  export default pixelmatch;
}
