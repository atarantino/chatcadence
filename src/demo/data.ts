import type { Dataset, Message, Reaction } from "../engine/index.ts";

/** A made-up fantasy football league. Every person and event here is generated. Times are in UTC. */
export const DEMO_PERIOD = { from: "2026-09-08", to: "2026-11-30" };
export const DEMO_FIRST_DAY = "2026-08-24";
export const DEMO_TITLE = "Sunday Scaries / 2026";

interface Cast { name: string; talks: number; starts: number; reacts: number; joins?: number }
const CAST: Cast[] = [
  { name: "Marcus", talks: 9, starts: 3, reacts: 2 },
  { name: "Priya", talks: 7, starts: 8, reacts: 4 },
  { name: "Walt", talks: 0, starts: 0, reacts: 3 },
  { name: "Joy", talks: 5, starts: 2, reacts: 11 },
  { name: "Tomás", talks: 4, starts: 2, reacts: 3 },
  { name: "Lena", talks: 4, starts: 3, reacts: 4 },
  { name: "Dev", talks: 5, starts: 2, reacts: 3, joins: 7 }, // Takes over a team halfway.
  { name: "Hana", talks: 2, starts: 1, reacts: 5 },
  { name: "Nadia", talks: 6, starts: 4, reacts: 6 },
  { name: "Theo", talks: 1, starts: 0, reacts: 1 },
];
/** The person whose device this is. The source left them out of some of their own reactions. */
const OWNER = 5;
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export function demoDataset(): Dataset {
  let seed = 1847;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const between = (low: number, high: number) => low + random() * (high - low);
  const choose = (weight: (cast: Cast, i: number) => number): number => {
    const weights = CAST.map(weight);
    let left = random() * weights.reduce((a, b) => a + b, 0);
    return weights.findIndex((w) => (left -= w) < 0);
  };
  const id = (i: number) => `p${i}`;
  const messages: Message[] = [], reactions: Reaction[] = [];
  const begin = Date.UTC(2026, 7, 24);

  for (let day = 0; day < 99; day++) {
    const week = Math.floor(day / 7), here = (cast: Cast) => week >= (cast.joins ?? 0);
    const game = day % 7 === 6; // Sundays are loud. Mondays, Thursdays and waiver Wednesdays usually get some talk.
    const likely = [0.6, 0.2, 0.6, 0.6, 0.15, 0.2][day % 7]!;
    if (!game && random() > (week === 9 ? 0.15 : likely)) continue; // Week 9 is a quiet one.
    let at = begin + day * DAY + between(9, 19) * HOUR;
    const length = Math.round(game ? between(week === 9 ? 3 : 9, week === 9 ? 6 : 20) : between(1, 9));
    let author = -1;
    for (let i = 0; i < length; i++) {
      const again = i > 0 && random() < 0.25;
      if (!again) author = choose((c, n) => (here(c) && n !== author ? (i === 0 ? c.starts : c.talks) : 0));
      else at -= 2 * MIN; // Follow-ups come quickly.
      at = Math.max(at + between(3, 14) * MIN * (again ? 0.2 : 1), (messages.at(-1)?.at ?? 0) + 5_000);
      const message = { id: `m${messages.length}`, author: id(author), at: Math.round(at) };
      messages.push(message);
      const givers = new Set<number>();
      for (let n = Math.floor(between(0, 2.6)); n > 0; n--) {
        givers.add(choose((c, k) => (here(c) && k !== author ? c.reacts : 0)));
      }
      for (const giver of givers) {
        const when = Math.round(message.at + between(0.2, 90) * MIN);
        const hidden = giver === OWNER && random() < 0.6;
        reactions.push({ target: message.id, by: id(giver), at: when, attribution: hidden ? "inferred" : "explicit" });
      }
    }
  }
  return {
    people: CAST.map(({ name }, i) => ({ id: id(i), name })), rosterComplete: true, messages, reactions,
  };
}

/** The same chat as a text export would show it: no reactions, and silent members are unknown. */
export function demoExport(): Dataset {
  const full = demoDataset(), seen = new Set(full.messages.map((m) => m.author));
  return { ...full, people: full.people.filter((p) => seen.has(p.id)), rosterComplete: false, reactions: null };
}
