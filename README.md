# Jev Explorer

Turn an exploration brief into a static contact sheet and a graph of Chromium screens. No daemon, account storage or hosted dashboard.

Use Node ≥22.18, `npm ci`, and the Playwright Chromium build (`npx playwright install chromium --only-shell` if missing). Set `JEV_RUNS_DIR` to a private output directory (e.g. `export JEV_RUNS_DIR="$HOME/jev-runs"`). Set `TYPESAFE_API_KEY` in your shell. The demo uses real, billable Jev requests against a local sample site:

```sh
npm start -- --demo --viewport desktop,mobile --max-states 6
npm start -- https://example.org/ --goal 'Review pricing; Compare plans' --max-states 10
```

Use `npm start -- --help` for per-viewport limits. Separate review objectives with semicolons or newlines. Each assessed state and reconsidered branch costs one Jev call (at most four times the state limit). Time is checked between steps, not a hard process timeout. The explorer revisits the start page and replays clicks to reach sibling branches. It stops a branch if the screen or control changes. Dynamic content can still confuse deduplication; same-URL dialogs and tabs count as states. Only the first 254 eligible controls are offered. Coverage and value are model judgments, not proof.

## Choose a mode

| `--mode` | Default states per viewport | Strategy |
| --- | ---: | --- |
| `explore` | 20 | General discovery and branch replay |
| `research` | 4 | Prioritize prose and headings; stop when Jev judges all objectives covered |
| `data` | 10 | Prioritize tables and linked records |
| `review` | 6 | Favor visually distinct states; default to desktop and mobile |

All modes capture the same evidence. Navigation uses separate space for headings, tables, prose, controls and goal matches rather than a single prefix of the page. Live runs still need the API key. Examples:

```sh
node cli.ts "$URL" --mode research --goal 'Find the author; Locate the worked example'
node cli.ts "$URL" --mode data --goal 'Open the latest final score; Find the box score'
```

## Review

Open the printed `index.html` from the run folder under `$JEV_RUNS_DIR`. Keep the folder together. For Linux NFS deployments, a private `.jev-storage.json` at the repository root with `mount` and `source` strings pins output to `<mount>/traces/jev-explorer` instead, checking the exact mount via `findmnt` and refusing fallback. Inspect `manifest.json`, `graph.json`, and `decisions.jsonl` for details including reconsidered options (a0 is the first action in that decision). A failed assessment can leave useful partial evidence; check stops and failed edges. The rendered HTML is the live main document, **not** an offline mirror. Inspect as untrusted text; never serve captures as part of a trusted site.

Each new `captures/ID/` includes `content.json` (article metadata, text and quotes), `sections.json`, `tables.json`, `links.json` and `quality.json`. The latter identifies the source and capture time. HTML and PNGs are raw evidence; structured outputs are best-effort, not a full accessibility or visibility audit. Uniform blank renders retain raw evidence and set a failed status. Access challenges and gates stop that branch before a model call. Missing accessibility text with nonuniform pixels calls for manual visual review. A ready screen does **not** prove the requested information is present.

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

## Query evidence

Use the root CLI with `RUN` set to an existing capture directory. No key, live browser or network is needed for these commands:

```sh
node cli.ts inspect "$RUN"
node cli.ts quality "$RUN"
node cli.ts search "$RUN" 'Match Report'
node cli.ts read "$RUN" 001 --section 'Pool A'
node cli.ts links "$RUN" --matching 'game'
node cli.ts tables "$RUN" 003
node cli.ts compare "$RUN" "$OTHER_RUN"
```

`search` returns literal case-insensitive matches with excerpts. Omit `--section` for the entire article. `tables` is an alias for `extract`. Legacy bundles are parsed on demand without mutation; static extraction cannot prove CSS visibility. Check headers, filters, pagination and screenshots before relying on totals. `compare` matches URL, viewport and click path and reports changed structured evidence, not pixel differences.

### Optional external research

`node cli.ts rank "$RUN" 'Which passage supports the final score?' --send-to-jev` sends the question and bounded saved text to TypeSafe for relevance and direct-support judgments. This is billable and does not revisit the site. Use only with permission on non-sensitive content. Only ready browser-derived captures qualify by default. For earlier runs, also pass `--include-legacy` to permit sentences that occur in both the extracted content and saved accessibility tree. Check those captures first: accessibility text is not proof of visual visibility. Gated and failed captures stay out. The ranker limits input to 24 excerpts of up to 1,200 characters, at most four requests, and reports omissions. The returned excerpts are evidence to verify, not generated answers.
