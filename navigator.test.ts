import test from "node:test";
import assert from "node:assert/strict";
import { question, select } from "./navigator.ts";

test("only offered IDs can advance, and no relevant path vetoes choice", () => {
  const actions = [
    {
      label: "link: Prices",
      href: "https://test/plans?token=secret",
      ref: "e3",
    },
  ];
  const q = question({
    goal: "Plans",
    objectives: ["Plans"],
    seen: [],
    path: [],
    actions,
    title: "Shop",
    snapshot: '- heading "Shop"\n  - /url: /?token=secret',
  });
  assert(!JSON.stringify(q).includes("secret"));
  assert.equal(select(actions, "a0", 0.95), actions[0]);
  assert.equal(select(actions, "a0", 0.04), undefined);
  assert.equal(select(actions, "a1", 1), undefined);
});
