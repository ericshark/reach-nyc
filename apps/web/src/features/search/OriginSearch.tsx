import { useEffect, useId, useRef, useState } from "react";
import { Building2, Crosshair, Globe2, Landmark, LoaderCircle, MapPin, Search, TrainFront } from "lucide-react";
import { engine } from "../../engine/client.ts";
import { useApp } from "../../state/store.ts";
import { search, warmSearch, type SearchResult } from "./geocoder.ts";

const KIND_ICON = { neighborhood: Landmark, station: TrainFront, place: Building2, address: MapPin, elsewhere: Globe2 };

export function OriginSearch() {
  const origin = useApp((s) => s.origin);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [locating, setLocating] = useState(false);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing || text.trim().length < 2) {
      setResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const found = await search(text, controller.signal);
        setResults(found);
        setActive(0);
      } catch {
        // Aborted by a newer keystroke.
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [text, editing]);

  const choose = async (result: SearchResult) => {
    setEditing(false);
    setText("");
    setResults([]);
    inputRef.current?.blur();
    const located = await engine.locate(result.lon, result.lat);
    if (!located.covered) {
      useApp.setState({
        notice: `${result.label} is outside Reach's coverage. Reach currently covers New York City's five boroughs.`,
      });
      return;
    }
    useApp.setState({ origin: { lon: result.lon, lat: result.lat, label: result.label, detail: result.detail }, selectedPlace: null });
  };

  const locate = () => {
    if (!navigator.geolocation) {
      useApp.setState({ notice: "Your browser doesn't share location. Search for an address instead." });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        setLocating(false);
        const { longitude: lon, latitude: lat } = position.coords;
        const located = await engine.locate(lon, lat);
        if (!located.covered) {
          useApp.setState({ notice: "You appear to be outside New York City, which is the only city Reach covers so far." });
          return;
        }
        useApp.setState({ origin: { lon, lat, label: located.label ?? "Your location", detail: "Your location" }, selectedPlace: null });
      },
      (error) => {
        setLocating(false);
        useApp.setState({
          notice: error.code === error.PERMISSION_DENIED ? "Location permission was declined. Search for an address instead." : "Couldn't get your location right now.",
        });
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const open = editing && results.length > 0;
  return (
    <div className="search">
      <div className="search-field">
        {editing ? <Search size={17} className="muted" aria-hidden /> : <span className="origin-dot-icon" aria-hidden />}
        <input
          ref={inputRef}
          value={editing ? text : (origin?.label ?? "")}
          placeholder="Search an address, place or neighborhood"
          aria-label="Starting point"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          onFocus={() => {
            setEditing(true);
            warmSearch();
          }}
          onBlur={() => window.setTimeout(() => setEditing(false), 150)}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(results.length - 1, a + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === "Enter" && results[active]) {
              void choose(results[active]);
            } else if (e.key === "Escape") {
              setEditing(false);
              inputRef.current?.blur();
            }
          }}
        />
        {loading && <LoaderCircle size={16} className="muted spin" aria-label="Searching" />}
        <button className="icon-button" type="button" onClick={locate} aria-label="Use my location" title="Use my location">
          {locating ? <LoaderCircle size={17} className="spin" /> : <Crosshair size={17} />}
        </button>
      </div>
      {open && (
        <ul className="search-results" id={listId} role="listbox">
          {results.map((r, i) => {
            const Icon = KIND_ICON[r.kind];
            return (
              <li key={r.id}>
                <button
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void choose(r)}
                >
                  <Icon size={16} className="muted" aria-hidden />
                  <span className="result-text">
                    <strong>{r.label}</strong>
                    <span>{r.detail}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {origin?.detail && !editing && (
        <p className="origin-detail">
          <MapPin size={13} aria-hidden /> {origin.detail}
        </p>
      )}
    </div>
  );
}
