# zirimiri

Measured precipitation at Euskalmet rain gauges around Bilbao and across the Basque Country. Every point is a station, never an interpolated rainfall surface. **Rolling sums, not averages.**

## Run locally

Node.js 24 or later (native SQLite), npm:

```sh
npm ci
cp .env.example .env
npm run dev
```

Open http://127.0.0.1:5173. The Node backend listens on 3001. On first run, station discovery and 18-day backfill happen in the background; the UI reports progress and partial coverage. Full-network backfill makes approximately 3,000 paced requests and usually takes 15–25 minutes, depending on the source. Unknown stations are probed through the history so temporarily missing gauges can still be discovered. SQLite persists in `data/zirimiri.sqlite`. No synthetic observations or automatic demo fallback are used.

```sh
npm run ingest   # optional standalone ingestion (do not run alongside the server)
npm test
npm run typecheck
npm run build
npm start       # serves the production build at http://127.0.0.1:3001
```

The timeline is always visible, including on mobile. On mobile the radar panel starts collapsed; the “Radar” button on the map opens it. “Refresh data” fetches today’s station files from Euskalmet and jumps to the latest available measured interval. Manual refreshes share a server-wide one-minute cooldown, persisted across restarts, and cannot overlap background ingestion. Source publication delays still apply; radar retains its independent polling schedule.

Polling defaults to 30 minutes, with sequential requests at least 350 ms apart, retries and exponential backoff. Today’s gauge files refresh each poll; yesterday refreshes every six hours and older retained days refresh daily to pick up corrections. `STATION_IDS=C029,C072` restricts ingestion for a quick smoke test; leave empty for full coverage. Stations stay visible after temporary data loss. HTTP 404 means an unavailable day, never zero rainfall.

## Data access and interpretation

Read [the source investigation](docs/data-source.md) for real request examples, tested semantics, caveats and licensing. The working adapter reads the same public JSON files as Euskalmet's station viewer. The documented API requires RS256 credentials; its server-only token transport is included, but its different response format must be validated before switching sources. Keys must never be put in Vite environment variables or committed.

The timeline is the last 14 elapsed days; storage retains 18 days. The window defaults to 48 hours. Dragging the triangle left of the summed segment on the timeline sets the window start in 10-minute steps (10 minutes to 14 days) while the end stays put; moving the end keeps the duration; a window reaching back past the retained data is reported as incomplete. The forward arrow and the slider stop at the newest measured interval. Windows are `[T-W,T)` in UTC, with labels in `Europe/Madrid`. A complete total requires every 10-minute slot to contain a finite non-negative source amount. All readings are provisional, not certified. Missing, invalid, future or ambiguous DST readings cannot contribute to a complete sum. Partial totals are never scaled.

## Radar overlay

The map can show Euskalmet's Kapildui radar rain-rate estimate as a semi-transparent layer under the gauge circles. The timeline shows the newest frame at or before the selected time, up to 60 minutes older, and labels its time. Use the radar panel checkbox to turn it on or off and the slider to set opacity; both are remembered in the browser. The radar is a remote-sensing estimate shown in Euskalmet's five qualitative classes. It is never summed, interpolated or used to adjust gauge values.

Euskalmet publishes only about three days of frames under relative `today`/`yesterday` folders, so the server archives every new frame to SQLite as it appears (polling every 10 minutes). History grows beyond three days only while the server runs; 15 days are kept by default (`RADAR_RETENTION_DAYS`). Placeholder "no data" images are rejected. See [the radar investigation](docs/radar-source.md).

Rain activity bars mark 10-minute intervals when at least one gauge measured positive rain. Their height grows with the square root of the sum of the available station amounts, relative to the busiest interval on the timeline. This is a station-activity cue, not an areal rainfall estimate. Hover for times, wet-gauge count and coverage; click to select that interval's end. Missing readings contribute nothing, and no bar does not confirm dry weather. The keyboard timeline announces the same measured activity.

## Usage counts

Each page load posts once to `/api/visit`, and the server keeps two numbers per local day: page loads and distinct visitors. A visitor is a hash of the address and browser with a random salt replaced daily; addresses are never stored, the hashes are deleted when the day ends, and no cookies are set. `GET /api/visits` returns the last 30 days. Opening the page once with `?owner=1` stops that browser from being counted (`?owner=0` undoes it). Automated clients are ignored.

## Docker

```sh
docker compose up --build -d
```

Open http://localhost:3001. A named volume persists SQLite. To configure, edit `compose.yaml` environment values or provide a local `.env`; key files, if used for API investigation, should be mounted read-only outside the public assets. The image runs as an unprivileged user.

## Map tiles

OpenStreetMap standard tiles with visible attribution and browser caching are suitable for modest interactive use; no bulk downloads or offline prefetch. See [tile policy](https://operations.osmfoundation.org/policies/tiles/). Set `VITE_TILE_URL` and `VITE_TILE_ATTRIBUTION` before building to use another provider for substantial traffic. Rain markers use only verified station coordinates.

## Structure

- `server/source.ts`: verified viewer adapter, strict parsing, optional authenticated API transport.
- `server/ingestion.ts`: discovery, incremental fetches, retries and retention.
- `server/radar.ts`: radar frame validation and archiving.
- `server/store.ts`: SQLite transactions and indexed observations; station/day replacement allows corrections and withdrawals.
- `shared/`: UTC accumulation and timezone conversion.
- `src/`: React + Leaflet UI.
- `tests/`: interval boundaries, missing/zero, corrections, DST and a manually checked real sample.

Source attribution: Euskalmet / Basque Government. This independent app does not imply endorsement. Data availability and publication delays are shown in the UI.

![zirimiri with factual station totals and capped rain activity dots](docs/screenshots/desktop.png)

[Verification record](docs/verification.md) · [Mobile preview](docs/screenshots/mobile.png)

## Experimental Valencian Community coverage

Use the region selector in the header to switch from the default Bilbao view to Valencia, Alicante and Castellón. The AVAMET adapter fetches one public network viewer page every 30 minutes and persists its last verified snapshot in `data/avamet.sqlite` (`AVAMET_DATABASE_PATH` overrides the path). No credentials are required for this daily-counter prototype.

Valencia's map displays measured rain **since local midnight through each station's reporting time**, with missing and stale readings explicit. Select a gauge and press **Load history & rolling sums** for approximately five days of public chart history, a timeline, and 10-minute–48-hour accumulation windows with custom durations. These controls apply to the selected station; map circles retain daily totals. Whole measured intervals are calculated from consecutive source counter readings; resets, gaps and window edges remain explicitly incomplete. Repeated loads can extend a gauge's stored history up to the 14-day timeline; no full-network backfill is attempted.

Chart requests are on demand, cached per station for 30 minutes, and capped at 30/hour server-wide with at least two seconds between source requests. History failures preserve cached readings. Bilbao retains its existing windows, timeline and radar. AVAMET attribution and its CC BY-NC-ND 4.0 licence remain visible; commercial reuse and redistribution of derived products must not be assumed authorised. See [the verified chart semantics, timestamps, request limits and reuse conditions](docs/avamet-source.md).
