import { Link } from "react-router-dom";
import { useApp } from "../../state/store.ts";
import { longDate } from "../../lib/format.ts";

/** Always-visible provenance: which schedules and map data produced what you see. */
export function DataFooter() {
  const manifest = useApp((s) => s.manifest);
  const day = useApp((s) => s.day);
  if (!manifest) return null;
  const osm = manifest.sources.find((s) => s.id === "osm");
  const osmDate = osm?.lastModified ? new Date(osm.lastModified).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null;
  const excluded = manifest.feeds.filter((f) => f.status === "excluded");
  return (
    <footer className="data-footer">
      Published schedules for {longDate(manifest.serviceDates[day])}, not real-time
      {osmDate && <> · Streets & places from OpenStreetMap ({osmDate})</>}
      {excluded.length > 0 && <> · Not included: {excluded.map((f) => f.label.split(" (")[0]).join(", ")}</>} ·{" "}
      <Link to="/methodology">How Reach works</Link>
    </footer>
  );
}
