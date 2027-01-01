import {
  analyze, labels, PARTS, scoreRecap, shares, WEIGHTS, type Dataset, type PersonStats, type Recap, type Weights,
} from "../engine/index.ts";
import { describeCard, drawCard } from "./card.ts";
import { callouts, cardModel, caveats, count, longDay, number, PART_NAMES, shortDay, standingsModel } from "./copy.ts";
import { palette, SCHEMES } from "./colors.ts";
import { ICONS } from "./icons.ts";
import { describeStandings, drawStandings } from "./standings.ts";

export interface Page {
  samples: { label: string; dataset: Dataset }[];
  view: { from: string; to: string; firstDay: string; lastDay: string; timeZone: string; weekStart: number; score?: boolean; weights?: Weights; showNames?: boolean; includeInferred?: boolean };
  title: string;
  /** A key of `ICONS`. */
  logo?: string;
  /** Shown in an empty name field, by person id. */
  hints?: Map<string, string>;
  /** Printed on the image to say where the numbers come from. */
  origin: string;
}

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => get<HTMLInputElement>(id);

/** Text always goes in as text, never as HTML: names come from other people. */
function el(tag: string, text = "", className = "", ...children: Node[]): HTMLElement {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  node.append(...children);
  return node;
}

type Column = { key: string; label: string; value: (p: PersonStats) => number | null; show?: (p: PersonStats) => string };
const COLUMNS: Column[] = [
  { key: "messages", label: "Messages", value: (p) => p.messages },
  { key: "turns", label: "Turns", value: (p) => p.turns },
  { key: "weeks", label: "Active weeks", value: (p) => p.activeWeeks },
  { key: "days", label: "Active days", value: (p) => p.activeDays },
  { key: "starts", label: "Starts", value: (p) => p.starts },
  { key: "answered", label: "Answered", value: (p) => p.answeredStarts },
  { key: "given", label: "Reactions given", value: (p) => p.reactionsGiven,
    show: (p) => `${number(p.reactionsGiven!)}${p.inferredGiven ? "*" : ""}` },
  { key: "received", label: "Reactions received", value: (p) => p.reactionsReceived,
    show: (p) => `${number(p.reactionsReceived!)}${p.inferredReceived ? "*" : ""}` },
];
let page: Page;
/** Names as edited on this page, by person id. */
const typed = new Map<string, string>();
let sort = { key: "messages", down: true };
let weights: Weights = { ...WEIGHTS };
let logo = "chat";
let colors = SCHEMES.get("mint")!;
let saveName = "chatcadence.png";

function render(): void {
  const dataset = page.samples[Number(get<HTMLSelectElement>("sample").value)]!.dataset;
  const from = input("from").value, to = input("to").value;
  const outside = !input("from").checkValidity() || !input("to").checkValidity(), bad = outside || to < from;
  get("error").textContent = outside
    ? `Choose days from ${longDay(page.view.firstDay)} to ${longDay(page.view.lastDay)}.`
    : bad ? "Choose a first day that is on or before the last day." : "";
  get("saved").textContent = "";
  get("results").hidden = bad;
  if (bad) return;

  const recap = analyze(dataset, {
    from, to, timeZone: page.view.timeZone, weekStart: Number(get<HTMLSelectElement>("week").value),
    includeInferred: input("inferred").checked,
  });
  input("inferred").disabled = !recap.reactionsAvailable;
  const people = dataset.people.map((p) => ({ ...p, name: typed.get(p.id) ?? p.name }));
  const names = labels(people, input("names").checked), showScore = input("score").checked;

  get("tiles").replaceChildren(...[
    [number(recap.totals.messages), "messages", `in ${count(recap.totals.turns, "turn")}`],
    [number(recap.totals.starts), "conversation starts",
      `${number(recap.people.reduce((n, p) => n + p.answeredStarts, 0))} got a reply`],
    [recap.totals.reactions === null ? "–" : number(recap.totals.reactions), "reactions",
      recap.totals.reactions === null ? "not in this source" : "still attached to messages"],
  ].map(([value, label, note]) => el("div", "", "tile", el("strong", value), el("span", label), el("small", note))));

  get("highlights").replaceChildren(...callouts(recap, names).map((c) =>
    el("li", "", "", el("span", c.title), el("strong", c.names.join(" & ")), el("small", c.detail))));
  get("notes").replaceChildren(...caveats(recap).map((note) => el("li", note)));

  renderPeople(recap, names);
  renderWeeks(recap, names);
  get("score-section").hidden = !showScore;
  if (showScore) renderScores(recap, names);
  const share = shares(recap, weights);
  for (const part of PARTS) get(`share-${part}`).textContent = share[part] === null ? "not in this source" : `${Math.round(share[part])}% of the score`;
  get("no-weight").hidden = PARTS.some((part) => share[part]);

  const words = { title: input("title").value, heading: input("heading").value, showScore, origin: page.origin, weights }, canvas = get<HTMLCanvasElement>("card");
  const standings = get<HTMLSelectElement>("style").value === "standings";
  get("logo-field").hidden = get("heading-field").hidden = !standings;
  if (standings) {
    const model = standingsModel(recap, names, words);
    drawStandings(canvas, model, logo, palette(colors));
    canvas.setAttribute("aria-label", describeStandings(model));
  } else {
    const card = cardModel(recap, names, words);
    drawCard(canvas, card, palette(colors));
    canvas.setAttribute("aria-label", describeCard(card));
  }
  saveName = `chatcadence${standings ? "-standings" : ""}-${from}-to-${to}.png`;
}

function renderPeople(recap: Recap, names: Map<string, string>): void {
  const columns = COLUMNS.filter((c) => recap.reactionsAvailable || (c.key !== "given" && c.key !== "received"));
  if (sort.key !== "name" && !columns.some((c) => c.key === sort.key)) sort = { key: "messages", down: true };
  const head = el("tr");
  for (const { key, label } of [{ key: "name", label: "Person" }, ...columns]) {
    const button = el("button", label), cell = el("th", "", "", button);
    button.setAttribute("type", "button");
    button.dataset.sort = key;
    cell.setAttribute("scope", "col");
    if (sort.key === key) cell.setAttribute("aria-sort", sort.down ? "descending" : "ascending");
    button.addEventListener("click", () => {
      sort = { key, down: sort.key === key ? !sort.down : key !== "name" };
      renderPeople(recap, names);
      document.querySelector<HTMLElement>(`[data-sort="${key}"]`)?.focus();
    });
    head.append(cell);
  }
  const by = columns.find((c) => c.key === sort.key), way = sort.down ? -1 : 1;
  const byName = (a: PersonStats, b: PersonStats) =>
    names.get(a.id)!.localeCompare(names.get(b.id)!, "en", { numeric: true });
  const rows = [...recap.people].sort((a, b) => by
    ? way * (by.value(a)! - by.value(b)!) || byName(a, b)
    : way * byName(a, b));
  get("people").replaceChildren(
    el("thead", "", "", head),
    el("tbody", "", "", ...rows.map((p) => el("tr", "", "",
      rowHead(names.get(p.id)!), ...columns.map((c) => el("td", c.show?.(p) ?? number(c.value(p)!)))))),
  );
  get("star").hidden = !recap.people.some((p) => p.inferredGiven || p.inferredReceived);
}

function renderWeeks(recap: Recap, names: Map<string, string>): void {
  const most = Math.max(1, ...recap.people.flatMap((p) => p.messagesByWeek));
  const head = el("tr", "", "", header("Person"), ...recap.weeks.map((week) => {
    const cell = header(shortDay(week.from));
    if (week.partial) cell.append(el("small", "partial"));
    return cell;
  }));
  get("weeks").replaceChildren(el("thead", "", "", head), el("tbody", "", "", ...recap.people.map((p) =>
    el("tr", "", "", rowHead(names.get(p.id)!), ...recap.weeks.map((_, i) => {
      const posts = p.messagesByWeek[i]!, given = p.reactionsByWeek[i]!;
      return posts
        ? el("td", number(posts), `heat${Math.ceil((posts / most) * 5)}`)
        : el("td", given ? "R" : "", given ? "reacted" : "");
    })))));
}

function renderScores(recap: Recap, names: Map<string, string>): void {
  const scores = scoreRecap(recap, weights), share = shares(recap, weights);
  const parts = PARTS.filter((part) => share[part] !== null);
  get("scores").replaceChildren(
    el("thead", "", "", el("tr", "", "", header("Person"), header("Score"), ...parts.map((part) => header(`${PART_NAMES[part]} (${Math.round(share[part]!)}%)`)))),
    el("tbody", "", "", ...scores.map((s) => el("tr", "", "",
      rowHead(names.get(s.id)!), el("td", s.score.toFixed(1), "total"),
      ...parts.map((part) => el("td", s.parts[part]!.toFixed(1)))))),
  );
}

function header(text: string): HTMLElement {
  const cell = el("th", text);
  cell.setAttribute("scope", "col");
  return cell;
}

function rowHead(name: string): HTMLElement {
  const cell = el("th", name);
  cell.setAttribute("scope", "row");
  return cell;
}

function save(): void {
  get<HTMLCanvasElement>("card").toBlob((blob) => {
    if (!blob) { get("saved").textContent = "The image could not be created."; return; }
    const link = document.createElement("a"), url = URL.createObjectURL(blob);
    link.href = url;
    link.download = saveName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    get("saved").textContent = `Saved ${saveName} to your downloads.`;
  }, "image/png");
}

/** One field per person. Edits stay on this page and are gone when it closes. */
function nameFields(): void {
  const everyone = new Map(page.samples.flatMap(({ dataset }) => dataset.people).map((p) => [p.id, p]));
  get("name-fields").replaceChildren(...[...everyone.values()].map((person, i) => {
    const field = document.createElement("input"), label = el("label", `Member ${i + 1}`);
    field.type = "text";
    field.maxLength = 40;
    field.autocomplete = "off";
    field.value = typed.get(person.id) ?? person.name;
    field.placeholder = page.hints?.get(person.id) ?? "";
    field.addEventListener("input", () => {
      typed.set(person.id, field.value);
      input("names").checked = true;
      render();
    });
    label.append(field);
    return label;
  }));
}

/** One number per part. Only their sizes relative to each other matter. */
function weightFields(): void {
  const fields = PARTS.map((part) => {
    const field = document.createElement("input"), label = el("label", PART_NAMES[part]), share = el("small");
    field.type = "number";
    field.min = "0";
    field.max = "100";
    field.step = "any";
    field.value = String(weights[part]);
    share.id = `share-${part}`;
    field.addEventListener("input", () => {
      weights = { ...weights, [part]: Math.min(100, Math.max(0, field.valueAsNumber || 0)) };
      input("score").checked = true;
      render();
    });
    label.append(field, share);
    return { part, field, label };
  });
  get("weight-fields").replaceChildren(...fields.map(({ label }) => label));
  get("reset-weights").onclick = () => {
    weights = { ...WEIGHTS };
    for (const { part, field } of fields) field.value = String(weights[part]);
    render();
  };
}

/** A grid of pictures to choose one from. */
function choices(
  id: string, options: { key: string; label: string; picture: Element }[], chosen: string, choose: (key: string) => void,
): void {
  const name = get(`${id.slice(0, -1)}-name`);
  get(id).replaceChildren(...options.map(({ key, label, picture }) => {
    const choice = document.createElement("input"), cell = el("label");
    choice.type = "radio";
    choice.name = id;
    choice.value = key;
    choice.checked = key === chosen;
    if (choice.checked) name.textContent = label;
    choice.setAttribute("aria-label", label);
    choice.addEventListener("input", () => {
      name.textContent = label;
      choose(key);
      render();
    });
    cell.title = label;
    cell.append(choice, picture);
    return cell;
  }));
}

function drawing(width: number, height: number, ...paths: { d: string; fill?: string }[]): SVGElement {
  const namespace = "http://www.w3.org/2000/svg", picture = document.createElementNS(namespace, "svg");
  picture.setAttribute("viewBox", `0 0 ${width} ${height}`);
  picture.setAttribute("aria-hidden", "true");
  for (const { d, fill } of paths) {
    const shape = document.createElementNS(namespace, "path");
    shape.setAttribute("d", d);
    if (fill) shape.setAttribute("fill", fill);
    picture.append(shape);
  }
  return picture;
}

function imagePickers(): void {
  choices("logos", [...ICONS].map(([key, { label, width, height, path }]) =>
    ({ key, label, picture: drawing(width, height, { d: path }) })), logo, (key) => { logo = key; });

  const pickers = { background: input("background"), main: input("main-color"), second: input("second") };
  const showCustom = (on: boolean) => { get("custom-colors").hidden = !on; get("custom-hint").hidden = !on; };
  const swatches = [...SCHEMES].map(([key, s]) => ({ key, label: s.label, picture: drawing(24, 24,
    { d: "M12 0a12 12 0 0 0 0 24z", fill: s.background }, { d: "M12 0a12 12 0 0 1 12 12H12z", fill: s.main },
    { d: "M12 24a12 12 0 0 0 12-12H12z", fill: s.second }) }));
  const pencil = drawing(24, 24, { d: "M3 17.2V21h3.8L17.9 9.9l-3.8-3.8zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.8 3.8z" });
  const choose = (key: string) => {
    // Custom starts from the scheme that was showing.
    const scheme = SCHEMES.get(key);
    if (scheme) colors = scheme;
    for (const part of ["background", "main", "second"] as const) pickers[part].value = colors[part];
    showCustom(!scheme);
  };
  choices("colors", [...swatches, { key: "custom", label: "Custom", picture: pencil }], "mint", choose);
  choose("mint");
  for (const part of ["background", "main", "second"] as const) {
    pickers[part].addEventListener("input", () => {
      colors = { ...colors, [part]: pickers[part].value };
      render();
    });
  }
}

let started = false;

/** Shows a chat. `keep` is for the same chat read another way: every choice stays. Otherwise only colors and logo do. */
export function start(config: Page, keep = false): void {
  page = config;
  if (!keep) typed.clear();
  const { view } = page, sample = get<HTMLSelectElement>("sample");
  sample.replaceChildren(...page.samples.map(({ label }, i) => new Option(label, String(i))));
  sample.closest("label")!.hidden = page.samples.length < 2;
  const inferred = page.samples.some(({ dataset }) => dataset.reactions?.some((r) => r.attribution === "inferred"));
  input("inferred").closest("label")!.hidden = !inferred;
  get("inferred-hint").hidden = !inferred;
  for (const id of ["from", "to"] as const) {
    input(id).min = view.firstDay;
    input(id).max = view.lastDay;
    input(id).value = view[id];
  }
  nameFields();
  if (!keep) choose(view, page.title);
  if (!started) {
    started = true;
    logo = page.logo ?? logo;
    imagePickers();
    get("controls").addEventListener("input", render);
    input("title").addEventListener("input", render);
    input("heading").addEventListener("input", render);
    get("style").addEventListener("input", render);
    get("save").addEventListener("click", save);
  }
  render();
}

function choose(view: Page["view"], title: string): void {
  get<HTMLSelectElement>("week").value = String(view.weekStart);
  input("names").checked = view.showNames ?? false;
  input("score").checked = view.score ?? false;
  input("inferred").checked = view.includeInferred ?? false;
  get<HTMLSelectElement>("style").value = view.score ? "standings" : "highlights";
  input("title").value = title;
  input("heading").value = "";
  weights = { ...(view.weights ?? WEIGHTS) };
  weightFields();
}
