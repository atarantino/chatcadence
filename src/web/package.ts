import type { Dataset, Weights } from "../engine/index.ts";
import { onePerMessage } from "../engine/settle.ts";

/** What a saved report holds: labels, times and counts. No text, phone numbers, emails or real ids. */
export interface Package {
  version: 1;
  names: string[];
  rosterComplete: boolean;
  /** Author index (-1 when unknown) and time. */
  messages: [number, number][];
  /** Message index (negative when not found, one number per missing message), part, giver index (-1 when unknown), time, 1 when inferred. */
  reactions: [number, number, number, number, 0 | 1][] | null;
  view: { from: string; to: string; firstDay: string; lastDay: string; timeZone: string; weekStart: number; score?: boolean; weights?: Weights; showNames?: boolean; includeInferred?: boolean };
}

export function pack(dataset: Dataset, view: Package["view"]): Package {
  const who = new Map(dataset.people.map((person, i) => [person.id, i]));
  const index = (id: string | null) => (id === null ? -1 : who.get(id)!);
  // Settled exactly as when counting, so the page and the command line agree.
  const messages = onePerMessage(dataset.messages);
  const place = new Map(messages.map((message, i) => [message.id, i]));
  let missing = 0;
  const target = (id: string) => {
    if (!place.has(id)) place.set(id, --missing);
    return place.get(id)!;
  };
  return {
    version: 1, names: dataset.people.map((p) => p.name), rosterComplete: dataset.rosterComplete,
    messages: messages.map((m) => [index(m.author), m.at]),
    reactions: dataset.reactions && dataset.reactions.map((r) =>
      [target(r.target), r.part ?? 0, index(r.by), r.at, r.attribution === "inferred" ? 1 : 0]),
    view,
  };
}

export function unpack(saved: Package): Dataset {
  const person = (i: number) => (i < 0 ? null : `p${i}`);
  // Fixed width keeps messages sent at the same moment in their saved order.
  const message = (i: number) => `m${String(i).padStart(9, "0")}`;
  return {
    people: saved.names.map((name, i) => ({ id: `p${i}`, name })), rosterComplete: saved.rosterComplete,
    messages: saved.messages.map(([author, at], i) => ({ id: message(i), author: person(author), at })),
    reactions: saved.reactions && saved.reactions.map(([target, part, by, at, inferred]) => ({
      target: target < 0 ? `missing${target}` : message(target), part, by: person(by), at,
      attribution: inferred ? "inferred" : "explicit",
    })),
  };
}

/** Puts the data into the built page. `<` is escaped so a name can never end the data block. */
export const fillPage = (page: string, saved: Package): string =>
  page.replace("%DATA%", () => JSON.stringify(saved).replaceAll("<", "\\u003c"));
