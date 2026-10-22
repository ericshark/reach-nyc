import { useApp } from "../../state/store.ts";
import { LegChips } from "./JourneyView.tsx";

/** Follows the pointer: the travel time to this exact spot and how you'd get there. */
export function HoverCard() {
  const hover = useApp((s) => s.hover);
  const journey = useApp((s) => s.hoverJourney);
  const cutoff = useApp((s) => s.cutoff);
  if (!hover || hover.minutes === null || window.matchMedia("(pointer: coarse)").matches) return null;
  const within = hover.minutes <= cutoff;
  return (
    <div className="hover-card" style={{ left: hover.x, top: hover.y }} role="status" aria-live="polite">
      <div className="hover-minutes num">
        {Math.max(1, Math.round(hover.minutes))} min
        <small>{within ? "from your starting point" : `beyond your ${cutoff}-min limit`}</small>
      </div>
      {journey && <LegChips journey={journey} />}
    </div>
  );
}
