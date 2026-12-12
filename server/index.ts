import { AvametHistory, HistoryRateLimit } from "./avamet-history";
import "dotenv/config";
import express from "express";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { AvametIngestion } from "./avamet";
import { Store } from "./store";
import { Visits } from "./visits";
import { Ingestion } from "./ingestion";
import { RadarIngestion } from "./radar";
import { accumulate, validateWindow } from "../shared/accumulation";
import { STEP } from "../shared/types";
import { timelineEnd } from "../shared/time";
import { RADAR_BOUNDS, RADAR_PRODUCT, type RadarIndex } from "../shared/radar";
const app = express(),
  store = new Store(process.env.DATABASE_PATH || "data/zirimiri.sqlite"),
  ingestion = new Ingestion(store),
  radar = new RadarIngestion(store),
  visits = new Visits(store);
const avamet = new AvametIngestion(
  new Store(process.env.AVAMET_DATABASE_PATH || "data/avamet.sqlite"),
);
const avametHistory = new AvametHistory(avamet.store);
const knownAvametGauge = (id: string) =>
  avamet.snapshot().stations.some((s) => s.id === id);
app.get("/api/regions/valencia/stations/:id/history", (req, res) => {
  if (!knownAvametGauge(req.params.id))
    return res.status(404).json({ error: "Unknown AVAMET station" });
  res.json(avametHistory.read(req.params.id));
});
app.post("/api/regions/valencia/stations/:id/history", async (req, res) => {
  if (!knownAvametGauge(req.params.id))
    return res.status(404).json({ error: "Unknown AVAMET station" });
  try {
    res.json(await avametHistory.load(req.params.id));
  } catch (e) {
    if (e instanceof HistoryRateLimit) {
      res.set(
        "Retry-After",
        String(Math.max(1, Math.ceil((e.retryAt - Date.now()) / 1000))),
      );
      return res.status(429).json({ error: e.message, retryAt: e.retryAt });
    }
    res.status(502).json({ error: (e as Error).message });
  }
});
app.disable("x-powered-by");
app.get("/api/regions/valencia", (_req, res) => res.json(avamet.snapshot()));
// Anonymous usage counts; see server/visits.ts. The proxy supplies the address.
app.post("/api/visit", (req, res) => {
  const address =
    req.get("cf-connecting-ip") ||
    req.get("x-forwarded-for")?.split(",")[0].trim() ||
    req.socket.remoteAddress ||
    "";
  visits.record(address, req.get("user-agent") || "");
  res.status(204).end();
});
app.get("/api/visits", (_req, res) => res.json({ days: visits.summary() }));
app.get("/api/status", (_req, res) =>
  res.json(store.status(ingestion.running)),
);
app.post("/api/refresh", async (_req, res) => {
  const result = await ingestion.refresh();
  if (!result.accepted) {
    if (result.reason === "cooldown")
      res.set(
        "Retry-After",
        String(Math.ceil((result.retryAt - Date.now()) / 1000)),
      );
    return res.status(result.reason === "cooldown" ? 429 : 409).json(result);
  }
  res.json({ ...result, status: store.status(ingestion.running) });
});
app.get("/api/activity", (req, res) => {
  const end = Number(req.query.end || timelineEnd());
  if (
    !Number.isSafeInteger(end) ||
    end % STEP ||
    end > timelineEnd() ||
    end < timelineEnd() - STEP
  )
    return res.status(400).json({
      error:
        "Activity range must end at the current 10-minute timeline boundary.",
    });
  const start = end - 14 * 86400000;
  res.json({
    start,
    end,
    points: store.activity(start, end),
    eligibleStations: store.stations(true).length,
  });
});
app.get("/api/stations", (req, res) => {
  const end = Number(req.query.end || timelineEnd()),
    minutes = Number(req.query.minutes || 60);
  try {
    validateWindow(end, minutes);
  } catch (e) {
    return res.status(400).json({ error: (e as Error).message });
  }
  if (end > timelineEnd() || end < timelineEnd() - 14 * 86400000)
    return res
      .status(400)
      .json({ error: "Time must be within the last 14 days." });
  const start = end - minutes * 60000,
    records = store.range(start, end),
    byStation = new Map<string, typeof records>();
  for (const r of records) {
    const rows = byStation.get(r.stationId) || [];
    rows.push(r);
    byStation.set(r.stationId, rows);
  }
  const latest = store.latest();
  res.json({
    end,
    start,
    status: store.status(ingestion.running),
    stations: store.stations(true).map((s) => ({
      ...s,
      ...accumulate(byStation.get(s.id) || [], end, minutes),
      latest: latest.get(s.id) || null,
      stale: latest.has(s.id) && Date.now() - latest.get(s.id)! > 60 * 60000,
    })),
  });
});
app.get("/api/stations/:id/observations", (req, res) => {
  if (!store.stations(true).some((s) => s.id === req.params.id))
    return res.status(404).json({ error: "Unknown precipitation station" });
  const end = timelineEnd();
  res.json({
    observations: store.range(end - 14 * 86400000, end, req.params.id),
    start: end - 14 * 86400000,
    end,
    intervalMs: STEP,
  });
});
app.get("/api/radar", (_req, res) => {
  const end = timelineEnd(),
    start = end - 14 * 86400000;
  res.json({
    product: RADAR_PRODUCT,
    bounds: RADAR_BOUNDS,
    start,
    end,
    frames: store.radarSlots(RADAR_PRODUCT, start, end),
    status: store.radarStatus(RADAR_PRODUCT),
  } satisfies RadarIndex);
});
app.get("/api/radar/frames/:file", (req, res) => {
  const slot = Number(/^(\d+)\.png$/.exec(req.params.file)?.[1]);
  const frame = Number.isSafeInteger(slot)
    ? store.radarFrame(RADAR_PRODUCT, slot)
    : null;
  if (!frame) return res.status(404).json({ error: "No archived radar frame" });
  // Archived frames never change, so browsers may cache them indefinitely.
  res
    .set({
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=31536000, immutable",
      ETag: `"${frame.sha256}"`,
    })
    .send(Buffer.from(frame.png));
});
if (existsSync("dist/index.html")) {
  app.use(express.static(resolve("dist")));
  app.get("/{*path}", (_req, res) => res.sendFile(resolve("dist/index.html")));
}
app.listen(
  Number(process.env.PORT) || 3001,
  process.env.HOST || "127.0.0.1",
  () =>
    console.log(
      "zirimiri server listening on port " + (process.env.PORT || 3001),
    ),
);
if (process.env.INGEST_ON_START !== "false") {
  avamet.start();
  ingestion.start();
  radar.start();
}
