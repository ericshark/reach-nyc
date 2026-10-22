import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useApp } from "../../state/store.ts";
import { Wordmark } from "../../ui/Wordmark.tsx";
import { longDate } from "../../lib/format.ts";
import { PARKING_MINUTES } from "@reach/engine";

export function Methodology() {
  const manifest = useApp((s) => s.manifest);
  return (
    <div className="page">
      <div className="page-inner">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Wordmark />
          <Link to={`/${window.location.search}`} className="chip">
            <ArrowLeft size={14} /> Back to the map
          </Link>
        </div>
        <h1>How Reach works</h1>
        <p className="lede">
          Reach computes travel times on your device from public street maps and published transit schedules. Nothing is drawn as a
          circle: every area comes from walking, cycling, driving or riding the actual network. This page lists what goes in, what's
          assumed, and what's missing.
        </p>

        <h2>The travel-time field</h2>
        <p>
          For a starting point, Reach finds the fastest time to every intersection in New York City (about 640,000 points on 940,000
          street segments). Walking, cycling and driving use a shortest-path search over OpenStreetMap streets that respects one-way
          streets, stairs, and where each mode is allowed. Transit uses RAPTOR, a schedule-based algorithm that rides real trips from
          the published timetable, including transfers and waits. Times are then spread a short distance (up to 120 m) off the street
          network so blocks fill in, and clipped to land inside the five boroughs.
        </p>

        <h2>Assumptions</h2>
        <div className="table-wrap">
          <table>
            <tbody>
              <tr><th>Walking</th><td>1.3 m/s (2.9 mph) by default, adjustable. Stairs count as 1.6× slower; step-free mode avoids them. No waits at crossings are modeled.</td></tr>
              <tr><th>Cycling</th><td>15 km/h (“Comfortable”) or 17 km/h (“Fastest”). Comfortable penalizes busy streets without bike lanes so routes favor greenways and protected lanes; travel times stay real. No riding on sidewalks; pushing the bike is allowed. One minute is added to unlock and park. Hills are not modeled.</td></tr>
              <tr><th>Transit</th><td>Walk up to 20 minutes to the first stop, up to 5 vehicles, 1 minute minimum to change vehicles, 1 minute of stairs at subway stations, 2 minutes at rail and ferry terminals. “Typical wait” takes the median over five departures in a 20-minute window, because the exact minute you leave matters.</td></tr>
              <tr><th>Driving</th><td>An estimate: speeds by road type and time of day based on typical New York speeds (Manhattan below 60th St is much slower), capped by posted limits, plus 2 minutes to get to the car and {PARKING_MINUTES[0]}–{PARKING_MINUTES[1]} minutes to park and walk depending on the area. No live or historical traffic, turn restrictions or tolls.</td></tr>
            </tbody>
          </table>
        </div>

        {manifest && (
          <>
            <h2>Transit schedules in this build</h2>
            <p>
              Representative days: weekday {longDate(manifest.serviceDates.weekday)}, Saturday {longDate(manifest.serviceDates.saturday)}, Sunday{" "}
              {longDate(manifest.serviceDates.sunday)}. These are published schedules, not real-time arrivals; planned service changes
              in later feeds and delays are not reflected.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Feed</th>
                    <th>Status</th>
                    <th>Valid through</th>
                  </tr>
                </thead>
                <tbody>
                  {manifest.feeds.map((feed) => (
                    <tr key={feed.id}>
                      <td>
                        {feed.label}
                        <div className="muted" style={{ fontSize: 12 }}>{feed.license}</div>
                      </td>
                      <td>
                        <span className={`status-badge ${feed.status}`}>{feed.status === "included" ? "Included" : "Excluded"}</span>
                        {feed.reason && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{feed.reason}</div>}
                      </td>
                      <td className="num">{feed.validThrough ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {manifest.notes.length > 0 && (
              <ul>
                {manifest.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}

            <h2>Places</h2>
            <p>
              {Object.values(manifest.placeCounts).reduce((a, b) => a + b, 0).toLocaleString("en-US")} places, each linked to the
              nearest street. Authoritative public datasets come first; OpenStreetMap fills in businesses such as restaurants, cafés and
              gyms, and duplicates found near the same spot are merged. Groceries come from New York State's licensed food store list:
              stores of 10,000 sq ft or more count as supermarkets and 4,000 sq ft or more as grocery stores, while smaller stores count as delis
              and bodegas. Parks are reached at their edge, not their center. OpenStreetMap coverage of businesses is good in New York
              but not complete, so counts are a floor, not a census.
            </p>

            <h2>Sources</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>License</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {manifest.sources.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <a href={s.url.split("?")[0]} target="_blank" rel="noopener noreferrer">{s.label}</a>
                      </td>
                      <td>{s.license}</td>
                      <td className="num">{s.lastModified ? new Date(s.lastModified).toLocaleDateString("en-US") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted" style={{ fontSize: 13 }}>
              Data build {manifest.version} ({new Date(manifest.builtAt).toLocaleString("en-US")}). Map tiles by OpenFreeMap. Address search by
              NYC Planning GeoSearch, with Photon (OpenStreetMap) as a fallback. Reach is not affiliated with or endorsed by the MTA or any
              agency named here.
            </p>
          </>
        )}

        <h2>Known gaps</h2>
        <ul>
          <li>Coverage is New York City's five boroughs. Areas in New Jersey, Westchester and Long Island are dimmed and not analyzed; trains still pass through them.</li>
          <li>NJ Transit and the Roosevelt Island Tram are not included. PATH is included only when its published schedule is current.</li>
          <li>Station entrances and elevators are approximated: a stop links to the nearest street and a fixed time is added for stairs.</li>
          <li>Step-free routing relies on the accessibility flags in the schedule data, which are incomplete for some stations.</li>
          <li>Travel times are computed in your browser and are never sent anywhere. Share links contain only the settings needed to recompute them.</li>
        </ul>
      </div>
    </div>
  );
}
