/** Reads single values out of a binary property list, without decoding the rest. */
export class PropertyList {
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
    for (const size of [this.offsetSize, this.refSize]) if (size < 1 || size > 8) throw new RangeError("Unexpected width.");
    this.top = this.uint(end - 16, 8);
    this.table = this.uint(end - 8, 8);
  }

  /** The plain text stored under `key`, if there is any. */
  string(key: string): string | undefined {
    const ref = this.entry(key);
    return ref !== undefined && this.byte(this.at(ref)) >> 4 === 5 ? this.text(ref) : undefined;
  }

  /** Reference to the value stored under `key` in the top dictionary. */
  entry(key: string): number | undefined {
    const { start, size } = this.collection(this.top, 0xd);
    for (let i = 0; i < size; i++) {
      const name = this.uint(start + i * this.refSize, this.refSize);
      if (this.byte(this.at(name)) >> 4 === 5 && this.text(name) === key) {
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
    return new TextDecoder("latin1").decode(this.bytes.subarray(start, start + size));
  }

  private collection(ref: number, kind: number): { start: number; size: number } {
    const at = this.at(ref), marker = this.byte(at), low = marker & 15;
    if (marker >> 4 !== kind) throw new RangeError("Unexpected type.");
    const width = low < 15 ? 0 : 1 << (this.byte(at + 1) & 15);
    const start = low < 15 ? at + 1 : at + 2 + width, size = low < 15 ? low : this.uint(at + 2, width);
    if (size > this.bytes.length - start) throw new RangeError("The property list is cut short.");
    return { start, size };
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
