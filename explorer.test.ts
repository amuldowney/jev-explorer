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
