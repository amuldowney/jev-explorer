import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile, rm, readdir } from "node:fs/promises";
import { output } from "./explorer.ts";
import { PNG } from "pngjs";
import { query } from "./skills/jev-explorer/review.ts";

test("legacy evidence: local search, read, tables, links, quality and diff are read-only", async (t) => {
  const a = await output(),
    b = await output();
  t.after(async () => {
    for (const dir of [a, b]) await rm(dir, { recursive: true });
  });
  for (const dir of [a, b]) {
    const folder = dir + "/captures/001";
    await mkdir(folder, { recursive: true });
    const state = {
      id: "001",
      viewport: "desktop",
      path: [],
      title: "Results",
      url: "https://example.org/",
      covered: [],
    };
    await writeFile(
      dir + "/manifest.json",
      JSON.stringify({
        goal: "Scores",
        states: [state],
        edges: [],
        stops: [],
        missed: [],
      }),
    );
    const png = new PNG({ width: 5, height: 5 });
    png.data.fill(255);
    png.data[0] = 0;
    await writeFile(folder + "/viewport.png", PNG.sync.write(png));
    await writeFile(folder + "/accessibility.yaml", 'heading "Pool A"');
    await writeFile(
      folder + "/rendered.html",
      `<main><h2>Pool A</h2><p>Oakland won ${dir === a ? "21" : "20"} to 16.</p><a href="/game">Match Report</a><table><tr><td>Oakland</td><td>21</td></tr></table></main>`,
    );
  }
  const run = async (...args: string[]) => JSON.stringify(await query(args));
  const before = await readdir(a + "/captures/001");
  assert.match(await run("search", a, "oakland"), /Oakland won/);
  assert.match(await run("read", a, "001", "--section", "Pool A"), /21 to 16/);
  assert.match(await run("tables", a, "001"), /Oakland/);
  assert.match(
    await run("links", a, "--matching", "report"),
    /example.org\/game/,
  );
  assert.match(await run("quality", a), /ready/);
  assert.match(await run("compare", a, b), /"changed":\[\{/);
  await assert.rejects(query(["rank", a, "who won?"]), /--send-to-jev/);
  await assert.rejects(
    query(["rank", a, "who won?", "--send-to-jev"]),
    /eligible/,
  );
  assert.deepEqual(await readdir(a + "/captures/001"), before);
  await writeFile(
    a + "/captures/001/accessibility.yaml",
    "Sign in to read for free",
  );
  assert.doesNotMatch(await run("read", a, "001"), /Oakland/);
  assert.doesNotMatch(await run("review", a, "001"), /Sign in to read/);
});

test("explicit legacy ranking can only use text corroborated by accessibility snapshots", async () => {
  const { legacyPassages } = await import("./skills/jev-explorer/review.ts");
  const paragraphs = [
    { heading: "Intro", text: "Oakland won 21-16." },
    { heading: "Secret", text: "Unseen result." },
  ];
  assert.deepEqual(
    legacyPassages(
      paragraphs,
      "- paragraph [ref=e8]: Oakland won 21-16.\n- /url: Unseen result.",
    ),
    [paragraphs[0]],
  );
});
