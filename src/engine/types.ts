/** What every reader produces. It has no field for message text, on purpose. */
export interface Dataset {
  /**
   * Everyone who appears in `messages` or `reactions`, once each. Readers merge a
   * person's phone numbers, emails and account ids into one id before this point.
   */
  people: Person[];
  /** True when `people` is the full member list, so silent members are included. */
  rosterComplete: boolean;
  messages: Message[];
  /** `null` means the source cannot supply reactions. An empty list means there were none. */
  reactions: Reaction[] | null;
}

export interface Person {
  id: string;
  name: string;
}

export interface Message {
  id: string;
  /** `null` when the source does not say who wrote it. It still breaks a silence. */
  author: string | null;
  /** Milliseconds since the Unix epoch. */
  at: number;
}

/** A reaction that is still attached to a message. See `settleReactions` for add/remove logs. */
export interface Reaction {
  target: string;
  /** Which piece of a message with several, such as the second photo. */
  part?: number;
  /** `null` when the source does not say who reacted. */
  by: string | null;
  at: number;
  /** `inferred` means the reader deduced `by`; the source did not state it. */
  attribution: "explicit" | "inferred";
}

export interface Options {
  /** First and last local calendar days, both included, as YYYY-MM-DD. */
  from: string;
  to: string;
  /** IANA name, such as America/Los_Angeles. */
  timeZone: string;
  /** 0 is Sunday, 1 is Monday. */
  weekStart: number;
  /** A message after at least this much silence starts a conversation. */
  quietHours: number;
  /** Messages in a row from one person, each within this gap, are one turn. */
  turnMinutes: number;
  includeInferred: boolean;
}

export interface PersonStats {
  id: string;
  messages: number;
  turns: number;
  starts: number;
  answeredStarts: number;
  /** `null` when the source has no reaction data. */
  reactionsGiven: number | null;
  reactionsReceived: number | null;
  /** Part of `reactionsGiven` that was inferred. */
  inferredGiven: number;
  /** Part of `reactionsReceived` that was inferred. */
  inferredReceived: number;
  activeDays: number;
  activeWeeks: number;
  messagesByWeek: number[];
  reactionsByWeek: number[];
}

export interface Week {
  /** The part of the week inside the period, as YYYY-MM-DD. */
  from: string;
  to: string;
  partial: boolean;
}

export interface Recap {
  rulesVersion: number;
  options: Options;
  weeks: Week[];
  people: PersonStats[];
  rosterComplete: boolean;
  reactionsAvailable: boolean;
  totals: { messages: number; turns: number; starts: number; reactions: number | null };
  coverage: {
    /** Local days of the oldest and newest message in the whole dataset. */
    earliest: string | null;
    latest: string | null;
    /** History begins after the period does, so early activity may be missing. */
    startsLate: boolean;
  };
  /** Things seen in the period that were left out, or that need a caveat. */
  quality: {
    duplicateMessages: number;
    /** Messages with no known author. They are not in anyone's count or the totals. */
    unknownAuthor: number;
    /** Inferred reactions found, whether or not they were included. */
    inferredReactions: number;
    unknownReactor: number;
    /** The message, or who wrote it, is unknown. */
    unknownTarget: number;
    targetOutsidePeriod: number;
    selfReactions: number;
  };
}
