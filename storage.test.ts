import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { storageRoot } from "./storage.ts";

test("portable output is explicit; configured NFS never falls back", () => {
  assert.equal(storageRoot(undefined, "./runs"), resolve("runs"));
  assert.throws(() => storageRoot(undefined, undefined), /JEV_RUNS_DIR/);
  assert.throws(
    () =>
      storageRoot(
        { mount: "/nonexistent-jev-test", source: "server:/export" },
        "./runs",
      ),
    /mount/,
  );
});
