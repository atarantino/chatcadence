import type { PersonStats, Recap } from "./types.ts";

export interface Highlight {
  key: "starter" | "consistent" | "hype";
  /** Everyone tied for first, in dataset order. */
  ids: string[];
  value: number;
  outOf: number | null;
}

/** With more people tied than this, or the whole group, nobody stands out and the highlight is dropped. */
const MAX_TIED = 3;

/** Positive callouts only. There is deliberately no "quietest" or "last place". */
export function highlights(recap: Recap): Highlight[] {
  const pick = (
    key: Highlight["key"], rank: (p: PersonStats) => number[], outOf: number | null = null,
  ): Highlight[] => {
    const compare = (a: PersonStats, b: PersonStats) => {
      const x = rank(a), y = rank(b);
      return x.reduce((d, n, i) => d || n - y[i]!, 0);
    };
    const best = recap.people.reduce<PersonStats | undefined>(
      (top, p) => (!top || compare(p, top) > 0 ? p : top), undefined,
    );
    const value = best ? rank(best)[0]! : 0;
    if (!best || value === 0) return [];
    const ids = recap.people.filter((p) => compare(p, best) === 0).map((p) => p.id);
    const everyone = ids.length > 1 && ids.length === recap.people.length;
    return everyone || ids.length > MAX_TIED ? [] : [{ key, ids, value, outOf }];
  };
  return [
    ...pick("starter", (p) => [p.starts]),
    ...pick("consistent", (p) => [p.activeWeeks, p.activeDays], recap.weeks.length),
    ...pick("hype", (p) => [p.reactionsGiven ?? 0]),
  ];
}
