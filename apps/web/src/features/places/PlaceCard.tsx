import { useEffect, useState } from "react";
import { Accessibility, ArrowLeft, Clock, Database, Globe, MapPin, Navigation, Phone, Ruler } from "lucide-react";
import type { Journey } from "@reach/engine";
import { engine } from "../../engine/client.ts";
import { useApp } from "../../state/store.ts";
import { useTheme } from "../../ui/theme.ts";
import { minutesLabel } from "../../lib/format.ts";
import { JourneySteps } from "../explore/JourneyView.tsx";
import { CATEGORY_INFO, categoryColor } from "./categories.ts";

/** Whether OSM opening hours say the place is open at the arrival time on the schedule date. */
async function openAt(hours: string, isoDate: string, secondsAfterMidnight: number): Promise<boolean | null> {
  try {
    const { default: OpeningHours } = await import("opening_hours");
    const [y, m, d] = isoDate.split("-").map(Number);
    const when = new Date(y, m - 1, d, 0, 0, 0);
    when.setSeconds(secondsAfterMidnight);
    return new OpeningHours(hours, { address: { country_code: "us", state: "New York" }, lat: 40.73, lon: -73.99 } as never).getState(when);
  } catch {
    return null;
  }
}

export function PlaceCard({ index }: { index: number }) {
  const places = useApp((s) => s.places)!;
  const details = useApp((s) => s.placeDetails);
  const field = useApp((s) => s.field);
  const departure = useApp((s) => s.departure);
  const day = useApp((s) => s.day);
  const manifest = useApp((s) => s.manifest);
  const theme = useTheme();
  const [journey, setJourney] = useState<Journey | null>(null);
  const [open, setOpen] = useState<boolean | null>(null);
  const category = places.meta.categories[places.category[index]];
  const Icon = CATEGORY_INFO[category.id].icon;
  const seconds = field?.placeSeconds[index] ?? Infinity;
  const hours = details?.hours[index] ?? "";

  useEffect(() => {
    let cancelled = false;
    void engine.journey(places.lon[index] / 1e6, places.lat[index] / 1e6).then((j) => !cancelled && setJourney(j));
    return () => {
      cancelled = true;
    };
  }, [index, places, field]);

  useEffect(() => {
    setOpen(null);
    if (!hours || !manifest || !Number.isFinite(seconds)) return;
    void openAt(hours, manifest.serviceDates[day], departure + seconds).then(setOpen);
  }, [hours, manifest, day, departure, seconds]);

  const website = details?.website[index];
  const flags = details?.flags[index] ?? 0;
  return (
    <article className="place-card" aria-label={details?.name[index] ?? "Selected place"}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button type="button" className="icon-button" onClick={() => useApp.setState({ selectedPlace: null })} aria-label="Back to the list">
          <ArrowLeft size={17} />
        </button>
        <span className="icon-dot" style={{ background: categoryColor(category.id, theme === "dark") }}>
          <Icon size={13} aria-hidden />
        </span>
        <span className="muted" style={{ fontSize: 12.5 }}>{places.meta.kinds[places.kind[index]]}</span>
        <span className="minutes-pill" style={{ marginLeft: "auto" }}>{minutesLabel(seconds)}</span>
      </div>
      <h3>{details?.name[index] ?? "Loading…"}</h3>
      {journey && <JourneySteps journey={journey} />}
      <div className="place-facts">
        {details?.address[index] && (
          <div>
            <MapPin size={14} aria-hidden />
            {details.address[index]}
          </div>
        )}
        {details?.detail[index] && (
          <div>
            <Ruler size={14} aria-hidden />
            {details.detail[index]}
          </div>
        )}
        {hours && (
          <div>
            <Clock size={14} aria-hidden />
            <span>
              {open === true && <strong>Open when you arrive · </strong>}
              {open === false && <strong style={{ color: "var(--danger)" }}>Likely closed when you arrive · </strong>}
              <span className="muted">{hours}</span>
            </span>
          </div>
        )}
        {flags & 1 ? (
          <div>
            <Accessibility size={14} aria-hidden /> Wheelchair accessible (per OpenStreetMap)
          </div>
        ) : null}
        {details?.phone[index] && (
          <div>
            <Phone size={14} aria-hidden />
            <a href={`tel:${details.phone[index]}`}>{details.phone[index]}</a>
          </div>
        )}
        {website && (
          <div>
            <Globe size={14} aria-hidden />
            <a href={website.startsWith("http") ? website : `https://${website}`} target="_blank" rel="noopener noreferrer">
              {website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
            </a>
          </div>
        )}
        <div>
          <Navigation size={14} aria-hidden />
          <button
            type="button"
            className="chip"
            onClick={() =>
              useApp.setState({
                origin: { lon: places.lon[index] / 1e6, lat: places.lat[index] / 1e6, label: details?.name[index] ?? "Selected place", detail: places.meta.kinds[places.kind[index]] },
                selectedPlace: null,
              })
            }
          >
            Explore from here
          </button>
        </div>
        <div className="muted" style={{ fontSize: 12 }}>
          <Database size={14} aria-hidden />
          Source: {details ? details.sources[details.source[index]] : "…"}
        </div>
      </div>
    </article>
  );
}
