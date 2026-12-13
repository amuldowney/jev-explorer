import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("CLI explains budgets and rejects invalid scopes before opening a browser", () => {
  const invoke = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ["--experimental-strip-types", "cli.ts", ...args],
      { encoding: "utf8", env: { ...process.env, TYPESAFE_API_KEY: "unused" } },
    );
  assert.match(invoke("--help").stdout, /--max-states/);
  for (const args of [
    ["file:///etc/passwd"],
    ["https://example.org", "--viewport", "invalid"],
    ["https://example.org", "--max-states", "0"],
  ]) {
    const r = invoke(...args, "--goal", "Explore");
    assert.equal(r.status, 1);
    assert.doesNotMatch(r.stdout, /Saving/);
    assert.match(r.stderr, /HTTP|Unknown viewport|Expected/);
  }
});
