import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type Mount = { mount: string; source: string };
export function storageRoot(
  config: Mount | undefined,
  dir: string | undefined,
) {
  if (!config) {
    if (!dir?.trim())
      throw Error("Set JEV_RUNS_DIR to a private directory for captures");
    return resolve(dir);
  }
  const { mount, source } = config;
  const actual = execFileSync(
    "findmnt",
    ["-rn", "--mountpoint", mount, "-o", "FSTYPE,SOURCE"],
    { encoding: "utf8" },
  ).trim();
  if (actual !== `nfs ${source}` && actual !== `nfs4 ${source}`)
    throw Error("Required NAS not mounted");
  return resolve(mount, "traces/jev-explorer");
}
export function runsDirectory() {
  let config: Mount | undefined;
  try {
    config = JSON.parse(
      readFileSync(new URL("./.jev-storage.json", import.meta.url), "utf8"),
    );
    if (!config?.mount || !config.source)
      throw Error("Invalid storage configuration");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  return storageRoot(config, process.env.JEV_RUNS_DIR);
}
