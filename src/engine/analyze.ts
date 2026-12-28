import { formatDay, localDay, parseDay, weekStartOf } from "./days.ts";
import { onePerMessage } from "./settle.ts";
import type { Dataset, Message, Options, PersonStats, Reaction, Recap, Week } from "./types.ts";

/** Raise this whenever a change to docs/COUNTING.md can change a number. */
export const RULES_VERSION = 1;

export const DEFAULTS = {
  weekStart: 1, quietHours: 6, turnMinutes: 2, includeInferred: false,
} satisfies Partial<Options>;

export function analyze(
  dataset: Dataset,
  input: Pick<Options, "from" | "to" | "timeZone"> & Partial<Options>,
): Recap {
  const options: Options = { ...DEFAULTS, ...input };
  const first = parseDay(options.from), last = parseDay(options.to);
  if (last < first) throw new RangeError("The last day must be on or after the first day.");
  if (!Number.isInteger(options.weekStart) || options.weekStart < 0 || options.weekStart > 6) {
    throw new RangeError("weekStart must be a whole number from 0 (Sunday) to 6 (Saturday).");
  }
  if (!(options.quietHours > 0 && options.quietHours < Infinity) ||
    !(options.turnMinutes >= 0 && options.turnMinutes < Infinity)) {
    throw new RangeError("quietHours must be above 0 and turnMinutes cannot be negative.");
  }
  localDay(0, options.timeZone); // Throws on an unknown time zone, even for an empty chat.
  checkDataset(dataset);
  const quiet = options.quietHours * 3_600_000, turnGap = options.turnMinutes * 60_000;
  const inPeriod = (day: number) => day >= first && day <= last;

  const weekZero = weekStartOf(first, options.weekStart);
  const weekOf = (day: number) => Math.floor((day - weekZero) / 7);
  const weeks: Week[] = Array.from({ length: weekOf(last) + 1 }, (_, i) => {
    const start = weekZero + i * 7, end = start + 6;
    return {
      from: formatDay(Math.max(start, first)), to: formatDay(Math.min(end, last)),
      partial: start < first || end > last,
    };
  });

  const stats = new Map<string, PersonStats>();
  const activeDays = new Map<string, Set<number>>();
  const reactionsAvailable = dataset.reactions !== null;
  for (const { id } of dataset.people) {
    stats.set(id, {
      id, messages: 0, turns: 0, starts: 0, answeredStarts: 0,
      reactionsGiven: reactionsAvailable ? 0 : null,
      reactionsReceived: reactionsAvailable ? 0 : null,
      inferredGiven: 0, inferredReceived: 0, activeDays: 0, activeWeeks: 0,
      messagesByWeek: weeks.map(() => 0), reactionsByWeek: weeks.map(() => 0),
    });
    activeDays.set(id, new Set());
  }

  const messages = onePerMessage(dataset.messages)
    .map((message) => ({ ...message, day: localDay(message.at, options.timeZone) }));
  const byId = new Map(messages.map((message) => [message.id, message]));
  const quality = {
    duplicateMessages: 0, unknownAuthor: 0, inferredReactions: 0, unknownReactor: 0,
    unknownTarget: 0, targetOutsidePeriod: 0, selfReactions: 0,
  };

  // Every message is walked, not only those in the period, so that a conversation
  // crossing the edge of the period is judged with the history around it.
  messages.forEach((message, i) => {
    if (!inPeriod(message.day)) return;
    quality.duplicateMessages += message.copies - 1;
    if (message.author === null) { quality.unknownAuthor++; return; }
    const author = stats.get(message.author)!, previous = messages[i - 1];
    author.messages++;
    author.messagesByWeek[weekOf(message.day)]!++;
    activeDays.get(message.author)!.add(message.day);

    const continuesTurn = previous !== undefined && inPeriod(previous.day) &&
      previous.author === message.author && message.at - previous.at <= turnGap;
    if (!continuesTurn) author.turns++;

    if (previous && message.at - previous.at >= quiet) {
      author.starts++;
      if (wasAnswered(messages, i, quiet)) author.answeredStarts++;
    }
  });

  for (const reaction of onePerPerson(dataset.reactions ?? [])) {
    const day = localDay(reaction.at, options.timeZone);
    if (!inPeriod(day)) continue;
    const target = byId.get(reaction.target);
    if (target && !inPeriod(target.day)) { quality.targetOutsidePeriod++; continue; }
    if (!target || target.author === null) { quality.unknownTarget++; continue; }
    if (reaction.by === null) { quality.unknownReactor++; continue; }
    if (reaction.by === target.author) { quality.selfReactions++; continue; }
    if (reaction.attribution === "inferred") {
      quality.inferredReactions++;
      if (!options.includeInferred) continue;
    }
    const giver = stats.get(reaction.by)!, receiver = stats.get(target.author)!;
    giver.reactionsGiven!++;
    receiver.reactionsReceived!++;
    if (reaction.attribution === "inferred") {
      giver.inferredGiven++;
      receiver.inferredReceived++;
    }
    giver.reactionsByWeek[weekOf(day)]!++;
    activeDays.get(reaction.by)!.add(day);
  }

  const people = [...stats.values()];
  for (const each of people) {
    each.activeDays = activeDays.get(each.id)!.size;
    each.activeWeeks = weeks.filter(
      (_, i) => each.messagesByWeek[i]! + each.reactionsByWeek[i]! > 0,
    ).length;
  }
  const sum = (pick: (p: PersonStats) => number) => people.reduce((n, p) => n + pick(p), 0);
  const oldest = messages[0], newest = messages.at(-1);
  return {
    rulesVersion: RULES_VERSION, options, weeks, people,
    rosterComplete: dataset.rosterComplete, reactionsAvailable,
    totals: {
      messages: sum((p) => p.messages), turns: sum((p) => p.turns), starts: sum((p) => p.starts),
      reactions: reactionsAvailable ? sum((p) => p.reactionsGiven!) : null,
    },
    coverage: {
      earliest: oldest ? formatDay(oldest.day) : null,
      latest: newest ? formatDay(newest.day) : null,
      startsLate: !oldest || oldest.day > first,
    },
    quality,
  };
}

function checkDataset({ people, messages, reactions }: Dataset): void {
  const ids = new Set(people.map((p) => p.id));
  if (ids.size !== people.length) throw new RangeError("Someone is listed twice in people.");
  for (const { at } of [...messages, ...(reactions ?? [])]) {
    if (!Number.isFinite(at)) throw new RangeError("A message or reaction has no valid time.");
  }
  for (const id of [...messages.map((m) => m.author), ...(reactions ?? []).map((r) => r.by)]) {
    if (id !== null && !ids.has(id)) throw new RangeError("Someone in the chat is not listed in people.");
  }
}

/** Did anyone else post before the chat went quiet again? An unknown author proves nothing. */
function wasAnswered(messages: Message[], start: number, quiet: number): boolean {
  for (let i = start + 1; i < messages.length; i++) {
    if (messages[i]!.at - messages[i - 1]!.at >= quiet) return false;
    const { author } = messages[i]!;
    if (author !== null && author !== messages[start]!.author) return true;
  }
  return false;
}

/** One reaction per person per piece of a message: explicit beats inferred, then the latest wins. */
function onePerPerson(reactions: Reaction[]): Reaction[] {
  const unknown: Reaction[] = [], kept = new Map<string, Reaction>();
  for (const reaction of reactions) {
    if (reaction.by === null) { unknown.push(reaction); continue; }
    const key = JSON.stringify([reaction.target, reaction.part ?? 0, reaction.by]), other = kept.get(key);
    const better = !other || (reaction.attribution === other.attribution
      ? reaction.at >= other.at
      : reaction.attribution === "explicit");
    if (better) kept.set(key, reaction);
  }
  return [...kept.values(), ...unknown];
}
