import { parseDay, scoreRecap, highlights, PARTS, shares, usualWeights, type Highlight, type Part, type Recap, type Weights } from "../engine/index.ts";

/** All wording shared by the page and the image, so the two can never disagree. */
export const number = (n: number) => n.toLocaleString("en-US");
export const count = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

const dates = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const date = (day: string) => new Date(parseDay(day) * 86_400_000);
export const period = (from: string, to: string) => dates.formatRange(date(from), date(to));
export const longDay = (day: string) => dates.format(date(day));
const short = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export const shortDay = (day: string) => short.format(date(day));

export interface Callout { title: string; names: string[]; detail: string }

const TITLES: Record<Highlight["key"], string> = {
  starter: "Conversation starter", consistent: "Most consistent", hype: "Hype person",
};

/** Never empty: when nobody stands out, it says why. */
export function callouts(recap: Recap, labels: Map<string, string>): Callout[] {
  if (!recap.totals.messages) {
    return [{ title: "Highlights", names: ["All quiet"], detail: "No messages in this period" }];
  }
  const found = highlights(recap).map(({ key, ids, value, outOf }) => {
    const each = ids.length > 1 ? " each" : "";
    const first = recap.people.find((p) => p.id === ids[0])!;
    const times = value === 1 ? "once" : count(value, "time");
    const answered = ids.length === 1 ? first.answeredStarts : 0;
    const reply = !answered ? "" : value === 1 ? " and got a reply"
      : answered === value ? " and always got a reply" : `, and ${number(answered)} got a reply`;
    const detail = {
      starter: `Broke the silence ${times}${each}${reply}`,
      consistent: `Active in ${value} of ${count(outOf ?? 0, "week")}, on ${count(first.activeDays, "day")}${each}`,
      hype: `Gave ${count(value, "reaction")}${each}`,
    }[key];
    return { title: TITLES[key], names: ids.map((id) => labels.get(id)!), detail };
  });
  return found.length ? found
    : [{ title: "Highlights", names: ["Too close to call"], detail: "Nobody stood out in this period" }];
}

/** Caveats that travel with the numbers, on the page and on the image. */
export function caveats(recap: Recap): string[] {
  const { quality: q, coverage } = recap, notes: string[] = [];
  if (coverage.startsLate) {
    notes.push(coverage.earliest
      ? `History here begins ${longDay(coverage.earliest)}, so earlier activity is missing.`
      : "No messages were found on this device.");
  }
  if (coverage.latest && coverage.latest < recap.options.to) {
    notes.push(`The newest message here is from ${longDay(coverage.latest)}.`);
  }
  if (recap.weeks.length > 1) {
    const edges = [recap.weeks[0]!.partial && "first", recap.weeks.at(-1)!.partial && "last"].filter(Boolean);
    if (edges.length === 2) notes.push("The first and last weeks are only partly in this period.");
    else if (edges.length) notes.push(`The ${edges[0]} week is only partly in this period.`);
  }
  if (q.unknownAuthor) notes.push(`${count(q.unknownAuthor, "message")} from unknown people not counted.`);
  if (!recap.reactionsAvailable) notes.push("This source does not include reactions.");
  if (q.inferredReactions) {
    const some = count(q.inferredReactions, "reaction");
    const verb = q.inferredReactions === 1 ? "has" : "have";
    notes.push(`${some} ${verb} an inferred sender. ${recap.options.includeInferred ? "Included" : "Not counted"}.`);
  }
  if (q.unknownReactor) notes.push(`${count(q.unknownReactor, "reaction")} from unknown people not counted.`);
  if (!recap.rosterComplete) notes.push("Only people seen in the chat are listed.");
  return notes;
}

export interface CardModel {
  title: string;
  period: string;
  totals: string;
  callouts: Callout[];
  weeks: { from: string; messages: number }[];
  /** `null` unless the score was turned on. */
  scores: { rank: number; name: string; score: string }[] | null;
  notes: string[];
}

export function cardModel(
  recap: Recap, labels: Map<string, string>,
  { title, showScore, origin, weights }: { title: string; showScore: boolean; origin: string; weights: Weights },
): CardModel {
  const { messages, reactions } = recap.totals;
  return {
    title: title.trim() || "Group chat",
    period: period(recap.options.from, recap.options.to),
    totals: [
      count(messages, "message"),
      ...(reactions === null ? [] : [count(reactions, "reaction")]),
      count(recap.people.length, "person", "people"),
    ].join("  ·  "),
    callouts: callouts(recap, labels),
    weeks: recap.weeks.map(({ from }, i) => ({
      from: shortDay(from), messages: recap.people.reduce((n, p) => n + p.messagesByWeek[i]!, 0),
    })),
    scores: showScore
      ? scoreRecap(recap, weights).map((s) => ({ rank: s.rank, name: labels.get(s.id)!, score: s.score.toFixed(1) }))
      : null,
    notes: [origin, ...caveats(recap), ...(showScore && !usualWeights(weights) ? [weightsNote(recap, weights)] : [])],
  };
}

export interface StandingsModel {
  title: string;
  /** Heading above the names, such as Name, Player or Roommate. */
  heading: string;
  period: string;
  totals: string;
  /** Weights are percentages of the score. */
  columns: { label: string; weight: number }[];
  rows: { rank: number; name: string; cells: string[]; score: number }[];
  notes: string[];
}

const SHORT: Record<Part, string> = {
  messages: "Msgs", activeWeeks: "Weeks", starts: "Starts", reactionsGiven: "Given", reactionsReceived: "Received",
};
export const PART_NAMES: Record<Part, string> = {
  messages: "Messages", activeWeeks: "Active weeks", starts: "Starts",
  reactionsGiven: "Reactions given", reactionsReceived: "Reactions received",
};

/** Changed weights are always stated beside the scores they produced. */
export function weightsNote(recap: Recap, weights: Weights): string {
  const share = shares(recap, weights);
  const each = PARTS.filter((part) => share[part] !== null).map((part) => `${PART_NAMES[part].toLowerCase()} ${Math.round(share[part]!)}%`);
  return `Custom score weights: ${each.join(", ")}.`;
}

/** Bigger groups would make an image too tall to read or save. */
const MOST_ROWS = 40;

export function standingsModel(
  recap: Recap, labels: Map<string, string>, { title, heading = "", origin, weights }: { title: string; heading?: string; origin: string; weights: Weights },
): StandingsModel {
  const scores = scoreRecap(recap, weights), share = shares(recap, weights), { messages, reactions } = recap.totals;
  const parts = PARTS.filter((part) => share[part] !== null), weeks = recap.weeks.length;
  const people = new Map(recap.people.map((p) => [p.id, p])), more = scores.length - MOST_ROWS;
  return {
    title: title.trim() || "Group chat",
    heading: heading.trim() || "Name",
    period: period(recap.options.from, recap.options.to),
    totals: [
      count(weeks, "week"), count(messages, "message"), ...(reactions === null ? [] : [count(reactions, "reaction")]),
    ].join("  •  "),
    columns: parts.map((part) => ({ label: SHORT[part], weight: Math.round(share[part]!) })),
    rows: scores.slice(0, MOST_ROWS).map(({ id, rank, score }) => ({
      rank, name: labels.get(id)!, score, cells: parts.map((part) => number(people.get(id)![part] ?? 0)),
    })),
    notes: [
      ...(more > 0 ? [`And ${count(more, "more person", "more people")} not shown.`] : []),
      `An active week means posting${reactions === null ? "" : " or reacting"}. A start follows 6 hours of silence. ` +
        `Active weeks are scored out of ${weeks}. Other stats use the group high.`,
      [origin, ...caveats(recap)].join(" "),
    ],
  };
}
