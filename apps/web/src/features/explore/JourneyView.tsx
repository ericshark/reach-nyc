import { Bike, CarFront, CircleParking, Clock3, DoorOpen, Footprints, Repeat } from "lucide-react";
import type { Journey, Leg, RouteInfo } from "@reach/engine";
import { clock, miles, minutesLabel } from "../../lib/format.ts";
import { useApp } from "../../state/store.ts";

export function RouteChip({ route }: { route: RouteInfo }) {
  return (
    <span className="route-chip" style={{ background: route.color, color: route.textColor }} title={`${route.shortName} · ${route.agency}`}>
      {route.shortName.length > 6 ? route.shortName.slice(0, 5) + "…" : route.shortName}
    </span>
  );
}

const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))}`;

/** Compact chip row: walk 4 · [A] 14 · walk 3. Legs under 30 s are folded away. */
export function LegChips({ journey }: { journey: Journey }) {
  const routes = useApp((s) => s.transitMeta?.routes);
  const shown = journey.legs.filter((l) => l.kind === "ride" || l.kind === "drive" || l.kind === "bike" || (l.kind === "walk" && l.seconds >= 30));
  return (
    <div className="legs">
      {shown.map((leg, i) => (
        <span key={i} style={{ display: "contents" }}>
          {i > 0 && <span className="leg-sep" aria-hidden>›</span>}
          <span className="leg">
            {leg.kind === "ride" && routes && leg.route !== undefined ? <RouteChip route={routes[leg.route]} /> : <LegIcon leg={leg} />}
            {minutes(leg.seconds)}
          </span>
        </span>
      ))}
    </div>
  );
}

function LegIcon({ leg }: { leg: Leg }) {
  const size = 14;
  switch (leg.kind) {
    case "bike":
      return <Bike size={size} aria-label="Bike" />;
    case "drive":
      return <CarFront size={size} aria-label="Drive" />;
    case "park":
      return <CircleParking size={size} aria-label="Park" />;
    case "wait":
      return <Clock3 size={size} aria-label="Wait" />;
    case "transfer":
      return <Repeat size={size} aria-label="Transfer" />;
    case "station":
      return <DoorOpen size={size} aria-label="Station" />;
    default:
      return <Footprints size={size} aria-label="Walk" />;
  }
}

function describe(leg: Leg, routes: RouteInfo[] | undefined): string {
  const streets = leg.streets?.filter((s) => s && !/^(sidewalk|crosswalk)$/i.test(s)).slice(0, 2).join(", ");
  switch (leg.kind) {
    case "walk":
      return `Walk ${leg.meters ? miles(leg.meters) : ""}${streets ? ` via ${streets}` : ""}${leg.to ? ` to ${leg.to}` : ""}`.trim();
    case "bike":
      return `Ride ${leg.meters ? miles(leg.meters) : ""}${streets ? ` via ${streets}` : ""}, then lock up`;
    case "drive":
      return `Drive ${leg.meters ? miles(leg.meters) : ""}${streets ? ` via ${streets}` : ""}`;
    case "park":
      return "Park and walk to the door (estimate)";
    case "wait":
      return `Wait at ${leg.from}`;
    case "station":
      return "Stairs and platform";
    case "transfer":
      return `Transfer from ${leg.from} to ${leg.to}`;
    case "ride": {
      const route = routes && leg.route !== undefined ? routes[leg.route] : null;
      return `${route ? `${route.shortName} ` : ""}${leg.headsign ? `toward ${leg.headsign}` : ""} · ${leg.from} → ${leg.to} (${leg.stops} stop${leg.stops === 1 ? "" : "s"})`;
    }
  }
}

/** Step-by-step explanation of a journey, for the place card and screen readers. */
export function JourneySteps({ journey }: { journey: Journey }) {
  const routes = useApp((s) => s.transitMeta?.routes);
  const steps = journey.legs.filter((l) => l.seconds >= 20 || l.kind === "ride");
  return (
    <ol className="journey-steps">
      {steps.map((leg, i) => (
        <li key={i}>
          <span>{leg.kind === "ride" && routes && leg.route !== undefined ? <RouteChip route={routes[leg.route]} /> : <LegIcon leg={leg} />}</span>
          <span>{describe(leg, routes)}</span>
          <span className="when">{leg.kind === "ride" && leg.departure !== undefined ? clock(leg.departure) : minutesLabel(leg.seconds)}</span>
        </li>
      ))}
    </ol>
  );
}
