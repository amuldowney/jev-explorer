#!/usr/bin/env -S node --experimental-strip-types
import { readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import type { Report } from "../../gallery.ts";
import { loadBundle, type Bundle } from "../../bundle.ts";
export { tables } from "../../evidence.ts";

type Run = Pick<Report, "goal" | "edges" | "stops" | "missed"> & {
  states: Pick<
    Report["states"][number],
    "id" | "url" | "title" | "viewport" | "path" | "covered"
  >[];
};
export function inspectRun(run: Run) {
  const { goal, missed, stops, states, edges } = run;
  return {
    goal,
    missed,
    stops: [...new Set(stops)],
    failedEdges: edges.filter((e) => e.error),
    states: states.map(({ id, url, title, viewport, path, covered }) => ({
      id,
      url,
      title,
      viewport,
      path,
      covered,
    })),
  };
}
function capture(dir: string, run: Run, id: string) {
  const state = run.states.find((x) => x.id === id);
  if (!state || !/^\d+$/.test(id)) throw Error(`Unknown capture: ${id}`);
  return { state, folder: join(dir, "captures", id) };
}
export async function detail(dir: string, run: Run, id: string) {
  const { state, folder } = capture(dir, run, id);
  const { quality } = await loadBundle(folder, state);
  const snapshot =
    quality.status === "ready"
      ? await readFile(join(folder, "accessibility.yaml"), "utf8")
      : "";
  return {
    state,
    folder,
    quality,
    edges: run.edges.filter((e) => e.from === id || e.to === id),
    snapshot: snapshot.slice(0, 3500),
    truncated: snapshot.length > 3500,
  };
}
async function manifest(root: string): Promise<Run> {
  return JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
}
async function* bundles(root: string, run: Run, id?: string) {
  for (const key of id ? [id] : run.states.map((s) => s.id)) {
    const { state, folder } = capture(root, run, key);
    yield { state, e: await loadBundle(folder, state) };
  }
}
async function fingerprints(root: string, run: Run) {
  const map = new Map<
    string,
    { id: string; url: string; viewport: string; hash: string; status: string }
  >();
  for await (const { state, e } of bundles(root, run)) {
    const { id, url, viewport, path } = state;
    const hash = createHash("sha256")
      .update(
        JSON.stringify([
          e.quality.status,
          e.content,
          e.sections,
          e.tables,
          e.links,
        ]),
      )
      .digest("hex");
    map.set(JSON.stringify([url, viewport, path]), {
      id,
      url,
      viewport,
      hash,
      status: e.quality.status,
    });
  }
  return map;
}
async function compare(root: string, run: Run, other: string) {
  const a = await fingerprints(root, run),
    b = await fingerprints(other, await manifest(other));
  const only = (left: typeof a, right: typeof b) =>
    [...left].filter(([key]) => !right.has(key)).map(([, value]) => value);
  const changed = [...a].flatMap(([key, before]) => {
    const after = b.get(key);
    return after && before.hash !== after.hash ? [{ before, after }] : [];
  });
  return {
    added: only(b, a),
    removed: only(a, b),
    changed,
    unchanged: [...a].filter(([k, v]) => b.get(k)?.hash === v.hash).length,
  };
}
function passages(e: Bundle) {
  const prose = e.sections.filter((s) => s.text.trim());
  if (!prose.length && e.content.text)
    prose.push({ heading: e.content.title, text: e.content.text });
  return prose.map((p) => ({ ...p, heading: p.heading || e.content.title }));
}
// Legacy HTML can include hidden or client-only text. A second, explicit opt-in
// requires each excerpt to occur in the recorded accessibility tree as well.
export function legacyPassages(
  items: { heading: string; text: string }[],
  snapshot: string,
) {
  const tree = snapshot
    .replace(/^.*\/url:.*$/gm, "")
    .replace(/ \[ref=(?:f\d+)?e\d+\]/g, "")
    .replace(/\s+/g, " ");
  return items.flatMap(({ heading, text }) =>
    text
      .split(/\n|(?<=[.!?])\s+/)
      .filter((s) => s.trim().length >= 12 && tree.includes(s))
      .map((text) => ({ heading, text })),
  );
}
export const commands = [
  "inspect",
  "review",
  "extract",
  "tables",
  "quality",
  "read",
  "links",
  "search",
  "compare",
  "rank",
];
export const usage = `inspect RUN | review RUN ID | read RUN ID [--section TEXT] | search RUN TEXT
links RUN [ID] [--matching TEXT] | tables RUN [ID] | extract RUN [ID] | quality RUN [ID]
compare RUN OTHER_RUN | rank RUN QUESTION --send-to-jev [--include-legacy]`;
export async function query(args: string[]) {
  const {
    values,
    positionals: [cmd, root, arg, extra],
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      section: { type: "string" },
      matching: { type: "string" },
      "send-to-jev": { type: "boolean" },
      "include-legacy": { type: "boolean" },
    },
  });
  if (
    !commands.includes(cmd) ||
    !root ||
    extra !== undefined ||
    (["review", "read", "search", "rank", "compare"].includes(cmd) &&
      !arg?.trim()) ||
    (cmd === "inspect" && arg !== undefined) ||
    (values.section !== undefined && cmd !== "read") ||
    (values.matching !== undefined && cmd !== "links") ||
    ((values["send-to-jev"] || values["include-legacy"]) && cmd !== "rank")
  )
    throw Error(usage);
  if (cmd === "rank" && !values["send-to-jev"])
    throw Error(
      "Requires --send-to-jev: sends bounded browser evidence to TypeSafe",
    );
  const dir = resolve(root),
    run = await manifest(dir);
  if (cmd === "inspect") return inspectRun(run);
  if (cmd === "review") return detail(dir, run, arg);
  if (cmd === "compare") return compare(dir, run, arg);
  const results: unknown[] = [],
    candidates: { id: string; url: string; heading: string; text: string }[] =
      [];
  const matches = (text: string, term = "") =>
    text.toLowerCase().includes(term.toLowerCase());
  for await (const { state, e } of bundles(
    dir,
    run,
    ["search", "rank"].includes(cmd) ? undefined : arg,
  )) {
    const { id, url } = state;
    const source = {
      id,
      url,
      viewport: state.viewport,
      provenance: e.quality.provenance,
      status: e.quality.status,
    };
    switch (cmd) {
      case "quality":
        results.push(e.quality);
        break;
      case "extract":
      case "tables":
        results.push({ ...source, data: e.tables });
        break;
      case "links":
        results.push({
          ...source,
          links: e.links.filter((l) =>
            matches(l.label + " " + l.href, values.matching),
          ),
        });
        break;
      case "read": {
        const sections = e.sections.filter((s) =>
          matches(s.heading, values.section),
        );
        return values.section !== undefined
          ? { ...source, sections }
          : { ...source, content: e.content, sections };
      }
      case "search": {
        const items = [
          ...passages(e),
          ...e.links.map((l) => ({
            heading: "Link",
            text: l.label + " " + l.href,
          })),
        ];
        for (const { heading, text } of items) {
          const i = text.toLowerCase().indexOf(arg.toLowerCase());
          if (i < 0 && !matches(heading, arg)) continue;
          results.push({
            ...source,
            heading,
            excerpt: text.slice(Math.max(0, i - 120), Math.max(i, 0) + 240),
          });
        }
        break;
      }
      case "rank":
        if (e.quality.status !== "ready") break;
        if (e.quality.provenance === "browser") {
          for (const p of passages(e)) candidates.push({ id, url, ...p });
        } else if (values["include-legacy"]) {
          const snapshot = await readFile(
            join(dir, "captures", id, "accessibility.yaml"),
            "utf8",
          );
          for (const p of legacyPassages(passages(e), snapshot))
            candidates.push({ id, url, ...p });
        }
        break;
    }
  }
  if (cmd === "rank") {
    if (!candidates.length)
      throw Error(
        "No eligible passages; gated or failed captures are excluded. Static runs require --include-legacy and accessible text.",
      );
    const { rank } = await import("../../ranking.ts");
    return rank(arg, candidates);
  }
  return results;
}
if (
  process.argv[1] &&
  (await realpath(process.argv[1])) === import.meta.filename
) {
  query(process.argv.slice(2))
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
