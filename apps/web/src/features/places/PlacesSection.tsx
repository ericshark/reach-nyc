import { useMemo, useState } from "react";
import { useApp } from "../../state/store.ts";
import { useTheme } from "../../ui/theme.ts";
import { minutesLabel } from "../../lib/format.ts";
import { CATEGORY_INFO, categoryColor } from "./categories.ts";
import { usePlaceStats } from "./usePlaceStats.ts";
import { PlaceCard } from "./PlaceCard.tsx";

const PAGE = 30;

export function PlacesSection() {
  const field = useApp((s) => s.field);
  const places = useApp((s) => s.places);
  const details = useApp((s) => s.placeDetails);
  const categories = useApp((s) => s.categories);
  const cutoff = useApp((s) => s.cutoff);
  const selected = useApp((s) => s.selectedPlace);
  const theme = useTheme();
  const stats = usePlaceStats();
  const [shown, setShown] = useState(PAGE);

  const list = useMemo(() => {
    if (!field || !places) return [];
    const wanted = new Set(categories.map((id) => places.meta.categories.findIndex((c) => c.id === id)));
    const limit = cutoff * 60;
    const out: number[] = [];
    for (let i = 0; i < places.category.length; i++) {
      if (wanted.has(places.category[i]) && field.placeSeconds[i] <= limit) out.push(i);
    }
    return out.sort((a, b) => field.placeSeconds[a] - field.placeSeconds[b]);
  }, [field, places, categories, cutoff]);

  if (!places || !stats) return null;
  const toggle = (id: string) => {
    setShown(PAGE);
    useApp.setState({ categories: categories.includes(id) ? categories.filter((c) => c !== id) : [...categories, id] });
  };

  return (
    <section className="section" aria-labelledby="places-title">
      <h2 className="section-title" id="places-title">
        Places you can reach
        {categories.length > 0 && (
          <button type="button" onClick={() => useApp.setState({ categories: [] })}>
            Clear
          </button>
        )}
      </h2>
      {selected !== null && <PlaceCard index={selected} />}
      <div className="chips" role="group" aria-label="Place categories">
        {stats.map((stat) => {
          const Icon = CATEGORY_INFO[stat.id].icon;
          const on = categories.includes(stat.id);
          return (
            <button key={stat.id} type="button" className="chip" aria-pressed={on} onClick={() => toggle(stat.id)}>
              <span className="swatch" style={{ background: categoryColor(stat.id, theme === "dark") }} aria-hidden />
              <Icon size={13} aria-hidden />
              {stat.label}
              <span className="count">{stat.count.toLocaleString("en-US")}</span>
            </button>
          );
        })}
      </div>
      {categories.length === 0 ? (
        <p className="muted" style={{ marginTop: 12 }}>Choose categories to list places and show them on the map.</p>
      ) : list.length === 0 ? (
        <p className="muted" style={{ marginTop: 12 }}>
          None within {cutoff} minutes. Try a longer limit or another mode.
        </p>
      ) : (
        <>
          <ul className="place-list">
            {list.slice(0, shown).map((i) => {
              const category = places.meta.categories[places.category[i]];
              const Icon = CATEGORY_INFO[category.id].icon;
              return (
                <li key={i}>
                  <button type="button" className="place-row" aria-current={selected === i} onClick={() => useApp.setState({ selectedPlace: i })}>
                    <span className="icon-dot" style={{ background: categoryColor(category.id, theme === "dark") }}>
                      <Icon size={13} aria-hidden />
                    </span>
                    <span className="result-text">
                      <strong>{details?.name[i] ?? "…"}</strong>
                      <span>{[places.meta.kinds[places.kind[i]], details?.address[i]].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="minutes-pill">{minutesLabel(field!.placeSeconds[i])}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {list.length > shown && (
            <button type="button" className="chip" style={{ marginTop: 8 }} onClick={() => setShown(shown + PAGE * 2)}>
              Show more ({(list.length - shown).toLocaleString("en-US")} more)
            </button>
          )}
        </>
      )}
    </section>
  );
}
