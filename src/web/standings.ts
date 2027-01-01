import type { Palette } from "./colors.ts";
import type { StandingsModel } from "./copy.ts";
import { ICONS } from "./icons.ts";
import { context, fit, wrap } from "./text.ts";

/** Draws the standings image: everyone's counts, ranked by score. */
const W = 1440, PAD = 54, TOP = 334, HEAD = 154, ROW = 101, PANEL = 1178, MIDDLE = (PANEL + W) / 2;
const WHITE = "#ffffff";
const NARROW = '"Avenir Next Condensed", "Bahnschrift SemiCondensed", "Roboto Condensed", "Arial Narrow", system-ui, sans-serif';
const PLAIN = '"Avenir Next", "Segoe UI", system-ui, sans-serif';
const narrow = (weight: number, style = "") => (size: number) => `${style} ${weight} ${size}px ${NARROW}`.trim();
const plain = (size: number) => `500 ${size}px ${PLAIN}`;

export function drawStandings(canvas: HTMLCanvasElement, model: StandingsModel, logo: string, c: Palette): void {
  const ctx = context(canvas);
  ctx.font = plain(34);
  const credit = ["chat", "rat", "football"].includes(logo) ? [] : ["Icon by Font Awesome, CC BY 4.0, recolored."];
  const notes = [...model.notes, ...credit].flatMap((note) => wrap(ctx, note, W - 2 * PAD));
  const body = TOP + HEAD + model.rows.length * ROW, height = body + 62 + notes.length * 48 + 78;
  canvas.width = W;
  canvas.height = height; // Also clears the canvas and resets its state.

  const box = (color: string, x: number, y: number, w: number, h: number) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  const say = (text: string, x: number, y: number, color: string, align: CanvasTextAlign = "left") => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
  };

  box(c.base, 0, 0, W, height);
  decorate(ctx, logo, c);
  say(fit(ctx, model.title.toUpperCase(), narrow(700), 44, 880, 30), 60, 74, c.main);
  say(fit(ctx, "SOCIAL SCORE", narrow(900, "italic"), 168, 880, 80), 54, 232, WHITE);
  say(fit(ctx, model.totals, plain, 42, 880, 28), 60, 302, c.soft);

  box(c.pale, 0, TOP, PANEL, HEAD);
  box(c.head, PANEL, TOP, W - PANEL, HEAD);
  const at = model.columns.length > 3 ? [462, 611, 760, 915, 1070] : [620, 820, 1020];
  const nameWidth = at[0]! - 122 - 70;
  ctx.font = narrow(700)(40);
  say("#", 64, TOP + 97, c.muted, "center");
  say(fit(ctx, model.heading.toUpperCase(), narrow(900), 46, nameWidth, 30), 122, TOP + 98, c.base);
  model.columns.forEach(({ label, weight }, i) => {
    say(fit(ctx, label.toUpperCase(), narrow(800), 40, 142, 28), at[i]!, TOP + 91, c.base, "center");
    ctx.font = narrow(600)(36);
    say(`${weight}%`, at[i]!, TOP + 134, c.label, "center");
  });
  if (at.length > 3) {
    ctx.font = narrow(700)(32);
    say("REACTIONS", 992, TOP + 43, c.muted, "center");
    box(c.muted, 858, TOP + 30, 28, 2);
    box(c.muted, 1099, TOP + 30, 28, 2);
  }
  ctx.font = narrow(900)(48);
  say("SCORE", MIDDLE, TOP + 80, WHITE, "center");
  ctx.font = narrow(700)(32);
  say("OUT OF 100", MIDDLE, TOP + 128, c.main, "center");

  model.rows.forEach(({ rank, name, cells, score }, i) => {
    const y = TOP + HEAD + i * ROW, first = rank === 1 && score > 0;
    box(first ? c.main : i % 2 ? WHITE : c.row, 0, y, PANEL, ROW);
    box(first ? c.main : i % 2 ? c.panel : c.base, PANEL, y, W - PANEL, ROW);
    if (first) box(c.base, 0, y, 14, ROW);
    ctx.font = narrow(600)(rank > 99 ? 36 : 44);
    say(String(rank), 64, y + 67, first ? c.base : c.muted, "center");
    say(fit(ctx, name, narrow(800), 56, nameWidth, 38), 122, y + 70, c.base);
    cells.forEach((cell, n) => {
      say(fit(ctx, cell, narrow(600), 54, 134, 34), at[n]!, y + 70, cell === "0" && !first ? c.muted : c.base, "center");
    });
    ctx.font = narrow(900, "italic")(66);
    say(score.toFixed(1), MIDDLE, y + 67, first ? c.base : WHITE, "center");
    box(first ? c.mainTrack : c.track, MIDDLE - 81, y + 80, 162, 7);
    box(first ? c.base : c.main, MIDDLE - 81, y + 80, 1.62 * score, 7);
  });

  box(c.main, 0, body, W, 6);
  ctx.font = plain(34);
  notes.forEach((line, i) => say(line, PAD, body + 64 + i * 48, WHITE));
  ctx.font = narrow(700)(36);
  say(model.period.toUpperCase(), PAD, height - 40, c.main);
  say("CHAT RAT", W - PAD, height - 40, c.soft, "right");
}

/** Slanted stripes and faint lines behind the chosen logo. */
function decorate(ctx: CanvasRenderingContext2D, logo: string, c: Palette): void {
  const slant = (color: string, x: number, wide: number) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + 148, 0);
    ctx.lineTo(x + 148 + wide, 0);
    ctx.lineTo(x + wide, TOP);
    ctx.lineTo(x, TOP);
    ctx.fill();
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, TOP);
  ctx.clip();
  slant(c.panel, 942, 600);
  ctx.globalAlpha = 0.16;
  for (let x = 1090; x < W; x += 62) slant(c.soft, x, 2);
  ctx.globalAlpha = 1;
  slant(c.second, 952, 70);
  slant(c.second, 1042, 18);
  if (logo === "football") drawFootball(ctx, c);
  else drawBubble(ctx, logo, c);
  ctx.restore();
}

/** A speech bubble holding the chosen icon. */
function drawBubble(ctx: CanvasRenderingContext2D, logo: string, c: Palette): void {
  ctx.fillStyle = c.main;
  ctx.beginPath();
  ctx.roundRect(1130, 56, 250, 186, 56);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(1190, 226);
  ctx.lineTo(1180, 300);
  ctx.lineTo(1262, 232);
  ctx.fill();
  const { width, height, path } = ICONS.get(logo) ?? ICONS.get("chat")!, scale = Math.min(170 / width, 128 / height);
  ctx.translate(1255 - (width * scale) / 2, 149 - (height * scale) / 2);
  ctx.scale(scale, scale);
  ctx.fillStyle = c.base;
  ctx.fill(new Path2D(path));
}

/** A football with a speech bubble's tail. */
function drawFootball(ctx: CanvasRenderingContext2D, c: Palette): void {
  ctx.fillStyle = c.main;
  ctx.beginPath();
  ctx.moveTo(1204, 250);
  ctx.lineTo(1198, 318);
  ctx.lineTo(1256, 238);
  ctx.fill();
  ctx.translate(1228, 158);
  ctx.rotate(-Math.PI / 6);
  const ball = new Path2D("M-170 -22 C-100 -128 100 -128 170 -22 Q178 0 170 22 C100 128 -100 128 -170 22 Q-178 0 -170 -22 Z");
  ctx.fill(ball);
  ctx.save();
  ctx.clip(ball);
  ctx.strokeStyle = c.base;
  ctx.lineWidth = 24;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(side * 250, 0, 150, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = c.base;
  ctx.lineCap = "round";
  ctx.lineWidth = 11;
  ctx.beginPath();
  ctx.moveTo(-68, 0);
  ctx.lineTo(68, 0);
  for (const x of [-48, -24, 0, 24, 48]) {
    ctx.moveTo(x, -20);
    ctx.lineTo(x, 20);
  }
  ctx.stroke();
}

/** The same content in words, for people who cannot see the image. */
export const describeStandings = (model: StandingsModel): string => [
  `${model.title}, social score, ${model.period}. ${model.totals}.`,
  `Score weights: ${model.columns.map((c) => `${c.label} ${c.weight}%`).join(", ")}.`,
  ...model.rows.map((r) => `${r.rank}. ${r.name}: ${r.score.toFixed(1)}.`),
  ...model.notes,
].join(" ");
