import type { DayProfile } from "@reach/engine";
import { activeServices, weekday, type Feed } from "./feed.ts";

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));

function nthWeekday(year: number, month: number, weekdayIndex: number, n: number): string {
  // weekdayIndex: 0 = Monday … 6 = Sunday
  const first = utc(year, month, 1);
  const offset = (weekdayIndex - ((first.getUTCDay() + 6) % 7) + 7) % 7;
  return ymd(utc(year, month, 1 + offset + 7 * (n - 1)));
}

function lastWeekday(year: number, month: number, weekdayIndex: number): string {
  const last = utc(year, month + 1, 0);
  const offset = (((last.getUTCDay() + 6) % 7) - weekdayIndex + 7) % 7;
  return ymd(utc(year, month, last.getUTCDate() - offset));
}

/** US federal holidays and the day after Thanksgiving: transit runs special schedules. */
export function holidays(year: number): Set<string> {
  const thanksgiving = nthWeekday(year, 11, 3, 4);
  const dayAfter = ymd(new Date(Date.UTC(year, 10, Number(thanksgiving.slice(6)) + 1)));
  return new Set([
    `${year}0101`,
    nthWeekday(year, 1, 0, 3),
    nthWeekday(year, 2, 0, 3),
    lastWeekday(year, 5, 0),
    `${year}0619`,
    `${year}0704`,
    nthWeekday(year, 9, 0, 1),
    nthWeekday(year, 10, 0, 2),
    `${year}1111`,
    thanksgiving,
    dayAfter,
    `${year}1224`,
    `${year}1225`,
    `${year}1231`,
  ]);
}

/** True when the local UTC offset changes during the day (DST start or end). */
function isDstTransition(date: string, timezone: string): boolean {
  const offsetAt = (hour: number) => {
    const instant = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)), hour));
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "shortOffset" }).formatToParts(instant);
    return parts.find((p) => p.type === "timeZoneName")?.value;
  };
  return offsetAt(4) !== offsetAt(23);
}

function hasService(feed: Feed, date: string): boolean {
  const services = activeServices(feed, date);
  if (!services.size) return false;
  for (const trip of feed.trips.values()) if (services.has(trip.service)) return true;
  return false;
}

const DAY_WEEKDAYS: Record<DayProfile, number[]> = { weekday: [1, 2, 3], saturday: [5], sunday: [6] };

export interface DatePlan {
  dates: Record<DayProfile, string>;
  /** Per feed and day: the date used (may be a substitute), or null when it has no service. */
  feedDates: Map<string, Partial<Record<DayProfile, string>>>;
  notes: string[];
}

/**
 * Picks one representative date per day profile (a non-holiday Tue–Thu, a Saturday, a
 * Sunday) on which the most feeds run. Feeds without service that day use the nearest date
 * with the same weekday, which is recorded in the notes so the methodology can disclose it.
 */
export function chooseServiceDates(feeds: Feed[], today: string, timezone: string): DatePlan {
  const start = utc(Number(today.slice(0, 4)), Number(today.slice(4, 6)), Number(today.slice(6, 8)));
  const candidates: string[] = [];
  for (let i = 1; i <= 35; i++) candidates.push(ymd(new Date(start.getTime() + i * 86400000)));
  const holidaySet = new Set([...holidays(start.getUTCFullYear()), ...holidays(start.getUTCFullYear() + 1)]);
  const dates = {} as Record<DayProfile, string>;
  const notes: string[] = [];
  for (const day of Object.keys(DAY_WEEKDAYS) as DayProfile[]) {
    let best: string | null = null;
    let bestCount = -1;
    for (const date of candidates) {
      if (!DAY_WEEKDAYS[day].includes(weekday(date))) continue;
      if (holidaySet.has(date) || isDstTransition(date, timezone)) continue;
      const count = feeds.filter((f) => hasService(f, date)).length;
      if (count > bestCount) {
        best = date;
        bestCount = count;
      }
    }
    if (!best) throw new Error(`No candidate date for ${day}`);
    dates[day] = best;
  }

  const feedDates = new Map<string, Partial<Record<DayProfile, string>>>();
  for (const feed of feeds) {
    const chosen: Partial<Record<DayProfile, string>> = {};
    for (const day of Object.keys(dates) as DayProfile[]) {
      const target = dates[day];
      if (hasService(feed, target)) {
        chosen[day] = target;
        continue;
      }
      const base = utc(Number(target.slice(0, 4)), Number(target.slice(4, 6)), Number(target.slice(6, 8)));
      let substitute: string | null = null;
      for (let weeks = 1; weeks <= 5 && !substitute; weeks++) {
        for (const sign of [-1, 1]) {
          const candidate = ymd(new Date(base.getTime() + sign * weeks * 7 * 86400000));
          if (!holidaySet.has(candidate) && hasService(feed, candidate)) {
            substitute = candidate;
            break;
          }
        }
      }
      if (substitute) {
        chosen[day] = substitute;
        notes.push(`${feed.id}: no ${day} service published for ${target}; using ${substitute} instead.`);
      } else {
        notes.push(`${feed.id}: no ${day} service published near ${target}; excluded for ${day}.`);
      }
    }
    feedDates.set(feed.id, chosen);
  }
  return { dates, feedDates, notes };
}
