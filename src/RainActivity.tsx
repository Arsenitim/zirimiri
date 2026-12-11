import { useEffect, useMemo, useRef, useState } from "react";
import { activityHeight } from "../shared/activity";
import { STEP, type RainActivity } from "../shared/types";
import { formatTime } from "../shared/time";
const HEIGHT = 56;
const mmLabel = (n: number) =>
  n.toLocaleString("en-GB", { maximumFractionDigits: 2 });
export function RainActivityTrack({
  points,
  start,
  end,
  windowStart,
  windowEnd,
  eligible,
  onSelect,
}: {
  points: RainActivity[] | null;
  start: number;
  end: number;
  windowStart: number;
  windowEnd: number;
  eligible: number;
  onSelect: (end: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [width, setWidth] = useState(0);
  const [hovered, setHovered] = useState<RainActivity | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Matches the slider below: its thumb centre travels between 8px insets.
  const inner = Math.max(0, width - 16);
  const x = (at: number) => 8 + ((at - start) / (end - start)) * inner;
  const peak = useMemo(
    () => (points ?? []).reduce((m, p) => Math.max(m, p.totalMm), 0),
    [points],
  );
  const bandStart = x(Math.max(start, windowStart));
  // An interval ending at `point.end` is summed when it lies inside (windowStart, windowEnd].
  const summed = (point: RainActivity) =>
    point.end > windowStart && point.end <= windowEnd;
  const barWidth = Math.max(1.5, (inner * STEP) / (end - start));
  // Bars are too thin to aim at, so the pointer picks the nearest rainy interval.
  function nearest(clientX: number): RainActivity | null {
    const element = ref.current;
    if (!element || !points?.length) return null;
    const px = clientX - element.getBoundingClientRect().left;
    let best: RainActivity | null = null,
      distance = 10;
    for (const point of points) {
      const d = Math.abs(x(point.end) - px);
      if (d < distance) {
        best = point;
        distance = d;
      }
    }
    return best;
  }
  return (
    <div className="rain-activity" ref={ref}>
      <svg
        width="100%"
        height={HEIGHT}
        role="img"
        aria-label={
          points === null
            ? "Rain activity unavailable"
            : `${points.length} ten-minute intervals had recorded rain. Bar height shows the sum of measured amounts across stations on a square-root scale, relative to the peak of ${mmLabel(peak)} millimetres. Darker bars lie inside the currently summed window. A missing bar does not confirm dry weather.`
        }
        onPointerMove={(e) => setHovered(nearest(e.clientX))}
        onPointerLeave={() => setHovered(null)}
        onClick={(e) => {
          const point = nearest(e.clientX);
          if (point) onSelect(point.end);
        }}
      >
        <g aria-hidden="true">
          <rect
            className="activity-window"
            x={bandStart}
            y="0"
            width={Math.max(2, x(windowEnd) - bandStart)}
            height={HEIGHT}
            rx="2"
          />
          {points?.map((point) => {
            const h = activityHeight(point.totalMm, peak, HEIGHT);
            return (
              <rect
                className={`activity-bar ${summed(point) ? "summed" : ""} ${point === hovered ? "hovered" : ""}`}
                key={point.end}
                x={x(point.end) - barWidth / 2}
                y={(HEIGHT - h) / 2}
                width={barWidth}
                height={h}
                rx={Math.min(1, barWidth / 2)}
              />
            );
          })}
        </g>
      </svg>
      {hovered && (
        <div
          className="activity-tooltip"
          style={{
            left: Math.max(0, Math.min(width - 230, x(hovered.end) - 115)),
          }}
        >
          <strong>
            {formatTime(hovered.end - STEP)} → {formatTime(hovered.end)}
          </strong>
          <span>
            {mmLabel(hovered.totalMm)} mm summed across {hovered.wetStations}{" "}
            wet {hovered.wetStations === 1 ? "gauge" : "gauges"}
          </span>
          <span>
            {hovered.availableStations}/{eligible} gauges available · click to
            select
          </span>
        </div>
      )}
    </div>
  );
}
