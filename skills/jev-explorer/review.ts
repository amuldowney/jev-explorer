#!/usr/bin/env -S node --experimental-strip-types
import { load } from "cheerio";
import { readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Report } from "../../gallery.ts";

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
export function tables(html: string) {
  const $ = load(html);
  $("script,style,template").remove();
  const roots = "table,[role=table],[role=grid],.ReactTable";
  const rows = "tr,[role=row]";
  return $(roots)
    .toArray()
    .filter((t) => !$(t).parents(roots).length)
    .map((t) =>
      $(t)
        .find(rows)
        .toArray()
        .filter((r) => !$(r).parents(rows).length)
        .map((r) =>
          $(r)
            .find(
              "td,th,[role=cell],[role=gridcell],[role=rowheader],[role=columnheader],.rt-td,.rt-th",
            )
            .toArray()
            .filter((cell) => $(cell).closest(rows)[0] === r)
            .map((cell) => $(cell).text().replace(/\s+/g, " ").trim()),
        )
        .filter((row) => row.length),
    )
    .filter((table) => table.length);
}
function capture(dir: string, run: Run, id: string) {
  const state = run.states.find((x) => x.id === id);
  if (!state || !/^\d+$/.test(id)) throw Error(`Unknown capture: ${id}`);
  return { state, folder: join(dir, "captures", id) };
}
export async function detail(dir: string, run: Run, id: string) {
  const { state, folder } = capture(dir, run, id);
  const snapshot = await readFile(join(folder, "accessibility.yaml"), "utf8");
  return {
    state,
    folder,
    edges: run.edges.filter((e) => e.from === id || e.to === id),
    snapshot: snapshot.slice(0, 3500),
    truncated: snapshot.length > 3500,
  };
}
async function main() {
  const [mode, root, id, extra] = process.argv.slice(2);
  if (
    !root ||
    extra ||
    !["inspect", "extract", "review"].includes(mode) ||
    (mode === "review" && !id) ||
    (mode === "inspect" && id)
  )
    throw Error(
      "Usage: review.ts inspect RUN | review RUN ID | extract RUN [ID]",
    );
  const dir = resolve(root);
  const run: Run = JSON.parse(
    await readFile(join(dir, "manifest.json"), "utf8"),
  );
  if (mode === "inspect") return inspectRun(run);
  if (mode === "review") return detail(dir, run, id);
  const results = [];
  for (const key of id ? [id] : run.states.map((s) => s.id)) {
    const { state, folder } = capture(dir, run, key);
    const data = tables(await readFile(join(folder, "rendered.html"), "utf8"));
    results.push({ id: key, url: state.url, data });
  }
  return results;
}
if (
  process.argv[1] &&
  (await realpath(process.argv[1])) === import.meta.filename
) {
  main()
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
