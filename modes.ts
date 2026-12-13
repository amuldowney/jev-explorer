export const strategies = {
  explore: "Prefer new screens and useful branches over repeated routes.",
  research:
    "Prioritize articles, primary sources and substantive sections. Stop when this source answers the question. Ignore menu, sign-in and self links.",
  data: "Prefer relevant data tables, record details, pagination and linked results over general navigation.",
  review:
    "Prioritize visually distinct layouts, tabs, menus and dialogs. Avoid equivalent links.",
};
export type Mode = keyof typeof strategies;
export function modeFor(value: string): Mode {
  if (!Object.hasOwn(strategies, value)) throw Error("Unknown mode: " + value);
  return value as Mode;
}

// Keep independent space for late headings, rows and prose. Options are sent separately.
export function summarize(snapshot: string, mode: Mode, goal: string) {
  const groups: {
    headings: string[];
    tables: string[];
    body: string[];
    controls: string[];
  } = { headings: [], tables: [], body: [], controls: [] };
  const tokens = new Set(goal.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []);
  const matches: string[] = [];
  const cleaned = snapshot
    .replace(/^.*\/url:.*$/gm, "")
    .replace(/ \[ref=(?:f\d+)?e\d+\]| \[cursor=pointer\]/g, "")
    .split("\n");
  for (const raw of cleaned) {
    const line = raw
      .trim()
      .replace(/^- /, "")
      .replace(/^'(.*)'(:?)$/, "$1$2");
    if (
      !line ||
      /^(generic|rowgroup|listitem|list|group|paragraph|row):?$/.test(line)
    )
      continue;
    const group = /^heading\b/.test(line)
      ? "headings"
      : /^(row|cell|columnheader|gridcell|table)\b/.test(line)
        ? "tables"
        : /^(link|button|menuitem|tab)\b/.test(line)
          ? "controls"
          : "body";
    groups[group].push(line);
    if (group !== "controls" && tokens.size && matches.length < 20) {
      const words = line.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [];
      const hit = words.find((w) => tokens.has(w));
      if (hit) {
        const start = Math.max(0, line.toLowerCase().indexOf(hit) - 90);
        matches.push(line.slice(start, start + 270));
      }
    }
  }
  const sizes = {
    explore: [950, 1100, 1800, 800],
    research: [950, 550, 2900, 250],
    data: [800, 2700, 850, 300],
    review: [950, 700, 1350, 1650],
  }[mode];
  const sections = Object.entries(groups).map(
    ([name, lines], i) =>
      `${name}: ${[...new Set(lines)].join("\n").slice(0, sizes[i])}`,
  );
  return [...sections, `goal matches: ${[...new Set(matches)].join("\n")}`]
    .join("\n")
    .slice(0, 6000);
}
