import assert from "node:assert/strict";
import test from "node:test";

let gallery: ((run: unknown) => string) | undefined;
try {
  ({ gallery } = await import("./gallery.ts") as { gallery?: (run: unknown) => string });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ERR_MODULE_NOT_FOUND") throw error;
}

function render(run: unknown): string {
  assert.equal(typeof gallery, "function", "gallery.ts must export gallery(run)");
  return gallery!(run);
}

const sampleReport = {
  url: "javascript:alert(1)",
  goal: "Compare the checkout flow",
  stops: ["Payment failed"],
  missed: ["No confirmation state"],
  states: [
    {
      id: "state-1",
      viewport: "Mobile 390 × 844",
      title: "Checkout",
      url: "https://shop.example/checkout?step=pay&mode=card",
      path: ["Home", "Cart", "Checkout"],
      covered: ["Payment step"],
      value: 0.8,
      decision: "Retry payment",
      probabilities: { retry: 0.72, abandon: 0.28 },
    },
    {
      id: "state-2",
      viewport: "Desktop 1440 × 900",
      title: "Checkout desktop",
      url: "https://shop.example/checkout?step=pay&mode=card",
      path: ["Home", "Cart", "Checkout"],
      covered: ["Payment step"],
      value: 0.9,
      decision: "Continue",
      probabilities: { continue: 0.91, back: 0.09 },
    },
  ],
  edges: [
    { from: "state-1", to: "state-2", action: "Resize to desktop" },
    { from: "state-2", action: "Submit payment", error: "Payment failed" },
  ],
};

test("renders path-grouped desktop/mobile captures and relative review links", () => {
  const html = render(sampleReport);

  assert.match(html, /data-path-group="0"[\s\S]*?data-viewport-kind="mobile"[\s\S]*?data-viewport-kind="desktop"/);
  assert.match(html, /captures\/state-1\/viewport\.png/);
  assert.match(html, /captures\/state-1\/full-page\.png/);
  for (const artifact of ["rendered.html", "accessibility.yaml", "actions.json", "metadata.json"]) {
    assert.match(html, new RegExp(`href="captures/state-1/${artifact.replaceAll(".", "\\.")}"[^>]*download`));
  }
  assert.match(html, /data-path-group/);
  assert.match(html, /href="#state-0"/);
  assert.match(html, /href="https:\/\/shop\.example\/checkout\?step=pay&amp;mode=card"/);
  assert.doesNotMatch(html, /<script\b/i);
  assert.doesNotMatch(html, /src="https?:\/\//i);
});

test("escapes untrusted report content and never links an unsafe run URL", () => {
  const hostile = {
    ...sampleReport,
    goal: 'Inspect </title><script>alert("goal")</script>',
    stops: ['</li><img src=x onerror="alert(1)">'],
    missed: ["<svg onload='alert(2)'>"],
    states: [
      {
        ...sampleReport.states[0],
        url: "javascript:alert(2)",
        title: '<b onclick="alert(3)">Title</b>',
        path: ["<script>path</script>"],
        covered: ["<i>coverage</i>"],
        decision: "<iframe src=x>",
        probabilities: { '<img src=x onerror="alert(4)">': 0.5 },
      },
    ],
    edges: [{ from: "state-1", action: '<svg onload="alert(5)">', error: "<b>failure</b>" }],
  };
  const html = render(hostile);

  assert.match(html, /&lt;script&gt;alert\(&quot;goal&quot;\)&lt;\/script&gt;/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /&lt;script&gt;path&lt;\/script&gt;/);
  assert.match(html, /&lt;iframe src=x&gt;/);
  assert.doesNotMatch(html, /<script\b|<svg\b|<iframe\b|<img src=x/i);
  assert.doesNotMatch(html, /href="javascript:/i);
});

test("does not build capture URLs from path-like state IDs", () => {
  const hostileId = {
    ...sampleReport,
    states: [{ ...sampleReport.states[0], id: "../outside" }],
    edges: [],
  };
  const html = render(hostileId);

  assert.doesNotMatch(html, /captures\/\.\.\/outside\//);
});
