import test from "node:test";
import assert from "node:assert/strict";
import { extractEvidence, tables } from "./evidence.ts";

test("extracts visible article evidence without site navigation noise", () => {
  const html = `<header><a href="/home">Home</a></header>
    <nav><a href="/fixtures">Fixtures</a><a href="../reports/final">Match report</a></nav>
    <main><article>
      <h1>Oakland win the final</h1>
      <p class="byline">By Alex Writer</p>
      <time datetime="2025-05-10">10 May 2025</time>
      <h2>Late winner</h2>
      <p>Oakland scored in the final minute.</p>
      <blockquote>We kept believing until the end.</blockquote>
      <a href="javascript:alert(1)">Unsafe</a>
      <p hidden>Hidden body text.</p>
    </article></main>`;
  const result = extractEvidence(
    html,
    "https://sports.example/matches/final",
    "Oakland win the final By Alex Writer 10 May 2025 Late winner Oakland scored in the final minute. We kept believing until the end. Match report",
  );

  assert.deepEqual(result, {
    content: {
      title: "Oakland win the final",
      author: "Alex Writer",
      published: "10 May 2025",
      updated: "",
      text: "Oakland scored in the final minute. We kept believing until the end.",
      quotes: ["We kept believing until the end."],
    },
    sections: [
      {
        heading: "Late winner",
        text: "Oakland scored in the final minute. We kept believing until the end.",
      },
    ],
    links: [
      { label: "Match report", href: "https://sports.example/reports/final" },
    ],
    tables: [],
    gated: false,
  });
});

test("treats supplied visibleText as authoritative, including when it is empty", () => {
  const html = `<main><article><h1>Page title</h1><p>Visible article text.</p>
    <p style="display:none">Secret text.</p><a href="/secret">Secret link</a></article></main>`;
  const visible = extractEvidence(
    html,
    "https://example.org/story",
    "Page title Visible article text.",
  );
  assert.equal(visible.content.text, "Visible article text.");
  assert.deepEqual(visible.links, []);
  assert.equal(visible.content.title, "Page title");
  const partial = extractEvidence(
    `${html}<p>Not present in the browser snapshot.</p>`,
    "https://example.org/story",
    "Page title Visible article text.",
  );
  assert.equal(partial.content.text, "Visible article text.");

  const empty = extractEvidence(html, "https://example.org/story", "");
  assert.deepEqual(empty.content, {
    title: "",
    author: "",
    published: "",
    updated: "",
    text: "",
    quotes: [],
  });
  assert.deepEqual(empty.sections, []);
  assert.deepEqual(empty.links, []);
});

test("uses a conservative static fallback and resolves only HTTP(S) links", () => {
  const html = `<style>.hidden-by-css { display: none }</style>
    <nav><a href="/noise">Site navigation</a></nav>
    <main><article><h1>Report</h1><h2>Summary</h2>
      <p>The home team won.</p><p style="display:none">Private text.</p>
      <p class="hidden-by-css">CSS-hidden text.</p>
      <a href="../matches/1">Match details</a>
      <a href="mailto:editor@example.org">Email editor</a>
      <a href="javascript:alert(1)">Unsafe action</a>
    </article></main>`;
  const result = extractEvidence(html, "https://sports.example/reports/2");
  assert.equal(result.content.title, "Report");
  assert.equal(result.content.text, "The home team won.");
  assert.deepEqual(result.links, [
    { label: "Match details", href: "https://sports.example/matches/1" },
  ]);
});

test("omits article body and quotes when page text indicates an access gate", () => {
  const html = `<main><article><h1>Subscriber story</h1>
    <p>Preview paragraph.</p><p>Full article body not available.</p>
    <table><tr><td>Restricted statistic</td></tr></table>
    <a href="/analysis">More analysis</a>
    <p>Please sign in to continue reading this article.</p>
  </article></main>`;
  const result = extractEvidence(
    html,
    "https://example.org/story",
    "Subscriber story Preview paragraph. Full article body not available. Restricted statistic More analysis Please sign in to continue reading this article.",
  );
  assert.equal(result.gated, true);
  assert.equal(result.content.text, "");
  assert.deepEqual(result.content.quotes, []);
  assert.deepEqual(result.sections, []);
  assert.deepEqual(result.tables, []);
  assert.deepEqual(result.links, []);
});

test("extracts native, ARIA, and React tables in the legacy nested-array shape", () => {
  const html = `<script>throw Error('never')</script><table><tr><th>Team</th><th>Score</th></tr><tr><td>Oakland</td><td>21</td></tr></table>
    <div role="table"><div role="row"><div role="columnheader">Player</div></div><div role="row"><div role="gridcell">A &amp; B</div></div></div>
    <div class="ReactTable"><div class="rt-tr"><div class="rt-th">Round</div></div><div class="rt-tr"><div class="rt-td">Final</div></div></div>
    <table hidden><tr><td>Hidden</td></tr></table>`;
  assert.deepEqual(tables(html), [
    [
      ["Team", "Score"],
      ["Oakland", "21"],
    ],
    [["Player"], ["A & B"]],
    [["Round"], ["Final"]],
  ]);
});

test("heading-only pools and table captions can be queried by section", () => {
  const e = extractEvidence(
    '<h3>Pool A</h3><table><tr><td>Oakland</td><td>21</td></tr></table><table><tr><th colspan="2">Pool B Schedule</th></tr><tr><td>New York</td><td>15</td></tr></table>',
    "https://example.org",
  );
  assert.deepEqual(
    e.sections.map((s) => s.heading),
    ["Pool A", "Pool B Schedule"],
  );
  assert.match(e.sections[0].text, /Oakland/);
});
