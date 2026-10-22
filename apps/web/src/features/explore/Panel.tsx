import { useRef } from "react";
import { Link } from "react-router-dom";
import { Info, Share2 } from "lucide-react";
import { useApp } from "../../state/store.ts";
import { OriginSearch } from "../search/OriginSearch.tsx";
import { PlacesSection } from "../places/PlacesSection.tsx";
import { ModeSelector } from "./ModeSelector.tsx";
import { Preferences } from "./Preferences.tsx";
import { ReachSummary } from "./ReachSummary.tsx";
import { TimeControls } from "./TimeControls.tsx";
import { Wordmark } from "../../ui/Wordmark.tsx";
import { DataFooter } from "./DataFooter.tsx";

const ORDER = ["peek", "half", "full"] as const;

export function Panel() {
  const sheet = useApp((s) => s.sheet);
  const drag = useRef<{ y: number; start: (typeof ORDER)[number] } | null>(null);
  const dragged = useRef(false);

  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title: "Reach", text: "See how far you can get from here", url });
        return;
      }
      await navigator.clipboard.writeText(url);
      useApp.setState({ notice: "Link copied. Anyone opening it sees this exact view, computed from the same data." });
    } catch {
      // The user dismissed the share sheet.
    }
  };

  return (
    <aside className="panel" data-sheet={sheet} aria-label="Explore controls">
      <button
        type="button"
        className="panel-handle"
        aria-label="Resize panel"
        onClick={() => {
          if (!dragged.current) useApp.setState({ sheet: ORDER[(ORDER.indexOf(sheet) + 1) % ORDER.length] });
          dragged.current = false;
        }}
        onPointerDown={(e) => {
          drag.current = { y: e.clientY, start: sheet };
          dragged.current = false;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerUp={(e) => {
          if (!drag.current) return;
          const delta = drag.current.y - e.clientY;
          const index = ORDER.indexOf(drag.current.start);
          if (Math.abs(delta) > 40) {
            dragged.current = true;
            useApp.setState({ sheet: ORDER[Math.max(0, Math.min(2, index + (delta > 0 ? 1 : -1)))] });
          }
          drag.current = null;
        }}
      >
        <span />
      </button>
      <header className="brand">
        <Wordmark />
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span className="city-chip">New York City</span>
          <button type="button" className="icon-button" onClick={() => void share()} aria-label="Share this view" title="Share this view">
            <Share2 size={17} />
          </button>
          <Link to="/methodology" className="icon-button" aria-label="Data and methodology" title="Data and methodology">
            <Info size={17} />
          </Link>
        </div>
      </header>
      <div className="panel-scroll">
        <section className="section">
          <OriginSearch />
          <div style={{ marginTop: 12 }}>
            <ModeSelector />
          </div>
        </section>
        <ReachSummary />
        <PlacesSection />
        <TimeControls />
        <Preferences />
      </div>
      <DataFooter />
    </aside>
  );
}
