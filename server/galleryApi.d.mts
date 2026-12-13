import type { IncomingMessage, ServerResponse } from 'node:http';

export type GalleryHandlerOptions = {
  filePath?: string | null;
  securityHeaders?: Record<string, string>;
  rateLimit?: boolean;
  onSubmit?: (() => void) | null;
};

export type GalleryHandler = ((req: IncomingMessage, res: ServerResponse) => Promise<boolean>) & {
  getStats: () => { seriesCount: number; itemCount: number };
};

export function isValidPresetPayload(p: unknown): boolean;
export function createGalleryHandler(opts?: GalleryHandlerOptions): Promise<GalleryHandler>;
