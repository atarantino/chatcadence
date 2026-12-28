/** Calendar days as whole numbers since 1970-01-01, so daylight saving cannot shift them. */
const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

export function localDay(at: number, timeZone: string): number {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone, calendar: "gregory", numberingSystem: "latn",
      year: "numeric", month: "numeric", day: "numeric",
    });
    formatters.set(timeZone, formatter);
  }
  let year = 0, month = 0, day = 0;
  for (const part of formatter.formatToParts(at)) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
  }
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

export function parseDay(text: string): number {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== text) {
    throw new RangeError(`Not a calendar date: ${text}`);
  }
  return at / DAY_MS;
}

export const formatDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The first day of the week containing `day`. */
export function weekStartOf(day: number, weekStart: number): number {
  const weekday = (((day + 4) % 7) + 7) % 7; // Day 0 was a Thursday.
  return day - ((weekday - weekStart + 7) % 7);
}

/**
 * Turns a clock reading in `timeZone` into a moment. `clock` is the reading written as if it were UTC.
 * When clocks go back, one reading happens twice: the later one is used if the first would come before `after`.
 */
export function momentOf(clock: number, timeZone: string, after = -Infinity): number {
  const day = Math.floor(clock / DAY_MS), before = offsetOn(day - 1, timeZone), next = offsetOn(day + 2, timeZone);
  if (before === next) return clock - before;
  const real = [clock - before, clock - next].filter((at) => clockAt(at, timeZone) === clock).sort((a, b) => a - b);
  // A reading that was skipped when clocks went forward is taken as if they had not.
  return real.find((at) => at >= after) ?? real.at(-1) ?? clock - before;
}

const offsets = new Map<string, number>(), clocks = new Map<string, Intl.DateTimeFormat>();

function offsetOn(day: number, timeZone: string): number {
  const key = `${timeZone} ${day}`;
  if (!offsets.has(key)) offsets.set(key, clockAt(day * DAY_MS, timeZone) - day * DAY_MS);
  return offsets.get(key)!;
}

function clockAt(at: number, timeZone: string): number {
  if (!clocks.has(timeZone)) {
    clocks.set(timeZone, new Intl.DateTimeFormat("en-US", {
      timeZone, calendar: "gregory", numberingSystem: "latn", hourCycle: "h23",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
    }));
  }
  const p = Object.fromEntries(clocks.get(timeZone)!.formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(p["year"]!, p["month"]! - 1, p["day"], p["hour"], p["minute"], p["second"]);
}
