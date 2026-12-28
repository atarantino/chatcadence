/** Color schemes for the images. Three colors are chosen; the rest are worked out so text stays readable. */
export interface Scheme { label: string; background: string; main: string; second: string }

export const SCHEMES = new Map<string, Scheme>([
  ["mint", { label: "Mint", background: "#0b1f3a", main: "#68f3c8", second: "#2460ec" }],
  ["gold", { label: "Black and gold", background: "#17130c", main: "#ffc83d", second: "#946500" }],
  ["crimson", { label: "Crimson", background: "#2b0b14", main: "#ffd166", second: "#c8203f" }],
  ["orange", { label: "Orange", background: "#141418", main: "#ff8f45", second: "#5b6270" }],
  ["sunset", { label: "Sunset", background: "#2a1238", main: "#ff9e7a", second: "#c4307a" }],
  ["forest", { label: "Forest", background: "#0d2a1c", main: "#b8f25a", second: "#1f7a4a" }],
  ["ocean", { label: "Ocean", background: "#062a33", main: "#5fe0f0", second: "#0f7490" }],
  ["grape", { label: "Grape", background: "#1d1440", main: "#c9b0ff", second: "#6a45e0" }],
  ["gray", { label: "Gray", background: "#161616", main: "#d0d0d0", second: "#5c5c5c" }],
]);

export interface Palette {
  /** Dark background, and text on `main` and on light rows. */
  base: string;
  /** Slightly lighter than `base`. */
  panel: string;
  head: string;
  track: string;
  main: string;
  mainTrack: string;
  /** White text is readable on it. */
  second: string;
  /** Quieter text on `base` and `panel`. */
  soft: string;
  pale: string;
  row: string;
  /** Quieter text on `pale` and `row`. */
  muted: string;
  /** `second`, dark enough for text on `pale`. */
  label: string;
}

type Rgb = [number, number, number];
const WHITE = "#ffffff", BLACK = "#000000";
const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

function mix(from: string, to: string, amount: number): string {
  const a = parse(from), b = parse(to);
  return `#${a.map((n, i) => Math.round(n + (b[i]! - n) * amount).toString(16).padStart(2, "0")).join("")}`;
}

/** WCAG contrast ratio, from 1 to 21. */
export function contrast(one: string, two: string): number {
  const light = (hex: string) => {
    const [r, g, b] = parse(hex).map((n) => (n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [high, low] = [light(one), light(two)].sort((a, b) => b - a) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Moves a color toward black or white, only as far as needed to stand out from all of `others`. */
function readable(color: string, toward: string, least: number, ...others: string[]): string {
  let result = color;
  for (let step = 1; step <= 50 && others.some((other) => contrast(result, other) < least); step++) {
    result = mix(color, toward, step / 50);
  }
  return result;
}

export function palette({ background, main, second }: Omit<Scheme, "label">): Palette {
  const base = readable(background, BLACK, 13, WHITE);
  const panel = mix(base, WHITE, 0.08), head = mix(base, WHITE, 0.13);
  const pale = mix(WHITE, second, 0.1), row = mix(WHITE, second, 0.06);
  const bright = readable(main, WHITE, 5, base, head);
  return {
    base, panel, head, track: mix(base, WHITE, 0.25), main: bright, mainTrack: mix(bright, base, 0.3),
    second: readable(second, BLACK, 4.5, WHITE), soft: mix(base, WHITE, 0.74),
    pale, row, muted: readable(mix(base, WHITE, 0.4), BLACK, 4.5, pale, row), label: readable(second, BLACK, 4.5, pale),
  };
}
