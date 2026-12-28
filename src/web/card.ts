import type { Palette } from "./colors.ts";
import { number, type CardModel } from "./copy.ts";
import { context, fit as shrink, wrap } from "./text.ts";

/** Draws the share image: the highlights arrive as messages in a chat. */
const W = 1080, PAD = 72;
const WHITE = "#ffffff";
const FONT = '"Avenir Next", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
const font = (weight: number, size: number) => `${weight} ${size}px ${FONT}`;

export function drawCard(canvas: HTMLCanvasElement, card: CardModel, c: Palette): void {
  const ctx = context(canvas);
  const fit = (text: string, weight: number, size: number, width: number, least: number) =>
    shrink(ctx, text, (s) => font(weight, s), size, width, least);

  // Measure first: the height depends on the scores and notes.
  ctx.font = font(500, 26);
  const notes = card.notes.flatMap((note) => wrap(ctx, note, W - 2 * PAD));
  const WIDE = 800, inside = WIDE - 88;
  // People who tie share a line if it fits, and otherwise get one each.
  const bubbles = card.callouts.map((callout) => {
    const together = callout.names.join(" & ");
    ctx.font = font(700, 44);
    const lines = callout.names.length === 1 || ctx.measureText(together).width <= inside ? [together] : callout.names;
    return { ...callout, lines, height: 208 + (lines.length - 1) * 60 };
  });
  const bubblesHeight = bubbles.reduce((n, b) => n + b.height + 24, 0);
  const chartHeight = card.weeks.length > 1 ? 306 : 40;
  const scoreRows = card.scores ? Math.ceil(card.scores.length / 2) : 0;
  const scoreHeight = card.scores ? 84 + scoreRows * 58 : 0;
  const height = 272 + bubblesHeight + scoreHeight + chartHeight + notes.length * 36 + 96;
  canvas.width = W;
  canvas.height = height; // Also clears the canvas and resets its state.

  ctx.fillStyle = c.base;
  ctx.fillRect(0, 0, W, height);
  ctx.textBaseline = "alphabetic";
  const say = (text: string, x: number, y: number, color: string, align: CanvasTextAlign = "left") => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
  };

  say(fit(card.title, 700, 76, W - 2 * PAD, 48), PAD, 134, WHITE);
  say(fit(card.period, 500, 34, W - 2 * PAD, 24), PAD, 188, c.soft);
  say(fit(card.totals, 500, 34, W - 2 * PAD, 24), PAD, 234, c.soft);

  let y = 272;
  bubbles.forEach(({ title, lines, detail, height: tall }, i) => {
    const x = i % 2 ? W - PAD - WIDE : PAD, tail = i % 2 ? [44, 44, 10, 44] : [44, 44, 44, 10];
    ctx.fillStyle = i % 2 ? c.second : c.head;
    ctx.beginPath();
    ctx.roundRect(x, y, WIDE, tall, tail);
    ctx.fill();
    ctx.font = font(600, 28);
    say(title, x + 44, y + 54, i % 2 ? WHITE : c.soft);
    lines.forEach((name, n) => {
      say(fit(name, 700, lines.length > 1 ? 50 : 62, inside, 36), x + 44, y + 122 + n * 60, WHITE);
    });
    say(fit(detail, 500, 32, inside, 24), x + 44, y + tall - 36, WHITE);
    y += tall + 24;
  });

  if (card.scores) {
    ctx.font = font(600, 28);
    say("Participation score, within this chat and period", PAD, y + 44, c.soft);
    const column = (W - 2 * PAD - 48) / 2;
    ctx.font = font(500, 32);
    const indent = Math.max(52, ctx.measureText(String(card.scores.length)).width + 20);
    card.scores.forEach((row, i) => {
      const x = PAD + (i >= scoreRows ? column + 48 : 0), line = y + 104 + (i % scoreRows) * 58;
      ctx.font = font(500, 32);
      say(String(row.rank), x, line, c.soft);
      say(row.score, x + column, line, WHITE, "right");
      say(fit(row.name, 600, 32, column - indent - 108, 24), x + indent, line, WHITE);
    });
    y += scoreHeight;
  }

  if (card.weeks.length > 1) {
    const most = Math.max(1, ...card.weeks.map((w) => w.messages)), base = y + 226, slot = (W - 2 * PAD) / card.weeks.length;
    const gap = Math.min(10, slot * 0.25);
    ctx.font = font(600, 28);
    say(`Messages each week (busiest: ${number(Math.max(...card.weeks.map((w) => w.messages)))})`, PAD, y + 44, c.soft);
    card.weeks.forEach(({ messages: n }, i) => {
      const tall = n === 0 ? 3 : Math.max(8, (n / most) * 150), wide = Math.min(slot - gap, 96);
      ctx.fillStyle = n === 0 ? c.track : c.main;
      ctx.beginPath();
      ctx.roundRect(PAD + i * slot, base - tall, wide, tall, n === 0 ? 0 : [Math.min(8, wide / 2), Math.min(8, wide / 2), 0, 0]);
      ctx.fill();
    });
    ctx.font = font(500, 26);
    say(card.weeks[0]!.from, PAD, base + 38, c.soft);
    say(`Week of ${card.weeks.at(-1)!.from}`, W - PAD, base + 38, c.soft, "right");
  }
  y += chartHeight;

  ctx.font = font(500, 26);
  notes.forEach((line, i) => say(line, PAD, y + 24 + i * 36, c.soft));
  ctx.font = font(700, 28);
  say("ChatCadence", PAD, height - 44, WHITE);
}

/** The same content in words, for people who cannot see the image. */
export const describeCard = (card: CardModel): string => [
  `${card.title}, ${card.period}. ${card.totals}.`,
  ...card.callouts.map((c) => `${c.title}: ${c.names.join(" & ")}. ${c.detail}.`),
  ...(card.scores ? [`Scores: ${card.scores.map((s) => `${s.name} ${s.score}`).join(", ")}.`] : []),
  ...card.notes,
].join(" ");
