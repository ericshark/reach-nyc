import type { DayProfile } from "@reach/engine";
import { useApp } from "../../state/store.ts";
import { clock, longDate } from "../../lib/format.ts";

const DAYS: { id: DayProfile; label: string }[] = [
  { id: "weekday", label: "Weekday" },
  { id: "saturday", label: "Saturday" },
  { id: "sunday", label: "Sunday" },
];

const PRESETS = [
  { label: "Morning rush", seconds: 8.5 * 3600 },
  { label: "Midday", seconds: 12.5 * 3600 },
  { label: "Evening", seconds: 18 * 3600 },
  { label: "Late night", seconds: 1 * 3600 },
];

export function TimeControls() {
  const day = useApp((s) => s.day);
  const departure = useApp((s) => s.departure);
  const mode = useApp((s) => s.mode);
  const timing = useApp((s) => s.timing);
  const manifest = useApp((s) => s.manifest);
  const timeMatters = mode === "transit" || mode === "car";
  return (
    <section className="section" aria-labelledby="when-title">
      <h2 className="section-title" id="when-title">
        Leaving
        {manifest && <span className="muted" style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}>schedules for {longDate(manifest.serviceDates[day])}</span>}
      </h2>
      <div className="segmented compact" role="group" aria-label="Day">
        {DAYS.map((d) => (
          <button key={d.id} type="button" aria-pressed={day === d.id} onClick={() => useApp.setState({ day: d.id })}>
            {d.label}
          </button>
        ))}
      </div>
      <div className="slider-row" style={{ marginTop: 10 }}>
        <input
          type="range"
          min={0}
          max={24 * 3600 - 15 * 60}
          step={5 * 60}
          value={departure}
          aria-label="Departure time"
          aria-valuetext={clock(departure)}
          onChange={(e) => useApp.setState({ departure: Number(e.target.value) })}
        />
        <span className="time-display num">{clock(departure)}</span>
      </div>
      <div className="chips" style={{ marginTop: 6 }}>
        {PRESETS.map((p) => (
          <button key={p.label} type="button" className="chip" aria-pressed={Math.abs(departure - p.seconds) < 60} onClick={() => useApp.setState({ departure: p.seconds })}>
            {p.label}
          </button>
        ))}
      </div>
      {mode === "transit" && (
        <div className="toggle-row">
          <span>
            Typical wait
            <span className="muted" style={{ display: "block", fontSize: 12 }}>
              {timing === "typical"
                ? `Median of 5 departures, ${clock(departure)}–${clock(departure + 16 * 60)}`
                : "Leaving at exactly this minute"}
            </span>
          </span>
          <button
            type="button"
            role="switch"
            className="switch"
            aria-checked={timing === "typical"}
            aria-label="Use typical travel time over a 20-minute window"
            onClick={() => useApp.setState({ timing: timing === "typical" ? "exact" : "typical" })}
          />
        </div>
      )}
      {!timeMatters && <p className="muted" style={{ margin: "8px 0 0", fontSize: 12.5 }}>Walking and cycling times don't depend on the time of day.</p>}
    </section>
  );
}
