import type { IncomingMessage, ServerResponse } from 'node:http';

export type MetricsOptions = {
  filePath?: string | null;
  securityHeaders?: Record<string, string>;
  rateLimit?: boolean;
  getGalleryStats?: () => { seriesCount: number; itemCount: number };
};

export type MetricsSnapshot = {
  since: string;
  server: { startedAt: string; uptimeSeconds: number };
  visits: {
    total: number;
    today: number;
    uniqueVisitors: number;
    mobile: number;
    desktop: number;
    byDay: Record<string, number>;
  };
  generates: { total: number; fractal: number; flame: number };
  downloads: { total: number; image: number; imagePng: number; imageJpeg: number; design: number };
  gallery: {
    seriesCount: number;
    itemCount: number;
    opens: number;
    loads: number;
    jsonDownloads: number;
    submissions: number;
  };
};

export type MetricsController = {
  handleMetrics: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
  recordVisit: (req: IncomingMessage) => void;
  recordEvent: (event: string) => boolean;
  getSnapshot: () => MetricsSnapshot;
  flushNow: () => Promise<void>;
};

export const VALID_EVENTS: ReadonlySet<string>;
export function createMetrics(opts?: MetricsOptions): Promise<MetricsController>;
