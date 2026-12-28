import type { Message, Reaction } from "./types.ts";

export interface ReactionEvent {
  target: string;
  part?: number;
  /** Readers pass reactions from unknown people straight to the dataset instead. */
  by: string;
  at: number;
  kind: string;
  action: "add" | "remove";
}

/**
 * Turns a log of added and removed reactions into the ones still attached.
 * A new reaction replaces the person's earlier one. A removal only clears the
 * kind it names, because logs can record "change" as add-new then remove-old.
 * Events must be in the source's own order, which decides equal times.
 */
export function settleReactions(events: ReactionEvent[]): Reaction[] {
  const live = new Map<string, ReactionEvent>();
  const ordered = events.map((event, i) => ({ event, i }))
    .sort((a, b) => a.event.at - b.event.at || a.i - b.i);
  for (const { event } of ordered) {
    const key = JSON.stringify([event.target, event.part ?? 0, event.by]);
    if (event.action === "add") live.set(key, event);
    else if (live.get(key)?.kind === event.kind) live.delete(key);
  }
  return [...live.values()].map(({ target, part = 0, by, at }) => (
    { target, part, by, at, attribution: "explicit" }
  ));
}

/** One entry per message id, oldest first. Of several copies, the earliest wins, then one that names its author. */
export function onePerMessage(messages: Message[]): (Message & { copies: number })[] {
  const byId = new Map<string, Message & { copies: number }>();
  for (const message of messages) {
    const known = byId.get(message.id), copies = (known?.copies ?? 0) + 1;
    if (known && !(message.at < known.at ||
      (message.at === known.at && authorKey(message) < authorKey(known)))) {
      known.copies = copies;
    } else {
      byId.set(message.id, { ...message, copies });
    }
  }
  return [...byId.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

const authorKey = ({ author }: Message) => (author === null ? "1" : `0${author}`);
