import {once} from "node:events";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { fixture } from "./fixture.ts";
import { explore, output } from "./explorer.ts";

test("backtracks to siblings and deduplicates repeated catalog link", async (t) => {
  const site = await fixture();
  t.after(() => {
    site.close();
  });
  const dir = await output();
  t.after(() => rm(dir, { recursive: true }));
  const run = await explore(
    {
      url: site.url,
      goal: "Review studio",
      views: ["mobile"],
      limit: 5,
      seconds: 60,
      requests: 100,
      dir,
    },
    async ({ actions, snapshot }) => {
      const list = snapshot.includes("dialog")
        ? []
        : actions
            .filter(
              (x) => !x.label.includes("Menu") || !snapshot.includes("tab"),
            )
            .sort(
              (a, b) =>
                Number(b.label.includes("Shipping")) -
                Number(a.label.includes("Shipping")),
            );
      return {
        next: list[0],
        alternatives: list.slice(1),
        probabilities: {},
        value: 2,
        blocked: false,
        covered: [],
      };
    },
  );
  assert.equal(run.states.length, 5, JSON.stringify(run));
  assert.equal(run.states.filter((x) => x.title === "Catalog").length, 1);
  assert.equal(run.edges.filter((x) => x.to === "003").length, 2);
  for (const state of run.states) {
    for (const name of [
      "rendered.html",
      "accessibility.yaml",
      "metadata.json",
      "actions.json",
      "viewport.png",
      "full-page.png",
    ])
      assert(
        (await readFile(`${dir}/captures/${state.id}/${name}`)).length > 1,
      );
  }
  assert(run.states.some((x) => x.path.includes("tab: Shipping")));
});

test("partial capture survives judge failure and marks run incomplete", async (t) => {
  const site = await fixture();
  t.after(() => {
    site.close();
  });
  const dir = await output();
  t.after(() => rm(dir, { recursive: true }));
  const run = await explore(
    {
      url: site.url,
      goal: "Prints",
      views: ["desktop"],
      limit: 3,
      seconds: 5,
      requests: 20,
      dir,
    },
    async () => {
      throw Error("judge offline");
    },
  );
  assert.equal(run.failed, true);
  assert.match(run.stops[0], /judge offline/);
  assert.equal(run.states.length, 1);
});

test("slow Jev response cannot trigger an action after the time limit", async (t) => {
  const site = await fixture();
  t.after(() => {
    site.close();
  });
  const dir = await output();
  t.after(() => rm(dir, { recursive: true }));
  const run = await explore(
    {
      url: site.url,
      goal: "Prints",
      views: ["desktop"],
      limit: 3,
      seconds: 1,
      requests: 20,
      dir,
    },
    async ({ actions }) => {
      await new Promise((resolve) => setTimeout(resolve, 1050));
      return {
        next: actions[0],
        alternatives: [],
        probabilities: {},
        blocked: false,
        covered: [],
        value: 1,
      };
    },
  );
  assert.equal(run.edges.length, 0);
  assert.match(run.stops[0], /Time budget/);
});

test("data mode writes structured provenance and hides CSS-only private rows", async (t) => {
  const { createServer } = await import("node:http");
  const server = createServer((_, res) => {
    res.setHeader("content-type", "text/html");
    res.end(
      '<style>.private{display:none}</style><main><h1>Results</h1><p>Game notes</p><table><tr><td>Oakland</td></tr><tr class="private"><td>secret</td></tr></table></main>',
    );
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const dir = await output();
  t.after(() => rm(dir, { recursive: true }));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  let mode = "";
  const run = await explore(
    {
      url,
      goal: "Results",
      views: ["desktop"],
      limit: 1,
      seconds: 10,
      requests: 20,
      dir,
      mode: "data",
    },
    async (input) => {
      mode = input.mode ?? "";
      return {
        alternatives: [],
        probabilities: {},
        blocked: false,
        covered: ["Results"],
        value: 2,
      };
    },
  );
  assert.equal(mode, "data", JSON.stringify(run.stops));
  const folder = dir + "/captures/001/";
  for (const name of ["quality", "content", "sections", "tables", "links"])
    assert.doesNotMatch(
      await readFile(folder + name + ".json", "utf8"),
      /secret/,
    );
  assert.match(await readFile(folder + "tables.json", "utf8"), /Oakland/);
  const quality = JSON.parse(await readFile(folder + "quality.json", "utf8"));
  assert.equal(quality.source.id, "001");
  assert.equal(quality.provenance, "browser");
});
test("blank screens keep raw captures but never reach the model", async (t) => {
  const { createServer } = await import("node:http");
  const server = createServer((_, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<html><body></body></html>");
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const dir = await output();
  t.after(() => rm(dir, { recursive: true }));
  let calls = 0;
  const run = await explore(
    {
      url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`,
      goal: "Results",
      views: ["desktop"],
      limit: 1,
      seconds: 10,
      requests: 20,
      dir,
    },
    async () => {
      calls++;
      throw Error("Unexpected call");
    },
  );
  assert.equal(calls, 0);
  assert.equal(run.failed, true);
  assert.match(run.stops.join(" "), /blank/i);
});
