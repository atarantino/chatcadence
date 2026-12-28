import type { PersonStats, Recap } from "./types.ts";

export const WEIGHTS = {
  messages: 35, activeWeeks: 30, starts: 20, reactionsGiven: 10, reactionsReceived: 5,
} as const;
export type Part = keyof typeof WEIGHTS;
export type Weights = Record<Part, number>;
export const PARTS = Object.keys(WEIGHTS) as Part[];

/**
 * Each part's share of the score, as percentages totalling 100. Weights only matter relative
 * to each other. `null` when the source has no data for that part; all 0 when nothing has weight.
 */
export function shares(recap: Recap, weights: Weights = WEIGHTS): Record<Part, number | null> {
  for (const part of PARTS) {
    if (!Number.isFinite(weights[part]) || weights[part] < 0) throw new RangeError("Score weights must be 0 or more.");
  }
  const measured = PARTS.filter(
    (part) => recap.reactionsAvailable || (part !== "reactionsGiven" && part !== "reactionsReceived"),
  );
  const total = measured.reduce((n, part) => n + weights[part], 0);
  return Object.fromEntries(PARTS.map((part) =>
    [part, !measured.includes(part) ? null : total === 0 ? 0 : (weights[part] * 100) / total])) as Record<Part, number | null>;
}

/** True when these weights give the usual shares, even if written as other numbers. */
export function usualWeights(weights: Weights): boolean {
  const total = PARTS.reduce((n, part) => n + weights[part], 0);
  return PARTS.every((part) => Math.abs((weights[part] * 100) / total - WEIGHTS[part]) < 1e-9);
}

export interface Score {
  id: string;
  /** 0 to 100, one decimal. Only comparable within one recap. */
  score: number;
  rank: number;
  /** Unrounded points. `null` when the source has no data for that part. */
  parts: Record<Part, number | null>;
}

export function scoreRecap(recap: Recap, weights: Weights = WEIGHTS): Score[] {
  const share = shares(recap, weights), measured = PARTS.filter((part) => share[part] !== null);
  const value = (person: PersonStats, part: Part) => person[part] ?? 0;
  const top = (part: Part) => part === "activeWeeks"
    ? recap.weeks.length
    : recap.people.reduce((most, person) => Math.max(most, value(person, part)), 0);
  const tops = new Map(measured.map((part) => [part, top(part)]));

  const scores = recap.people.map((person): Score => {
    const points = Object.fromEntries(PARTS.map((part) => {
      const most = tops.get(part);
      if (most === undefined) return [part, null];
      return [part, most === 0 ? 0 : (share[part]! * value(person, part)) / most];
    })) as Score["parts"];
    // The tiny nudge stops floating point from rounding an exact half down.
    const total = PARTS.reduce((n, part) => n + (points[part] ?? 0), 0);
    return { id: person.id, score: Math.round((total + 1e-9) * 10) / 10, rank: 0, parts: points };
  });
  scores.sort((a, b) => b.score - a.score);
  scores.forEach((each, i) => {
    const above = scores[i - 1];
    each.rank = above && above.score === each.score ? above.rank : i + 1;
  });
  return scores;
}
