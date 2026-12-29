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
  /** An unreadable address is "", so that it is never mistaken for a missing one. */
  by: "owner" | "nobody" | { address: string };
  /** Milliseconds since the Unix epoch, or null without a sensible time. */
  at: number | null;
  removed: boolean;
}

/** Every entry, however odd, because one without a sender only points to you if it is alone. `damaged` counts the rest. */
export function storedReactions(record: unknown): { entries: StoredReaction[]; damaged: number } {
  const entries: StoredReaction[] = [];
  let damaged = 0;
  if (!(record instanceof Uint8Array)) return { entries, damaged };
  const top = fields(record);
  if (!top) return { entries, damaged: 1 };
  for (const block of top) {
    if (block.number !== 7) continue;
    const inside = block.bytes && fields(block.bytes);
    if (!inside) { damaged++; continue; }
    for (const { number, bytes } of inside) {
      if (number !== 1 && number !== 2) continue;
      const entry = bytes && fields(bytes);
      if (!entry) { damaged++; continue; }
      const mine = number === 2, get = (wanted: number) => entry.find((field) => field.number === wanted);
      const time = get(mine ? 3 : 4)?.value ?? 0, who = get(2);
      entries.push({
        at: time >= OLDEST && time < Date.now() + 86_400_000 ? time : null,
        removed: !get(mine ? 2 : 3)?.bytes?.length,
        by: mine ? "owner" : !who || who.bytes?.length === 0 ? "nobody" : { address: new TextDecoder().decode(who.bytes) },
      });
    }
  }
  return { entries, damaged };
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
    if (!(number > 0 && number < 2 ** 29)) return null;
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
