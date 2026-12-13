import test from "node:test";
import assert from "node:assert/strict";
import { tables, inspectRun, detail } from "./skills/jev-explorer/review.ts";

test("reads HTML and ARIA grids as data without executing inline scripts", () => {
  const html = `<script>throw Error('never')</script><table><tr><th>Team</th><th>Score</th></tr><tr><td>Oakland</td><td>21</td></tr></table><div role="table"><div role="row"><div role="columnheader">Player</div></div><div role="row"><div role="gridcell">A &amp; B</div></div></div>`;
  assert.deepEqual(tables(html), [
    [
      ["Team", "Score"],
      ["Oakland", "21"],
    ],
    [["Player"], ["A & B"]],
  ]);
});
test("review is scoped to recorded numeric IDs and works without graph or decision files", async () => {
  const run = {
    goal: "Review",
    states: [
      {
        id: "001",
        title: "Score",
        url: "https://example.org/",
        path: [],
        viewport: "desktop",
        covered: [],
      },
    ],
    edges: [],
    stops: [],
    missed: [],
  };
  assert.equal(inspectRun(run).states[0].id, "001");
  await assert.rejects(detail(".", run, "../secret"), /Unknown capture/);
});
