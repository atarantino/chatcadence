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
