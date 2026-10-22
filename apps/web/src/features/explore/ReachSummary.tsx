import { useApp } from "../../state/store.ts";
import { useTheme } from "../../ui/theme.ts";
import { rampCss } from "../../map/colors.ts";
import { minutesLabel, squareMiles } from "../../lib/format.ts";
import { CATEGORY_INFO, categoryColor } from "../places/categories.ts";
import { usePlaceStats } from "../places/usePlaceStats.ts";

const ESSENTIALS = ["grocery", "pharmacy", "health", "park", "school", "library"];
const SHORT_LABELS: Record<string, string> = { health: "Clinics" };

export function ReachSummary() {
  const cutoff = useApp((s) => s.cutoff);
  const field = useApp((s) => s.field);
  const mode = useApp((s) => s.mode);
  const status = useApp((s) => s.status);
  const transitLoading = useApp((s) => s.transitLoading);
  const theme = useTheme();
  const stats = usePlaceStats();
  const area = field ? interpolateArea(field.areas, cutoff) : null;
  const showingPreview = field && field.mode !== mode;

  return (
    <section className="section" aria-labelledby="reach-title">
      <h2 className="section-title" id="reach-title">Reachable within</h2>
      <div className="reach-card">
        <div className="reach-headline">
          <div className="reach-minutes num">
            {cutoff}
            <small>min</small>
          </div>
          <div className="reach-area">
            {area !== null ? (
              <>
                <strong className="num">{squareMiles(area)} sq mi</strong>
                of the city
              </>
            ) : (
              <span>Computing…</span>
            )}
          </div>
        </div>
        <input
          type="range"
          min={5}
          max={90}
          step={5}
          value={cutoff}
          aria-label="Travel time limit in minutes"
          aria-valuetext={`${cutoff} minutes`}
          style={{ width: "100%", marginTop: 6, ["--track" as string]: rampCss(theme) }}
          onChange={(e) => useApp.setState({ cutoff: Number(e.target.value) })}
        />
        <div className="legend" aria-hidden>
          <div className="legend-labels">
            <span>0</span>
            <span>{Math.round(cutoff / 2)} min</span>
            <span>{cutoff} min</span>
          </div>
        </div>
        {stats && (
          <div className="essentials" aria-label="Essential services within the time limit">
            {ESSENTIALS.map((id) => {
              const stat = stats.find((s) => s.id === id)!;
              const Icon = CATEGORY_INFO[id].icon;
              return (
                <div key={id} className={`essential${stat.count === 0 ? " none" : ""}`} title={Number.isFinite(stat.nearestSeconds) ? `Nearest: ${minutesLabel(stat.nearestSeconds)}` : undefined}>
                  <span className="icon-dot" style={{ background: categoryColor(id, theme === "dark") }}>
                    <Icon size={13} aria-hidden />
                  </span>
                  {SHORT_LABELS[id] ?? stat.label}
                  <strong className="num">{stat.count.toLocaleString("en-US")}</strong>
                </div>
              );
            })}
          </div>
        )}
        <div className="status-line" aria-live="polite">
          {(status === "computing" || transitLoading) && <span className="spinner" aria-hidden />}
          {transitLoading
            ? "Loading transit schedules — showing walking reach meanwhile"
            : status === "computing"
              ? "Updating…"
              : showingPreview
                ? null
                : field
                  ? `Computed on your device in ${Math.round(field.computeMs)} ms${field.timing === "typical" ? " · typical of 5 departures" : ""}`
                  : null}
        </div>
        {mode === "car" && <p className="note">Driving times are estimates from road types and typical NYC speeds by time of day, plus time to park. No live traffic; tolls not included.</p>}
      </div>
    </section>
  );
}

/** Area is computed at fixed cutoffs; interpolate for the slider value. */
function interpolateArea(areas: Record<number, number>, cutoff: number): number {
  const points = Object.entries(areas)
    .map(([k, v]) => [Number(k), v] as const)
    .sort((a, b) => a[0] - b[0]);
  if (areas[cutoff] !== undefined) return areas[cutoff];
  let previous: readonly [number, number] = [0, 0];
  for (const point of points) {
    if (point[0] >= cutoff) {
      const f = (cutoff - previous[0]) / (point[0] - previous[0]);
      // Area grows roughly with the square of the radius.
      return previous[1] + (point[1] - previous[1]) * f * f;
    }
    previous = point;
  }
  return previous[1];
}
