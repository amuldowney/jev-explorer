# Jev Explorer

Turn an exploration brief into a static contact sheet and a graph of Chromium screens. No daemon, account storage or hosted dashboard.

Use Node ≥22.18, `npm ci`, and the Playwright Chromium build (`npx playwright install chromium --only-shell` if missing). Set `JEV_RUNS_DIR` to a private output directory (e.g. `export JEV_RUNS_DIR="$HOME/jev-runs"`). Set `TYPESAFE_API_KEY` in your shell. The demo uses real, billable Jev requests against a local sample site:

```sh
npm start -- --demo --viewport desktop,mobile --max-states 6
npm start -- https://example.org/ --goal 'Review pricing; Compare plans' --max-states 10
```

Use `npm start -- --help` for per-viewport limits. Separate review objectives with semicolons or newlines. Each new state and each reconsidered branch costs one Jev call (at most four times the state limit). Time is checked between steps, not a hard process timeout. The explorer revisits the start page and replays clicks to reach sibling branches. It stops a branch if the screen or control changes. Dynamic content can still confuse deduplication; same-URL dialogs and tabs count as states. Only the first 254 eligible controls are offered. Coverage and value are model judgments, not proof.

## Review

Open the printed `index.html` from the run folder under `$JEV_RUNS_DIR`. Keep the folder together. For Linux NFS deployments, a private `.jev-storage.json` at the repository root with `mount` and `source` strings pins output to `<mount>/traces/jev-explorer` instead, checking the exact mount via `findmnt` and refusing fallback. Inspect `manifest.json`, `graph.json`, and `decisions.jsonl` for details including reconsidered options (a0 is the first action in that decision). A failed assessment can leave useful partial evidence; check stops and failed edges. The rendered HTML is the live main document, **not** an offline mirror. Inspect as untrusted text; never serve captures as part of a trusted site.

## Scope

Use only authorized, non-sensitive, read-only sites. A fresh browser context restricts routed HTTP requests to same-origin GETs, blocks service workers and WebSockets, and filters controls. Use `--data-origin https://www.backend.ufastats.com` for WatchUFA or repeat the flag for other explicitly approved API origins. This allows GET fetch/XHR only, not navigation or scripts. Snapshots wait up to eight seconds for network idle. The full-page screenshot temporarily expands viewport-height scrolling bodies; viewport and HTML captures retain the original layout. Blocking other origins can omit third-party fonts/images or break apps relying on other origins or POST-based reads. Filters are not a sandbox: GETs and page scripts can have side effects. Don't use privileged sessions, credentials in URLs or sites where clicks could change real data. No typing, login or form workflow is supported.

TypeSafe receives the brief, screen title, a shortened accessibility snapshot, control labels and paths, and recent navigation history. These can contain private content. Screenshots and HTML stay in the run directory and can include sensitive data. No automatic deletion.

`npm run check && npm test` runs the type checker and local Chromium/fixture tests (output directory required, no Jev key needed).

## Review existing runs with Pi or the offline CLI

After `npm ci`, link the skill from this checkout (don't copy it out of the repository):

```sh
mkdir -p ~/.pi/agent/skills
ln -s "$PWD/skills/jev-explorer" ~/.pi/agent/skills/jev-explorer
```

In Pi use `/reload`, then `/skill:jev-explorer inspect /absolute/path/to/run`. Ask for a visual review, extraction or follow-up exploration. Follow-ups create new runs, not browser-session restores.

Without Pi or a TypeSafe key, use the same offline helper:

```sh
node skills/jev-explorer/review.ts inspect "$RUN"
node skills/jev-explorer/review.ts review "$RUN" 003
node skills/jev-explorer/review.ts extract "$RUN" 003
```

`RUN` is the directory containing `manifest.json`. Omit the ID on `extract` for all captures. Output goes to stdout as JSON; nothing in the bundle is changed. The parser reads saved markup, not live pages. It handles HTML tables and common ARIA grids, not unseen pages or virtualized rows.
