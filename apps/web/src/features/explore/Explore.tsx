import { X } from "lucide-react";
import { MapView } from "../../map/MapView.tsx";
import { useApp } from "../../state/store.ts";
import { HoverCard } from "./HoverCard.tsx";
import { Panel } from "./Panel.tsx";

function Toast() {
  const notice = useApp((s) => s.notice);
  if (!notice) return null;
  return (
    <div className="toast" role="status">
      <span>{notice}</span>
      <button type="button" aria-label="Dismiss" onClick={() => useApp.setState({ notice: null })}>
        <X size={16} />
      </button>
    </div>
  );
}

function BootOverlay() {
  const status = useApp((s) => s.status);
  const error = useApp((s) => s.error);
  const field = useApp((s) => s.field);
  if (field && status !== "error") return null;
  return (
    <div className="boot" role="status" aria-live="polite">
      <div className="boot-inner">
        {status === "error" ? (
          <>
            <strong>Reach couldn't load New York City's data.</strong>
            <span className="muted" style={{ maxWidth: 360 }}>{error}</span>
            <button type="button" className="chip" onClick={() => window.location.reload()}>
              Try again
            </button>
          </>
        ) : (
          <>
            <strong style={{ fontSize: 17, letterSpacing: "-0.01em" }}>Mapping every street in New York City</strong>
            <span className="muted">Downloading streets and places to compute travel times on your device</span>
            <div className="boot-progress">
              <span />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function Explore() {
  return (
    <main className="app">
      <MapView />
      <Panel />
      <HoverCard />
      <Toast />
      <BootOverlay />
    </main>
  );
}
