#!/usr/bin/env -S node --experimental-strip-types
import { modeFor } from "./modes.ts";
import {
  commands,
  query,
  usage as offline,
} from "./skills/jev-explorer/review.ts";
import { parseArgs } from "node:util";
import { writeFile } from "node:fs/promises";
import { explore, output } from "./explorer.ts";
import { navigator } from "./navigator.ts";
import { gallery } from "./gallery.ts";
import { fixture } from "./fixture.ts";

const usage = `jev-explorer URL --goal "Explore plans; Compare prices" [options]
  --mode explore|research|data|review
  --viewport desktop,mobile  default: desktop, both in review
  --max-states N             per viewport (1–200; defaults 20/4/10/6 by mode)
  --seconds 120              per viewport (1–1800)
  --requests 500             browser requests per viewport (1–5000)
  --delay 500                minimum ms between navigation steps (1–30000)
  --data-origin ORIGIN       allow GET fetch/XHR only (repeatable)
  --demo                     run the local sample site with live Jev
Use only approved, non-sensitive sites. Page text goes to TypeSafe.

Saved runs (local unless explicitly ranking):
${offline}`;
function positive(raw: string, max: number) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max)
    throw Error(`Expected 1–${max}, got ${raw}`);
  return n;
}
async function main() {
  if (commands.includes(process.argv[2])) {
    console.log(JSON.stringify(await query(process.argv.slice(2)), null, 2));
    return;
  }
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      mode: { type: "string", default: "explore" },
      demo: { type: "boolean" },
      goal: { type: "string" },
      viewport: { type: "string" },
      "max-states": { type: "string" },
      delay: { type: "string", default: "500" },
      seconds: { type: "string", default: "120" },
      "data-origin": { type: "string", multiple: true },
      requests: { type: "string", default: "500" },
    },
  });
  if (v.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== (v.demo ? 0 : 1)) throw Error(usage);
  const mode = modeFor(v.mode);
  const dataOrigins = (v["data-origin"] ?? []).map((raw) => {
    const u = new URL(raw);
    if (!["https:", "http:"].includes(u.protocol) || u.href !== u.origin + "/")
      throw Error("Expected a plain HTTP(S) data origin");
    return u.origin;
  });
  const goal =
    v.goal?.trim() ??
    (v.demo
      ? "Compare Basic and Pro plans; Review the print catalog; Find shipping information in the menu"
      : "");
  const objectives = goal.split(/[;\n]/).filter((x) => x.trim());
  if (!objectives.length || objectives.length > 16)
    throw Error("Provide --goal with 1–16 semicolon-separated objectives");
  const views = [
    ...new Set(
      (v.viewport ?? (mode === "review" ? "desktop,mobile" : "desktop")).split(
        ",",
      ),
    ),
  ];
  if (views.some((x) => !["desktop", "mobile"].includes(x)))
    throw Error("Unknown viewport");
  const limit = positive(
      v["max-states"] ??
        { explore: "20", research: "4", data: "10", review: "6" }[mode],
      200,
    ),
    delay = positive(v.delay, 30000),
    seconds = positive(v.seconds, 1800),
    requests = positive(v.requests, 5000);
  if (!process.env.TYPESAFE_API_KEY) throw Error("Set TYPESAFE_API_KEY");
  const judge = navigator();
  const site = v.demo ? await fixture() : undefined;
  try {
    const url = new URL(site?.url ?? positionals[0]);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password)
      throw Error("Use an HTTP(S) URL without credentials");
    const dir = await output();
    console.log(`Saving to ${dir}`);
    const report = await explore(
      {
        dir,
        mode,
        url: url.href,
        goal,
        views,
        limit,
        delay,
        seconds,
        requests,
        dataOrigins,
      },
      judge,
    );
    await writeFile(`${dir}/index.html`, gallery(report));
    console.log(
      `${report.states.length} states, ${report.missed.length} unmet objectives. Review: ${dir}/index.html`,
    );
    if (report.failed) {
      console.error(report.stops.join("\n"));
      process.exitCode = 1;
    }
  } finally {
    site?.close();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
