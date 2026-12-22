import { Valencia } from "./Valencia";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./style.css";
import { RainActivityTrack } from "./RainActivity";
import { rainColor } from "../shared/rain-scale";
import { formatClock, formatTime, timelineEnd } from "../shared/time";
import {
  RADAR_BOUNDS,
  RADAR_LEGEND,
  frameAt,
  type RadarIndex,
} from "../shared/radar";
import {
  STEP,
  MAX_WINDOW,
  type Snapshot,
  type RainActivity,
  type StationTotal,
  type Observation,
} from "../shared/types";
function durationLabel(m: number) {
  if (m < 60) return `${m} min`;
  const hours = Math.floor(m / 60),
    rest = m % 60;
  if (m <= 2880)
    return rest
      ? `${hours} h ${rest} min`
      : `${hours} ${m === 60 ? "hour" : "hours"}`;
  const h = hours % 24;
  return [`${Math.floor(m / 1440)} days`, h && `${h} h`, rest && `${rest} min`]
    .filter(Boolean)
    .join(" ");
}
// Per-viewer display preferences only; the page works when storage is unavailable.
function stored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : (JSON.parse(value) as T);
  } catch {
    return fallback;
  }
}
function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Preference is kept for this session only. */
  }
}
// Timeline shortcuts: jump to the newest data with a fixed window length.
const PRESETS: [label: string, short: string, minutes: number][] = [
  ["Last 30 min", "30m", 30],
  ["Last hour", "1h", 60],
  ["Last 12 hours", "12h", 720],
  ["Last 24 hours", "24h", 1440],
];
const radarUrl = (slot: number) => `/api/radar/frames/${slot}.png`;
const mm = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("en-GB", { maximumFractionDigits: 2 });
const stateLabel = (s: StationTotal) =>
  s.state === "none"
    ? "No data"
    : s.state === "partial"
      ? "Incomplete"
      : s.state === "zero"
        ? "Confirmed zero"
        : "Measured rainfall";
function App({ regionSelect }: { regionSelect: React.ReactNode }) {
  const [end, setEnd] = useState(timelineEnd),
    [anchor, setAnchor] = useState(timelineEnd),
    [minutes, setMinutes] = useState(2880);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null),
    [error, setError] = useState("");
  const [activity, setActivity] = useState<RainActivity[] | null>(null),
    [activityError, setActivityError] = useState("");
  const [selected, setSelected] = useState<string | null>(null),
    [observations, setObservations] = useState<Observation[]>([]),
    [chartError, setChartError] = useState(""),
    [chartLoading, setChartLoading] = useState(false);
  const [refresh, setRefresh] = useState(0),
    [tileError, setTileError] = useState(false);
  const [radar, setRadar] = useState<RadarIndex | null>(null),
    [radarError, setRadarError] = useState(""),
    [radarOn, setRadarOn] = useState(() => stored("radarOn", true)),
    [radarOpacity, setRadarOpacity] = useState(() =>
      Math.min(1, Math.max(0.1, Number(stored("radarOpacity", 0.6)) || 0.6)),
    );
  const mapRef = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    markerGroup = useRef<L.LayerGroup | null>(null),
    radarLayer = useRef<L.ImageOverlay | null>(null),
    initialTime = useRef(true);
  const [radarOpen, setRadarOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [clock, setClock] = useState(Date.now);
  const [refreshMessage, setRefreshMessage] = useState("");
  const refreshPending = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  async function refreshSource() {
    if (refreshPending.current || Date.now() < retryAt) return;
    refreshPending.current = true;
    setRefreshing(true);
    setRefreshMessage("");
    try {
      const response = await fetch("/api/refresh", { method: "POST" });
      const result = await response.json();
      setRetryAt(result.retryAt || 0);
      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? "Please wait before refreshing again."
            : response.status === 409
              ? "A source poll is already running."
              : "Could not refresh source data.",
        );
      }
      const next = timelineEnd();
      setAnchor(next);
      setEnd(Math.min(next, result.status.newestMeasurement ?? next));
      setRefreshMessage(
        result.status.errors
          ? `Source refresh failed: ${result.status.lastError}`
          : "Source checked. Latest available readings shown.",
      );
    } catch (e) {
      setRefreshMessage(
        e instanceof Error ? e.message : "Could not refresh source data.",
      );
    } finally {
      setRefresh((r) => r + 1);
      refreshPending.current = false;
      setRefreshing(false);
    }
  }
  const cooldown = Math.max(0, Math.ceil((retryAt - clock) / 1000));
  const min = anchor - 14 * 86400000;
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/activity?end=${anchor}`, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error("Rain activity unavailable");
        return r.json();
      })
      .then((data) => {
        setActivity(data.points);
        setActivityError("");
      })
      .catch((e) => {
        if (e.name !== "AbortError") {
          setActivity(null);
          setActivityError("Rain activity unavailable");
        }
      });
    return () => controller.abort();
  }, [anchor, refresh]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/radar", { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error("Radar archive unavailable");
        return r.json();
      })
      .then((data: RadarIndex) => {
        setRadar(data);
        setRadarError("");
      })
      .catch((e) => {
        if (e.name !== "AbortError") setRadarError("Radar archive unavailable");
      });
    return () => controller.abort();
  }, [anchor, refresh]);
  useEffect(() => {
    const timer = setInterval(() => {
      const next = timelineEnd();
      setAnchor(next);
      setEnd((e) => Math.max(next - 14 * 86400000, e));
      setRefresh((r) => r + 1);
    }, 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/stations?end=${end}&minutes=${minutes}`, {
        signal: controller.signal,
      })
        .then(async (r) => {
          if (!r.ok)
            throw new Error((await r.json()).error || "Request failed");
          return r.json();
        })
        .then((data: Snapshot) => {
          setSnapshot(data);
          setError("");
          if (initialTime.current && data.status.newestMeasurement) {
            initialTime.current = false;
            setEnd(
              Math.max(min, Math.min(anchor, data.status.newestMeasurement)),
            );
          }
        })
        .catch((e) => {
          if (e.name !== "AbortError") {
            setError(e.message || "Cannot reach the server");
          }
        });
    }, 90);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [end, minutes, refresh]);
  useEffect(() => {
    if (!mapRef.current) return;
    const m = L.map(mapRef.current, {
      center: [43.263, -2.935],
      zoom: 11,
      zoomControl: false,
    });
    map.current = m;
    L.control.zoom({ position: "bottomleft" }).addTo(m);
    L.tileLayer(
      import.meta.env.VITE_TILE_URL ||
        "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        attribution:
          import.meta.env.VITE_TILE_ATTRIBUTION ||
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 18,
        keepBuffer: 1,
      },
    )
      .on("tileerror", () => setTileError(true))
      .addTo(m);
    // Radar sits above the base map but below the overlay (400) and marker (600)
    // panes, so precipitation circles are always drawn on top of it.
    const radarPane = m.createPane("radar");
    radarPane.style.zIndex = "350";
    radarPane.style.pointerEvents = "none";
    markerGroup.current = L.layerGroup().addTo(m);
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(mapRef.current);
    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
      radarLayer.current = null;
    };
  }, []);
  const radarFrame = radar ? frameAt(radar.frames, end) : null;
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!radarOn || radarFrame === null) {
      radarLayer.current?.remove();
      radarLayer.current = null;
      return;
    }
    if (radarLayer.current) radarLayer.current.setUrl(radarUrl(radarFrame));
    else
      radarLayer.current = L.imageOverlay(radarUrl(radarFrame), RADAR_BOUNDS, {
        pane: "radar",
        opacity: radarOpacity,
        interactive: false,
        attribution: "Radar: Euskalmet Kapildui",
      }).addTo(m);
  }, [radarOn, radarFrame]);
  useEffect(() => {
    radarLayer.current?.setOpacity(radarOpacity);
  }, [radarOpacity]);
  useEffect(() => {
    const group = markerGroup.current;
    if (!group || !snapshot) return;
    group.clearLayers();
    // Do not render previous-window totals while a changed window is loading.
    const current =
      snapshot.end === end && snapshot.start === end - minutes * 60000;
    for (const s of snapshot.stations) {
      const name = s.name.replace(/[&<>"']/g, "");
      const n = current ? s.mm : null,
        state = current ? s.state : "none";
      const size = n === null ? 22 : Math.min(44, 22 + Math.sqrt(n) * 3);
      const badge =
        state === "none"
          ? "×"
          : state === "partial"
            ? "!"
            : n === 0
              ? "0"
              : mm(n);
      const icon = L.divIcon({
        className: "station-marker-wrap",
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
        html: `<button class="station-marker ${state} ${s.stale ? "stale" : ""} ${s.id === selected ? "selected" : ""}" style="width:${size}px;height:${size}px;background:${n === null ? "#f0f1ed" : rainColor(n)};color:${n !== null && n >= 5 ? "white" : "#133e36"}" aria-label="${name}: ${current ? stateLabel(s) : "Loading"}; ${n === null ? "no measured total" : `${mm(n)} millimetres; ${s.available}/${s.expected} intervals`}${s.stale ? "; stale" : ""}">${badge}</button>`,
      });
      L.marker([s.lat, s.lon], { icon, keyboard: false })
        .on("click", () => setSelected(s.id))
        .addTo(group);
    }
  }, [snapshot, selected, end, minutes]);
  useEffect(() => {
    if (!selected) {
      setObservations([]);
      return;
    }
    const controller = new AbortController();
    setObservations([]);
    setChartLoading(true);
    setChartError("");
    fetch(`/api/stations/${selected}/observations`, {
      signal: controller.signal,
    })
      .then((r) => {
        if (!r.ok) throw new Error("Station history unavailable");
        return r.json();
      })
      .then((d) => {
        setObservations(d.observations);
        setChartLoading(false);
      })
      .catch((e) => {
        if (e.name !== "AbortError") {
          setChartError(e.message);
          setChartLoading(false);
        }
      });
    return () => controller.abort();
  }, [selected, refresh]);
  const station = snapshot?.stations.find((s) => s.id === selected),
    ready =
      !!snapshot &&
      snapshot.end === end &&
      snapshot.start === end - minutes * 60000;
  const status = snapshot?.status;
  // Navigation stops at the newest measured interval: later slots have no data yet.
  const latest = Math.max(
    min,
    Math.min(anchor, status?.newestMeasurement ?? anchor),
  );
  // Position on the 14-day timeline as a 0–1 share, for highlighting the summed window.
  const share = (at: number) =>
    Math.max(0, Math.min(1, (at - min) / (anchor - min)));
  // The triangle left of the summed segment sets the window start; the end stays put.
  const track = useRef<HTMLDivElement>(null),
    grab = useRef<number | null>(null);
  const clampMinutes = (m: number) =>
    Math.max(10, Math.min(MAX_WINDOW, Math.round(m / 10) * 10));
  const resize = (m: number) => setMinutes(clampMinutes(m));
  function trackX(at: number) {
    const rect = track.current!.getBoundingClientRect();
    return rect.left + 8 + share(at) * (rect.width - 16);
  }
  function dragStart(clientX: number) {
    const rect = track.current!.getBoundingClientRect();
    const at =
      min +
      ((clientX - grab.current! - rect.left - 8) /
        Math.max(1, rect.width - 16)) *
        (anchor - min);
    resize((end - at) / 60000);
  }
  function step(delta: number) {
    setEnd((t) => Math.max(min, Math.min(latest, t + delta * STEP)));
  }
  const activityAtEnd = activity?.find((point) => point.end === end);
  const radarCaption = radarError
    ? radarError
    : !radar
      ? "Loading radar archive…"
      : !radar.frames.length
        ? radar.status.lastError
          ? `No radar frames yet · ${radar.status.lastError}`
          : "No radar frames archived yet"
        : radarFrame === null
          ? "No radar frame within 60 min of this time"
          : `Frame ${formatClock(radarFrame)}${end > radarFrame ? ` · ${Math.round((end - radarFrame) / 60000)} min before window end` : ""}`;
  return (
    <main>
      <header>
        <a className="brand" href="/" aria-label="zirimiri home">
          <span className="brand-icon">╱╱╱</span>
          <span>
            zirimiri<small>drizzle, measured.</small>
          </span>
        </a>
        <div className="header-note">
          <span className="live-dot" /> Euskalmet station observations
        </div>
        {regionSelect}
        <button
          className="refresh-data"
          onClick={refreshSource}
          disabled={refreshing || cooldown > 0 || status?.running}
        >
          {refreshing
            ? "Refreshing…"
            : cooldown > 0
              ? `Refresh in ${cooldown}s`
              : "Refresh data"}
        </button>
        <a
          className="about"
          href="https://github.com/Arsenitim/zirimiri/blob/main/docs/data-source.md"
          target="_blank"
          rel="noreferrer"
        >
          About the data ↗
        </a>
      </header>
      <section className="map-area" aria-label="Station map">
        <div ref={mapRef} className="map" />
        <div className="map-tools">
          <div className="map-actions">
            <button onClick={() => map.current?.setView([43.263, -2.935], 11)}>
              ⌖ Back to Bilbao
            </button>
            <button
              onClick={() =>
                map.current?.fitBounds([
                  [42.55, -3.5],
                  [43.5, -1.65],
                ])
              }
            >
              All Euskadi ↗
            </button>
            <button
              className="radar-button"
              aria-expanded={radarOpen}
              aria-controls="radar-panel"
              onClick={() => setRadarOpen(!radarOpen)}
            >
              Radar
            </button>
          </div>
        </div>
        <div
          id="radar-panel"
          className={`legend radar-panel ${radarOpen ? "mobile-open" : ""}`}
        >
          <div className="radar-legend">
            <div className="radar-toggle">
              <label>
                <input
                  type="checkbox"
                  checked={radarOn}
                  onChange={(e) => {
                    setRadarOn(e.target.checked);
                    remember("radarOn", e.target.checked);
                  }}
                />
                <strong>Radar</strong> <span>rain rate</span>
              </label>
              <input
                type="range"
                aria-label="Radar overlay opacity"
                min="0.1"
                max="1"
                step="0.05"
                value={radarOpacity}
                disabled={!radarOn}
                onChange={(e) => {
                  setRadarOpacity(Number(e.target.value));
                  remember("radarOpacity", Number(e.target.value));
                }}
              />
              <output>{Math.round(radarOpacity * 100)}%</output>
            </div>
            {radarOn && (
              <>
                <div className="radar-scale" aria-hidden="true">
                  {RADAR_LEGEND.map(({ label, colors }) => (
                    <div key={label}>
                      <i
                        style={{
                          background: `linear-gradient(to right, ${colors.join(", ")})`,
                        }}
                      />
                      <span>{label}</span>
                    </div>
                  ))}
                </div>
                <small role="status">{radarCaption}</small>
              </>
            )}
          </div>
        </div>
        {tileError && (
          <div className="tile-warning">
            Base map tiles unavailable. Station locations remain factual.
          </div>
        )}
        {station && (
          <aside className="station-panel" aria-label="Station details">
            <button
              className="close"
              aria-label="Close station details"
              onClick={() => setSelected(null)}
            >
              ×
            </button>
            <div className="eyebrow">STATION {station.id}</div>
            <h2>{station.name}</h2>
            <p>
              {station.municipality} · {station.province}
            </p>
            <div className="station-total">
              <strong>{ready ? mm(station.mm) : "…"}</strong>
              <span>mm {station.complete ? "accumulated" : "measured"}</span>
            </div>
            <div className={`coverage ${ready ? station.state : "none"}`}>
              {ready ? stateLabel(station) : "Updating window…"}
              {ready && (
                <span>
                  {station.available}/{station.expected} intervals available
                </span>
              )}
            </div>
            <p className="small">
              {ready && !station.complete
                ? "Partial totals are not estimates. Missing readings are never counted as zero."
                : "Temporal coverage is complete only when every required interval is available."}
            </p>
            <dl>
              <dt>Coordinates</dt>
              <dd>
                {station.lat.toFixed(5)}, {station.lon.toFixed(5)}
              </dd>
              <dt>Elevation</dt>
              <dd>
                {station.elevation === null
                  ? "Not published"
                  : `${station.elevation} m`}
              </dd>
              <dt>Sensor ID</dt>
              <dd>{station.sensorId ?? "Not published"}</dd>
              <dt>Gauge height</dt>
              <dd>
                {station.sensorHeight === null
                  ? "Not published"
                  : `${station.sensorHeight} m`}
              </dd>
              <dt>Latest interval ended</dt>
              <dd>
                {station.latest ? formatTime(station.latest) : "No measurement"}
              </dd>
              <dt>Measurement age</dt>
              <dd>
                {station.latest
                  ? `${Math.max(0, Math.floor((Date.now() - station.latest) / 60000))} min${station.stale ? " · stale" : ""}`
                  : "Unknown"}
              </dd>
              <dt>Quality</dt>
              <dd>
                Provisional · source not fully validated
                {ready && station.qualityIssues > 0
                  ? ` · ${station.qualityIssues} invalid slots`
                  : ""}
              </dd>
            </dl>
            <h3>
              {durationLabel(minutes)} <span>10-minute rain · mm</span>
            </h3>
            {chartLoading ? (
              <p>Loading measured intervals…</p>
            ) : chartError ? (
              <p role="alert">{chartError}</p>
            ) : (
              <RainChart
                observations={observations}
                start={end - minutes * 60000}
                end={end}
              />
            )}
            <p className="small">
              Shows the summed window. Gaps are missing data. Autumn's repeated
              local hour is excluded if the source cannot distinguish it.
            </p>
            <a
              href={
                "https://www.euskalmet.euskadi.eus/observacion/datos-de-estaciones/"
              }
              target="_blank"
              rel="noreferrer"
            >
              Euskalmet station viewer ↗
            </a>
            <small className="source-note">
              Euskalmet / Basque Government · station {station.id}. Select this
              ID in the official viewer.
            </small>
          </aside>
        )}
        {!snapshot && !error && (
          <div className="map-empty" role="status">
            Connecting to measured rainfall…
          </div>
        )}
        {snapshot?.stations.length === 0 && (
          <div className="map-empty">
            {status?.running
              ? "Discovering precipitation sensors…"
              : "No verified precipitation stations yet."}
            <small>Source measurements appear as ingestion completes.</small>
          </div>
        )}
      </section>
      <section className="controls" aria-label="Historical rainfall controls">
        <div className="timeline">
          <div className="timeline-top">
            <label htmlFor="timeline">
              RAIN SUM · MM · {durationLabel(minutes).toUpperCase()}{" "}
              <strong>
                {formatTime(end - minutes * 60000)} → {formatTime(end)}
              </strong>
            </label>
            <div className="now-group">
              {PRESETS.map(([label, short, m]) => (
                <button
                  key={m}
                  className="now"
                  aria-label={label}
                  onClick={() => {
                    setEnd(latest);
                    setMinutes(m);
                  }}
                >
                  <span className="full">{label}</span>
                  <span className="short">{short}</span>
                </button>
              ))}
              <button className="now" onClick={() => setEnd(latest)}>
                Latest ↗
              </button>
            </div>
          </div>
          <RainActivityTrack
            points={activity}
            start={min}
            end={anchor}
            windowStart={end - minutes * 60000}
            windowEnd={end}
            eligible={snapshot?.stations.length ?? 0}
            onSelect={setEnd}
          />
          <div className="scrub">
            <button
              aria-label="Previous 10 minutes"
              disabled={end <= min}
              onClick={() => step(-1)}
            >
              ‹
            </button>
            <div className="track" ref={track}>
              <input
                id="timeline"
                aria-label="Historical window end time"
                type="range"
                min={min}
                max={anchor}
                step={STEP}
                value={Math.max(min, end)}
                style={
                  {
                    "--window-start": share(end - minutes * 60000),
                    "--window-end": share(end),
                  } as React.CSSProperties
                }
                onChange={(e) =>
                  setEnd(Math.min(latest, Number(e.target.value)))
                }
                aria-valuetext={`${formatTime(end)}. ${activityAtEnd ? `${activityAtEnd.totalMm} millimetres summed across ${activityAtEnd.wetStations} wet gauges in the preceding 10 minutes` : "No positive rain recorded for the preceding 10 minutes; this does not confirm dry weather"}`}
              />
              <button
                type="button"
                className="window-start"
                role="slider"
                aria-label="Window start; drag to change the duration"
                aria-orientation="horizontal"
                aria-valuemin={10}
                aria-valuemax={MAX_WINDOW}
                aria-valuenow={minutes}
                aria-valuetext={`${durationLabel(minutes)}, starting ${formatTime(end - minutes * 60000)}`}
                title="Drag to change the duration"
                style={
                  {
                    "--window-start": share(end - minutes * 60000),
                  } as React.CSSProperties
                }
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  grab.current = e.clientX - trackX(end - minutes * 60000);
                }}
                onPointerMove={(e) => {
                  if (grab.current !== null) dragStart(e.clientX);
                }}
                onPointerUp={() => (grab.current = null)}
                onPointerCancel={() => (grab.current = null)}
                onKeyDown={(e) => {
                  const by = e.shiftKey ? 60 : 10;
                  if (e.key === "ArrowLeft" || e.key === "ArrowUp")
                    resize(minutes + by);
                  else if (e.key === "ArrowRight" || e.key === "ArrowDown")
                    resize(minutes - by);
                  else return;
                  e.preventDefault();
                }}
              />
            </div>
            <button
              aria-label="Next 10 minutes, up to the latest available data"
              disabled={end >= latest}
              onClick={() => step(1)}
            >
              ›
            </button>
          </div>
          <div className="timeline-labels">
            <span>{formatTime(min)}</span>
            <span>Historical measurements · 10-minute steps</span>
            <span>Today</span>
          </div>
          <div className="activity-caption">
            {activityError ||
              (activity === null
                ? "Loading rain activity…"
                : "Rain bars · 10-minute sums across measured gauges · height relative to the 14-day peak (√ scale)")}
            <span>No bar ≠ confirmed dry</span>
          </div>
        </div>
      </section>
      {refreshMessage && (
        <div className="refresh-message" role="status">
          {refreshMessage}
        </div>
      )}
      <footer aria-live="polite">
        {error ? (
          <div className="source-error" role="alert">
            Server error: {error}{" "}
            <button onClick={() => setRefresh((r) => r + 1)}>Retry</button>
          </div>
        ) : status ? (
          <>
            <span className={status.errors ? "status-warning" : ""}>
              {status.errors
                ? "Source error · " + status.lastError
                : status.running
                  ? "Ingesting station history…"
                  : "Observations cached"}{" "}
              · {status.fetchedDays} station-days
            </span>
            <span>
              Newest measured:{" "}
              {status.newestMeasurement
                ? formatTime(status.newestMeasurement)
                : "not available"}{" "}
              · ingested:{" "}
              {status.lastSuccess ? formatTime(status.lastSuccess) : "never"}
            </span>
          </>
        ) : (
          <span>Waiting for source status…</span>
        )}
        <span>
          Gauges: no spatial interpolation · provisional data · Radar: Euskalmet
          Kapildui estimate
        </span>
      </footer>
    </main>
  );
}
function RainChart({
  observations,
  start,
  end,
}: {
  observations: Observation[];
  start: number;
  end: number;
}) {
  const width = 320,
    height = 104;
  const expected = Math.max(1, Math.round((end - start) / STEP));
  const valid = observations.filter(
    (o) =>
      o.start >= start &&
      o.start < end &&
      o.mm !== null &&
      o.quality === "provisional",
  );
  const max = Math.max(0.2, ...valid.map((o) => o.mm || 0));
  const x = (t: number) => ((t - start) / (end - start)) * width;
  // Short windows get a small gap between bars so single intervals stay readable.
  const slot = (STEP / (end - start)) * width,
    barWidth = slot > 4 ? slot - 1 : Math.max(0.3, slot);
  const missing = expected - valid.length;
  return (
    <div className="rain-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Measured 10-minute rainfall from ${formatTime(start)} to ${formatTime(end)}. ${valid.length} of ${expected} intervals available. Maximum interval ${max} millimetres.`}
      >
        <g aria-hidden="true">
          <rect width={width} height={height} fill="#edf2ee" />
          <line
            x1="0"
            y1={height - 16}
            x2={width}
            y2={height - 16}
            stroke="#b7c6bb"
          />
          {valid.map((o) => (
            <rect
              key={o.start}
              x={x(o.start)}
              y={height - 16 - Math.max(1, ((o.mm || 0) / max) * 74)}
              width={barWidth}
              height={Math.max(1, ((o.mm || 0) / max) * 74)}
              fill="#297c69"
            >
              <title>
                {formatTime(o.start)} · {o.mm} mm
              </title>
            </rect>
          ))}
          <text x="4" y="12" fill="#48675a" fontSize="9">
            {max} mm
          </text>
        </g>
      </svg>
      <div>
        <span>{formatTime(start)}</span>
        <span>
          {valid.length}/{expected} intervals
        </span>
        <span>{formatTime(end)}</span>
      </div>
      {missing > 0 && (
        <p className="small">
          The window has {missing} missing interval{missing === 1 ? "" : "s"}.
          Some readings may still be loading or awaiting publication.
        </p>
      )}
    </div>
  );
}
function Regions() {
  const [region, setRegion] = useState("bilbao");
  const regionSelect = (
    <select
      className="region-select"
      aria-label="Rainfall region"
      value={region}
      onChange={(e) => setRegion(e.target.value)}
    >
      <option value="bilbao">Bilbao / Basque Country</option>
      <option value="valencia">Valencia · experimental</option>
    </select>
  );
  return (
    <>
      {region === "bilbao" ? (
        <App regionSelect={regionSelect} />
      ) : (
        <main>
          <header>
            <a className="brand" href="/">
              zirimiri <small>drizzle, measured.</small>
            </a>
            {regionSelect}
          </header>
          <Valencia />
        </main>
      )}
    </>
  );
}
// Anonymous usage count, one per page load. Opening the page once with ?owner=1
// excludes this browser from then on; ?owner=0 includes it again.
try {
  const owner = new URLSearchParams(location.search).get("owner");
  if (owner === "1") localStorage.setItem("zirimiri.owner", "1");
  if (owner === "0") localStorage.removeItem("zirimiri.owner");
  if (!localStorage.getItem("zirimiri.owner"))
    fetch("/api/visit", { method: "POST", keepalive: true }).catch(() => {});
} catch {
  /* Counting is optional. */
}
createRoot(document.getElementById("root")!).render(<Regions />);
