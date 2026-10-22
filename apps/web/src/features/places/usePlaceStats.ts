import { useMemo } from "react";
import { useApp } from "../../state/store.ts";

export interface CategoryStat {
  id: string;
  label: string;
  essential: boolean;
  count: number;
  nearestSeconds: number;
  nearestIndex: number;
}

/** Per-category counts within the cutoff and the nearest place, from the current field. */
export function usePlaceStats(): CategoryStat[] | null {
  const field = useApp((s) => s.field);
  const places = useApp((s) => s.places);
  const cutoff = useApp((s) => s.cutoff);
  return useMemo(() => {
    if (!field || !places) return null;
    const limit = cutoff * 60;
    const stats: CategoryStat[] = places.meta.categories.map((c) => ({ id: c.id, label: c.label, essential: c.essential, count: 0, nearestSeconds: Infinity, nearestIndex: -1 }));
    const seconds = field.placeSeconds;
    for (let i = 0; i < seconds.length; i++) {
      const t = seconds[i];
      const stat = stats[places.category[i]];
      if (t <= limit) stat.count++;
      if (t < stat.nearestSeconds) {
        stat.nearestSeconds = t;
        stat.nearestIndex = i;
      }
    }
    return stats;
  }, [field, places, cutoff]);
}
