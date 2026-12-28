/** Text helpers shared by the images. */
const letters = new Intl.Segmenter();

export function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the image.");
  return ctx;
}

/** Shrinks text to the width, then cuts it. Leaves the chosen font set. */
export function fit(
  ctx: CanvasRenderingContext2D, text: string, font: (size: number) => string, size: number, width: number, least: number,
): string {
  for (let s = size; s >= least; s -= 2) {
    ctx.font = font(s);
    if (ctx.measureText(text).width <= width) return text;
  }
  // Cut between whole characters, so accents and joined emoji stay intact.
  const kept = Array.from(letters.segment(text), (s) => s.segment);
  while (kept.length > 1 && ctx.measureText(`${kept.join("")}…`).width > width) kept.pop();
  return `${kept.join("").trimEnd()}…`;
}

/** Breaks text into lines, using the font already set. */
export function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(" ")) {
    const line = lines.at(-1);
    if (line !== undefined && ctx.measureText(`${line} ${word}`).width <= width) lines[lines.length - 1] = `${line} ${word}`;
    else lines.push(word);
  }
  return lines;
}
