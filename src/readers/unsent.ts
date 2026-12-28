/**
 * Messages records "unsent" for each part of a message in a small binary property list
 * (`message_summary_info`). `otr` lists the original parts and `rp` the withdrawn ones.
 * The same record can hold earlier versions of edited text, so only those two are decoded.
 */
export function whollyUnsent(info: Uint8Array): boolean {
  try {
    const list = new PropertyList(info);
    const original = list.entry("otr"), withdrawn = list.entry("rp");
    if (original === undefined || withdrawn === undefined) return false;
    const parts = list.keys(original), gone = new Set(list.numbers(withdrawn));
    return parts.length > 0 && parts.every((part) => gone.has(Number(part)));
  } catch {
    return false; // An unfamiliar record is treated as a normal message.
  }
}

class PropertyList {
  private readonly bytes: Uint8Array;
  private readonly offsetSize: number;
  private readonly refSize: number;
  private readonly top: number;
  private readonly table: number;

  constructor(bytes: Uint8Array) {
    if (bytes.length < 40 || String.fromCharCode(...bytes.subarray(0, 6)) !== "bplist") {
      throw new RangeError("Not a binary property list.");
    }
    this.bytes = bytes;
    const end = bytes.length;
    this.offsetSize = bytes[end - 26]!;
    this.refSize = bytes[end - 25]!;
    this.top = this.uint(end - 16, 8);
    this.table = this.uint(end - 8, 8);
  }

  /** Reference to the value stored under `key` in the top dictionary. */
  entry(key: string): number | undefined {
    const { start, size } = this.collection(this.top, 0xd);
    for (let i = 0; i < size; i++) {
      if (this.text(this.uint(start + i * this.refSize, this.refSize)) === key) {
        return this.uint(start + (size + i) * this.refSize, this.refSize);
      }
    }
    return undefined;
  }

  keys(ref: number): string[] {
    const { start, size } = this.collection(ref, 0xd);
    return Array.from({ length: size }, (_, i) => this.text(this.uint(start + i * this.refSize, this.refSize)));
  }

  numbers(ref: number): number[] {
    const { start, size } = this.collection(ref, 0xa);
    return Array.from({ length: size }, (_, i) => {
      const at = this.at(this.uint(start + i * this.refSize, this.refSize)), marker = this.byte(at);
      if (marker >> 4 !== 1) throw new RangeError("Expected a number.");
      return this.uint(at + 1, 1 << (marker & 15));
    });
  }

  private text(ref: number): string {
    const { start, size } = this.collection(ref, 0x5);
    return String.fromCharCode(...this.bytes.subarray(start, start + size));
  }

  private collection(ref: number, kind: number): { start: number; size: number } {
    const at = this.at(ref), marker = this.byte(at), low = marker & 15;
    if (marker >> 4 !== kind) throw new RangeError("Unexpected type.");
    if (low < 15) return { start: at + 1, size: low };
    const width = 1 << (this.byte(at + 1) & 15);
    return { start: at + 2 + width, size: this.uint(at + 2, width) };
  }

  private at = (ref: number): number => this.uint(this.table + ref * this.offsetSize, this.offsetSize);

  private byte(at: number): number {
    const value = this.bytes[at];
    if (value === undefined) throw new RangeError("The property list is cut short.");
    return value;
  }

  private uint(at: number, size: number): number {
    let value = 0;
    for (let i = 0; i < size; i++) value = value * 256 + this.byte(at + i);
    if (!Number.isSafeInteger(value)) throw new RangeError("Number out of range.");
    return value;
  }
}
