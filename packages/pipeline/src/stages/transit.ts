import { join } from "node:path";
import type { DayProfile, StreetGraph } from "@reach/engine";
import type { CityConfig } from "../city.ts";
import { fetchSource, type SourceRecord } from "../fetch.ts";
import { compileTransit, type FeedPlan, type TransitOutput } from "../gtfs/compile.ts";
import { chooseServiceDates } from "../gtfs/dates.ts";
import { activeServices, readFeedMeta, readFeedTimes, type Feed } from "../gtfs/feed.ts";

export interface FeedReport {
  id: string;
  label: string;
  license: string;
  url: string;
  status: "included" | "excluded";
  reason?: string;
  dates: Partial<Record<DayProfile, string>>;
  validThrough: string | null;
  source: SourceRecord;
}

export interface TransitStage {
  output: TransitOutput;
  feeds: FeedReport[];
  dates: Record<DayProfile, string>;
  notes: string[];
}

const iso = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

function lastServiceDate(feed: Feed): string | null {
  let last: string | null = null;
  for (const entry of feed.calendar.values()) if (!last || entry.end > last) last = entry.end;
  for (const dates of feed.exceptions.values())
    for (const [date, type] of dates) if (type === 1 && (!last || date > last)) last = date;
  return feed.feedEnd && (!last || feed.feedEnd < last) ? feed.feedEnd : last;
}

export async function buildTransit(
  city: CityConfig,
  graph: StreetGraph,
  cacheDir: string,
  today: string,
  offline: boolean,
  log: (m: string) => void,
): Promise<TransitStage> {
  const loaded: { config: CityConfig["feeds"][number]; feed: Feed; source: SourceRecord }[] = [];
  for (const config of city.feeds) {
    const source = await fetchSource(config.id, config.url, join(cacheDir, "gtfs", `${config.id}.zip`), { offline });
    loaded.push({ config, source, feed: readFeedMeta(config.id, source.file) });
  }

  const reports: FeedReport[] = [];
  const usable = loaded.filter(({ feed, config, source }) => {
    const validThrough = lastServiceDate(feed);
    if (validThrough && validThrough < today) {
      reports.push({
        id: config.id,
        label: config.label,
        license: config.license,
        url: config.url,
        status: "excluded",
        reason: `The published schedule expired on ${iso(validThrough)}.`,
        dates: {},
        validThrough: iso(validThrough),
        source,
      });
      log(`  ✗ ${config.label}: schedule expired ${iso(validThrough)} — excluded`);
      return false;
    }
    return true;
  });

  const plan = chooseServiceDates(
    usable.map((u) => u.feed),
    today,
    city.timezone,
  );
  log(`  representative dates: weekday ${iso(plan.dates.weekday)}, Saturday ${iso(plan.dates.saturday)}, Sunday ${iso(plan.dates.sunday)}`);
  for (const note of plan.notes) log(`  note: ${note}`);

  const plans: FeedPlan[] = [];
  for (const { config, feed, source } of usable) {
    const dates = plan.feedDates.get(feed.id) ?? {};
    const services = new Set<string>();
    for (const date of Object.values(dates)) {
      for (const s of activeServices(feed, date)) services.add(s);
      const d = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)) - 1));
      const previous = d.toISOString().slice(0, 10).replaceAll("-", "");
      for (const s of activeServices(feed, previous)) services.add(s);
    }
    readFeedTimes(feed, source.file, services);
    log(`  ✓ ${config.label}: ${feed.stopTimes.size.toLocaleString()} trips read`);
    plans.push({ feed, config, dates });
    const validThrough = lastServiceDate(feed);
    reports.push({
      id: config.id,
      label: config.label,
      license: config.license,
      url: config.url,
      status: Object.keys(dates).length ? "included" : "excluded",
      reason: Object.keys(dates).length ? undefined : "No service on or near the representative dates.",
      dates: Object.fromEntries(Object.entries(dates).map(([k, v]) => [k, iso(v)])),
      validThrough: validThrough ? iso(validThrough) : null,
      source,
    });
  }

  const output = compileTransit(plans, graph, log);
  return {
    output,
    feeds: reports.sort((a, b) => city.feeds.findIndex((f) => f.id === a.id) - city.feeds.findIndex((f) => f.id === b.id)),
    dates: plan.dates,
    notes: plan.notes,
  };
}
