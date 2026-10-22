import { useApp } from "../../state/store.ts";
import { setThemePreference, useThemePreference } from "../../ui/theme.ts";

const SPEEDS = [
  { value: 1.0, label: "Relaxed" },
  { value: 1.3, label: "Average" },
  { value: 1.55, label: "Brisk" },
];

export function Preferences() {
  const settings = useApp((s) => s.settings);
  const mode = useApp((s) => s.mode);
  const theme = useThemePreference();
  const update = (patch: Partial<typeof settings>) => useApp.setState({ settings: { ...settings, ...patch } });
  return (
    <section className="section" aria-labelledby="prefs-title">
      <h2 className="section-title" id="prefs-title">Your travel</h2>
      <div className="toggle-row" style={{ marginTop: 0 }}>
        <span>Walking pace</span>
      </div>
      <div className="segmented compact" role="group" aria-label="Walking pace" style={{ marginTop: 6 }}>
        {SPEEDS.map((s) => (
          <button key={s.value} type="button" aria-pressed={Math.abs(settings.walkSpeed - s.value) < 0.01} onClick={() => update({ walkSpeed: s.value })}>
            {s.label}
            <span className="muted" style={{ fontSize: 11 }}>{(s.value * 2.237).toFixed(1)} mph</span>
          </button>
        ))}
      </div>
      {mode === "bike" && (
        <>
          <div className="toggle-row">
            <span>Cycling style</span>
          </div>
          <div className="segmented compact" role="group" aria-label="Cycling style" style={{ marginTop: 6 }}>
            <button type="button" aria-pressed={settings.bikeProfile === "comfortable"} onClick={() => update({ bikeProfile: "comfortable" })}>
              Comfortable
            </button>
            <button type="button" aria-pressed={settings.bikeProfile === "fast"} onClick={() => update({ bikeProfile: "fast" })}>
              Fastest
            </button>
          </div>
          <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>
            Comfortable prefers bike lanes and greenways and avoids busy streets without them.
          </p>
        </>
      )}
      <div className="toggle-row">
        <span>
          Step-free routes
          <span className="muted" style={{ display: "block", fontSize: 12 }}>Avoid stairs; use stations marked accessible in the schedule data</span>
        </span>
        <button type="button" role="switch" className="switch" aria-checked={settings.stepFree} aria-label="Step-free routes" onClick={() => update({ stepFree: !settings.stepFree })} />
      </div>
      <div className="toggle-row">
        <span>Appearance</span>
      </div>
      <div className="segmented compact" role="group" aria-label="Appearance" style={{ marginTop: 6 }}>
        {(["system", "light", "dark"] as const).map((t) => (
          <button key={t} type="button" aria-pressed={theme === t} onClick={() => setThemePreference(t)}>
            {t === "system" ? "Auto" : t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
    </section>
  );
}
