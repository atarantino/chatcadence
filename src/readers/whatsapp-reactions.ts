/**
 * WhatsApp keeps reactions in a small binary record on the message they are for
 * (`ZRECEIPTINFO`, in Protocol Buffers form). WhatsApp does not document it. As worked out by
 * several open-source readers, field 7 holds the reactions:
 *
 *   1  someone's reaction: 2 = who (missing on some of your own), 3 = emoji, 4 = time
 *   2  your own reaction: 2 = emoji, 3 = time
 *
 * There is one entry per person. Taking a reaction back leaves the entry without an emoji.
 */
export interface StoredReaction {
  by: "owner" | "nobody" | { address: string };
  /** Milliseconds since the Unix epoch. */
  at: number;
  removed: boolean;
}

/** Anything damaged or without a sensible time is counted in `unreadable`, never guessed. */
export function storedReactions(record: unknown, before: number): { entries: StoredReaction[]; unreadable: number } {
  const entries: StoredReaction[] = [];
  let unreadable = 0;
  if (!(record instanceof Uint8Array)) return { entries, unreadable };
  const top = fields(record);
  if (!top) return { entries, unreadable: 1 };
  for (const block of top) {
    if (block.number !== 7) continue;
    const inside = block.bytes && fields(block.bytes);
    if (!inside) { unreadable++; continue; }
    for (const { number, bytes } of inside) {
      if (number !== 1 && number !== 2) continue;
      const entry = bytes && fields(bytes);
      if (!entry) { unreadable++; continue; }
      const mine = number === 2, get = (wanted: number) => entry.find((field) => field.number === wanted);
      const at = get(mine ? 3 : 4)?.value ?? 0, removed = !get(mine ? 2 : 3)?.bytes?.length;
      // A sent reaction can be ahead of `before` only when an earlier moment was asked for.
      if (at >= before && at < Date.now() + 86_400_000) continue;
      if (at < OLDEST || at >= before) {
        if (!removed) unreadable++;
        continue;
      }
      const who = mine ? undefined : get(2)?.bytes;
      entries.push({ at, removed, by: mine ? "owner" : who?.length ? { address: new TextDecoder().decode(who) } : "nobody" });
    }
  }
  return { entries, unreadable };
}

/** WhatsApp began in 2009. */
const OLDEST = Date.UTC(2009, 0, 1);

interface Field { number: number; value?: number; bytes?: Uint8Array }

/** The fields of one record, or null when it is damaged. */
function fields(data: Uint8Array): Field[] | null {
  const found: Field[] = [];
  let i = 0;
  const varint = (): number => {
    let value = 0;
    for (let shift = 0; shift < 10; shift++) {
      const byte = data[i++];
      if (byte === undefined) return NaN;
      value += (byte & 127) * 2 ** (7 * shift);
      if (byte < 128) return value;
    }
    return NaN;
  };
  while (i < data.length) {
    const key = varint(), number = Math.floor(key / 8), type = key % 8;
    if (!(number > 0)) return null;
    if (type === 0) {
      const value = varint();
      if (Number.isNaN(value)) return null;
      found.push({ number, value });
      continue;
    }
    const size = type === 2 ? varint() : type === 1 ? 8 : type === 5 ? 4 : NaN;
    if (!(size <= data.length - i)) return null;
    if (type === 2) found.push({ number, bytes: data.subarray(i, i + size) });
    i += size;
  }
  return found;
}
