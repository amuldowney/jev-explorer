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

test("research and data questions look beyond navigation and strip query strings", () => {
  const snapshot =
    '- link "site navigation"\n'.repeat(500) +
    '- heading "Inside the assignment" [level=2]\n- paragraph: Revise a draft with concrete examples\n- row "Results 21-16"\n- /url: /?token=secret';
  const common = {
    goal: "Find results",
    objectives: ["Results"],
    title: "Article",
    seen: [],
    path: [],
    actions: [],
    snapshot,
  };
  const research = question({ ...common, mode: "research" });
  assert.match(research.state.page, /Inside the assignment/);
  assert.match(research.state.page, /concrete examples/);
  assert.doesNotMatch(research.state.page, /secret/);
  assert(research.state.page.length <= 6000);
  const data = question({ ...common, mode: "data" });
  assert.match(data.state.page, /Results 21-16/);
  assert.notEqual(
    data.questions.pick.instructions,
    research.questions.pick.instructions,
  );
});

test("Playwright YAML-quoted headings and late prose survive navigation noise", () => {
  const q = question({
    mode: "research",
    goal: "Study scoring",
    objectives: [],
    title: "",
    path: [],
    seen: [],
    actions: [],
    snapshot:
      "- text: " +
      "intro ".repeat(1000) +
      `\n- 'heading "Week 6: Recap" [level=1] [ref=e20]'\n- paragraph: Check scoring details here`,
  });
  assert(q.state.page.startsWith('headings: heading "Week 6: Recap"'));
  assert.match(q.state.page, /Check scoring details/);
});
