import { saveEvidence } from "./bundle.ts";
import type { Mode } from "./modes.ts";
import { chromium } from "playwright";
import { runsDirectory } from "./storage.ts";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  unlink,
  writeFile,
} from "node:fs/promises";
import {
  session,
  observe,
  press,
  capture,
  type Action,
  type Screen,
} from "./browser.ts";
import type { Input, Verdict } from "./navigator.ts";

export async function output() {
  const root = runsDirectory();
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(
    `${root}/${new Date().toISOString().replaceAll(":", "-")}-`,
  );
  const probe = dir + "/.probe";
  await writeFile(probe, "ok");
  if ((await readFile(probe, "utf8")) !== "ok") throw Error("NAS probe failed");
  await unlink(probe);
  return dir;
}
type Config = {
  mode?: Mode;
  url: string;
  goal: string;
  views: string[];
  limit: number;
  seconds: number;
  requests: number;
  dataOrigins?: string[];
  delay?: number;
  dir: string;
};
type State = {
  quality?: string;
  id: string;
  viewport: string;
  title: string;
  url: string;
  path: string[];
  covered: string[];
  value: number;
  decision: string;
  probabilities: Record<string, number>;
};
type Edge = { from: string; to?: string; action: string; error?: string };
type Step = { key: string; index: number; action: Action };
const json = (x: unknown) => JSON.stringify(x, null, 2);
const message = (e: unknown) => String(e).split("\n")[0].slice(0, 240);
export async function explore(
  config: Config,
  judge: (input: Input) => Promise<Verdict>,
) {
  const { url, goal, dir, limit, seconds, requests, views } = config;
  const states: State[] = [],
    edges: Edge[] = [],
    stops: string[] = [],
    missed: string[] = [];
  const mode = config.mode ?? "explore";
  const run = { mode, url, goal, states, edges, stops, missed, failed: false };
  const objectives = goal
    .split(/[;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
  const browser = await chromium.launch();
  try {
    for (const viewport of views) {
      const blocked: string[] = [],
        seen = new Map<string, string>(),
        covered = new Set<string>();
      const p = await session(
        browser,
        url,
        viewport,
        requests,
        blocked,
        config.dataOrigins,
      );
      const deadline = Date.now() + seconds * 1000;
      let remaining = limit * 4;
      function checkLimits() {
        if (Date.now() >= deadline) throw Error("Time budget reached");
        if (blocked.includes("Request budget reached"))
          throw Error("Request budget reached");
      }
      let previous = 0;
      async function pace() {
        const wait = previous + (config.delay ?? 500) - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        checkLimits();
        previous = Date.now();
      }
      async function root() {
        await pace();
        await p.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
        return observe(p);
      }
      async function replay(path: Step[]) {
        let screen = await root();
        for (const step of path) {
          if (Date.now() >= deadline || screen.key !== step.key)
            throw Error("Replay diverged or timed out");
          const a = screen.actions[step.index];
          if (a?.label !== step.action.label || a.href !== step.action.href)
            throw Error("Replay action changed");
          await pace();
          await press(p, a);
          screen = await observe(p);
        }
        return screen;
      }
      async function visit(screen: Screen, path: Step[], incoming?: Edge) {
        const known = seen.get(screen.key);
        const id = known ?? String(states.length + 1).padStart(3, "0");
        if (incoming) incoming.to = id;
        if (known) return;
        const folder = `${dir}/captures/${id}`;
        await capture(p, screen, folder);
        seen.set(screen.key, id);
        const labels = path.map((x) => x.action.label);
        const state: State = {
          id,
          viewport,
          path: labels,
          title: screen.title,
          url: screen.url,
          covered: [],
          value: 0,
          decision: "Not assessed",
          probabilities: {},
        };
        states.push(state);
        let actions = screen.actions;
        let first = true;
        try {
          const evidence = await saveEvidence(
            p,
            folder,
            { id, url: screen.url },
            screen.snapshot,
          );
          const q = evidence.quality;
          state.quality = q.status;
          if (q.status !== "ready") {
            state.decision = q.status;
            stops.push(`${viewport} ${id}: ${q.status} — ${q.reason}`);
            if (["blank", "unverified"].includes(q.status)) run.failed = true;
            return;
          }
          // A link to the identical document is not a useful research branch.
          if (mode === "research" || mode === "data")
            actions = actions.filter((a) => a.href !== screen.url);
          do {
            checkLimits();
            if (remaining-- <= 0) throw Error("Decision budget reached");
            const verdict = await judge({
              mode,
              goal,
              objectives,
              path: labels,
              actions,
              title: screen.title,
              snapshot: screen.snapshot,
              seen: states
                .filter((x) => x.viewport === viewport && x !== state)
                .map((x) => [x.title, ...x.path].join(" / ")),
            });
            await appendFile(
              dir + "/decisions.jsonl",
              JSON.stringify({ id, actions, ...verdict }) + "\n",
            );
            const next = verdict.next;
            if (first) {
              state.covered = verdict.covered;
              state.value = verdict.value;
              state.probabilities = verdict.probabilities;
              state.decision = verdict.blocked
                ? "Blocked"
                : (next?.label ?? "Stop");
              state.covered.forEach((x) => covered.add(x));
              if (verdict.blocked)
                stops.push(`${viewport} ${id}: blocked screen`);
            }
            if (
              !next ||
              verdict.blocked ||
              seen.size >= limit ||
              (mode === "research" && covered.size === objectives.length)
            )
              return;
            checkLimits();
            const index = screen.actions.indexOf(next);
            if (index < 0 || !actions.includes(next))
              throw Error("Unrecognized choice");
            const edge: Edge = { from: id, action: next.label };
            edges.push(edge);
            let child: Screen;
            try {
              const live = first ? screen : await replay(path);
              if (
                screen.key !== live.key ||
                live.actions[index]?.label !== next.label ||
                live.actions[index]?.href !== next.href
              )
                throw Error("Source state changed");
              await pace();
              await press(p, live.actions[index]);
              child = await observe(p);
            } catch (e) {
              edge.error = message(e);
              checkLimits();
              actions = verdict.alternatives;
              first = false;
              continue;
            }
            await visit(
              child,
              [...path, { action: next, index, key: screen.key }],
              edge,
            );
            actions = verdict.alternatives;
            first = false;
          } while (
            actions.length &&
            seen.size < limit &&
            !(mode === "research" && covered.size === objectives.length)
          );
        } finally {
          await writeFile(folder + "/metadata.json", json(state));
        }
      }
      try {
        await visit(await root(), []);
        stops.push(
          `${viewport}: ${mode === "research" && covered.size === objectives.length ? "Research objectives assessed as covered" : seen.size >= limit ? "State limit reached" : "No more selected branches"}`,
        );
      } catch (e) {
        run.failed = true;
        stops.push(`${viewport}: ${message(e)}`);
      } finally {
        await p.context().close();
      }
      stops.push(...blocked.map((x) => `${viewport}: ${x}`));
      missed.push(
        ...objectives
          .filter((x) => !covered.has(x))
          .map((x) => `${viewport}: ${x}`),
      );
    }
  } finally {
    await browser.close();
  }
  await writeFile(dir + "/graph.json", json({ states, edges }));
  await writeFile(dir + "/manifest.json", json(run));
  return run;
}
