import type { Person } from "./types.ts";

/** Labels for display. Hidden names follow member-list order, so they never reveal rank. */
export function labels(people: Person[], showNames: boolean): Map<string, string> {
  const used = new Map<string, number>();
  return new Map(people.map((person, i) => {
    const name = person.name.trim();
    if (!showNames || !name) return [person.id, `Member ${i + 1}`];
    const count = (used.get(name) ?? 0) + 1;
    used.set(name, count);
    return [person.id, count === 1 ? name : `${name} (${count})`];
  }));
}
