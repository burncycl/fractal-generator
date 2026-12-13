### gallery and metrics

The server keeps a public gallery of designs and a set of usage counters. The handlers are [galleryApi.mjs](../server/galleryApi.mjs) and [metricsApi.mjs](../server/metricsApi.mjs). [vite.config.ts](../vite.config.ts) mounts both on the dev and preview servers, where the data stays in memory and rate limits are off.

### Gallery

**Download Image** and **Save Design** add the design's JSON to the gallery. Tweaks of one generated image are grouped into a series.

| Request | Result |
| --- | --- |
| `GET /api/gallery` | All series, most recently updated first |
| `POST /api/gallery` with `seriesId` and `preset` | `201` with the updated series |

The gallery keeps 200 series of up to 20 designs each. A request body can be 64 KiB, and each client can post 30 times per rate window.

### Metrics

| Request | Result |
| --- | --- |
| `GET /metrics` | HTML dashboard, JSON or Prometheus text, chosen by the `Accept` header |
| `GET /metrics?format=prometheus` | Forces a format: `html`, `json` or `prometheus` |
| `POST /api/metrics` with `event` | `204`, and one counter goes up |

The counters cover visits, generated images, downloads and gallery actions. Daily visit counts are kept for 30 days. Unique visitors are counted from a hash of the date, IP address and user agent, salted with a random value on each server start.

### Storage

The production server writes `data/gallery.json` and `data/metrics.json`. Set `GALLERY_FILE` or `METRICS_FILE` to move them.
