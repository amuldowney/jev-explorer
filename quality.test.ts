import { test } from "node:test";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { assess } from "./quality.ts";

test("a flat blank viewport is failed evidence, not an ordinary dead end", () => {
  const image = new PNG({ width: 10, height: 10 });
  image.data.fill(255);
  assert.equal(assess("", PNG.sync.write(image)).status, "blank");
  image.data[0] = 1;
  assert.equal(assess("", PNG.sync.write(image)).status, "visual-only");
  assert.equal(assess("text: Welcome", PNG.sync.write(image)).status, "ready");
});
test("distinguish access gates from ordinary navigation and missing evidence", () => {
  assert.equal(
    assess("Sign in to read for free and get your AI assessment prompt.")
      .status,
    "gated",
  );
  assert.equal(assess("Performing security verification").status, "challenge");
  assert.equal(assess("link: Sign in\nheading: Results").status, "ready");
  assert.equal(assess("").status, "unverified");
  assert.equal(
    assess("heading: Results", Buffer.from("broken")).status,
    "unverified",
  );
});
