export type Report = {
  url: string;
  goal: string;
  stops: string[];
  missed: string[];
  states: {
    id: string;
    viewport: string;
    title: string;
    url: string;
    path: string[];
    covered: string[];
    value: number;
    quality?: string;
    decision: string;
    probabilities: Record<string, number>;
  }[];
  edges: { from: string; to?: string; action: string; error?: string }[];
};

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      default: return "&#39;";
    }
  });

function safeHttpUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function captureBase(id: string): string | undefined {
  if (id === "." || id === ".." || /[\\/\\\\\u0000-\u001f\u007f]/.test(id)) return undefined;
  return `captures/${encodeURIComponent(id)}`;
}

function viewportKind(viewport: string): "mobile" | "desktop" | "other" {
  const label = viewport.toLowerCase();
  if (/mobile|phone|iphone|android|handset/.test(label)) return "mobile";
  if (/desktop|laptop|wide|monitor/.test(label)) return "desktop";

  const dimensions = label.match(/(?:^|\D)(\d{3,4})\s*[x×]\s*(\d{3,4})(?:\D|$)/);
  if (dimensions) return Number(dimensions[1]) < 768 ? "mobile" : "desktop";
  return "other";
}

function displayNumber(value: number): string {
  return Number.isFinite(value) ? String(Number(value.toFixed(3))) : "—";
}

function probabilityPercent(value: number): number {
  return value >= 0 && value <= 1 ? value * 100 : value;
}

function renderSiteLink(value: string, className: string, linkLabel = value): string {
  const safeUrl = safeHttpUrl(value);
  if (!safeUrl) return `<span class="${className}">${escapeHtml(value)}</span>`;
  return `<a class="${className}" href="${escapeHtml(safeUrl)}">${escapeHtml(linkLabel)}</a>`;
}

function renderList(items: string[], emptyMessage: string): string {
  if (items.length === 0) return `<p class="empty-note">${emptyMessage}</p>`;
  return `<ul class="finding-list">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function renderProbability(name: string, value: number): string {
  const percent = probabilityPercent(value);
  const roundedPercent = Number.isFinite(percent) ? Number(percent.toFixed(1)) : 0;
  const width = Math.max(0, Math.min(100, roundedPercent));
  return `<li class="probability-row">
    <span class="probability-name">${escapeHtml(name)}</span>
    <span class="probability-value">${escapeHtml(displayNumber(roundedPercent))}%</span>
    <span class="probability-track" aria-hidden="true"><span style="width:${width}%"></span></span>
  </li>`;
}

function renderArtifacts(base: string | undefined, quality?: string): string {
  if (!base) return `<p class="artifact-note">Capture files unavailable for this state ID.</p>`;
  const artifacts = [
    ...(quality ? ["quality", "content", "sections", "tables", "links"].map(key => [key, `${key}.json`, `${key} data`]) : []),
    ["Rendered HTML", "rendered.html", "untrusted rendered HTML"],
    ["Accessibility", "accessibility.yaml", "accessibility report"],
    ["Actions", "actions.json", "actions data"],
    ["Metadata", "metadata.json", "capture metadata"],
  ];
  return `<nav class="artifacts" aria-label="Capture files">${artifacts.map(([label, file, description]) =>
    `<a href="${base}/${file}" download aria-label="Download ${description}">${label}<span aria-hidden="true"> ↓</span></a>`
  ).join("")}</nav>`;
}

export function gallery(run: Report): string {
  const groups = new Map<string, { path: string[]; states: { state: Report["states"][number]; index: number }[] }>();
  run.states.forEach((state, index) => {
    const key = JSON.stringify(state.path);
    const group = groups.get(key) ?? { path: state.path, states: [] };
    group.states.push({ state, index });
    groups.set(key, group);
  });

  const stateIndexById = new Map<string, number>();
  run.states.forEach((state, index) => {
    if (!stateIndexById.has(state.id)) stateIndexById.set(state.id, index);
  });

  const coverageCounts = new Map<string, number>();
  run.states.forEach((state) => {
    for (const item of new Set(state.covered)) coverageCounts.set(item, (coverageCounts.get(item) ?? 0) + 1);
  });
  const coverageMarkup = coverageCounts.size
    ? `<ul class="coverage-list">${[...coverageCounts].map(([item, count]) =>
      `<li><span class="coverage-mark" aria-hidden="true">✓</span><span>${escapeHtml(item)}</span><small>${count} ${count === 1 ? "state" : "states"}</small></li>`
    ).join("")}</ul>`
    : `<p class="empty-note">No goal coverage recorded.</p>`;

  const groupsMarkup = [...groups.values()].map(({ path, states }, groupIndex) => {
    const breadcrumbs = path.length
      ? `<nav class="breadcrumbs" aria-label="Path breadcrumbs"><ol>${path.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol></nav>`
      : `<p class="breadcrumbs empty-breadcrumb">Root path</p>`;
    const heading = path.at(-1) || "Root path";
    const cards = states.map(({ state, index }) => {
      const kind = viewportKind(state.viewport);
      const kindLabel = kind === "other" ? "Viewport" : kind;
      const base = captureBase(state.id);
      const screenshot = base
        ? `<a class="screen-link" href="${base}/full-page.png" aria-label="Open full-page capture for ${escapeHtml(state.title)}">
            <img src="${base}/viewport.png" loading="lazy" decoding="async" alt="${escapeHtml(`${state.title} — ${state.viewport}`)}">
            <span class="screen-hint">Full page ↗</span>
          </a>`
        : `<div class="screen-missing" role="img" aria-label="Capture unavailable">Capture unavailable</div>`;
      const probabilities = Object.entries(state.probabilities)
        .sort(([, a], [, b]) => b - a)
        .map(([name, value]) => renderProbability(name, value)).join("");
      const location = renderSiteLink(state.url, "state-url");

      return `<article class="state-card" id="state-${index}" data-viewport-kind="${kind}">
        <header class="state-heading">
          <div class="state-meta"><span class="viewport-pill ${kind}">${escapeHtml(kindLabel)}</span><span>${escapeHtml(state.viewport)}</span><span class="state-id">${escapeHtml(state.id)}</span></div>
          <h3>${escapeHtml(state.title || "Untitled state")}</h3>
          ${location}
        </header>
        <figure class="screen">${screenshot}<figcaption><span>Viewport capture</span><span>${escapeHtml(state.viewport)}</span></figcaption></figure>
        <div class="state-details">
          <section class="decision" aria-label="Decision">
            <div><span class="eyebrow">Decision</span><p>${escapeHtml(state.decision || "No decision recorded")}</p></div>
            <div class="state-value"><span class="eyebrow">Value</span><strong>${escapeHtml(displayNumber(state.value))}</strong></div>
          </section>
          <section class="probabilities" aria-label="Decision probabilities">
            <h4>Probabilities</h4>
            ${probabilities ? `<ul>${probabilities}</ul>` : `<p class="empty-note">No probabilities recorded.</p>`}
          </section>
          <section class="covered">
            <h4>Goal coverage</h4>
            ${state.covered.length ? `<ul>${state.covered.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : `<p class="empty-note">No coverage noted for this state.</p>`}
          </section>
          ${state.quality ? `<p>Capture quality: ${escapeHtml(state.quality)}</p>` : ""}
          ${renderArtifacts(base, state.quality)}
        </div>
      </article>`;
    }).join("");

    return `<section class="path-group" data-path-group="${groupIndex}" aria-labelledby="path-title-${groupIndex}">
      <header class="path-heading"><div><p class="eyebrow">Path ${String(groupIndex + 1).padStart(2, "0")}</p><h2 id="path-title-${groupIndex}">${escapeHtml(heading)}</h2></div>${breadcrumbs}<span class="path-count">${states.length} ${states.length === 1 ? "capture" : "captures"}</span></header>
      <div class="capture-grid">${cards}</div>
    </section>`;
  }).join("");

  const edgesMarkup = run.edges.length
    ? `<ol class="edge-list">${run.edges.map((edge) => {
      const fromIndex = stateIndexById.get(edge.from);
      const toIndex = edge.to === undefined ? undefined : stateIndexById.get(edge.to);
      const from = fromIndex === undefined
        ? `<span class="edge-node">${escapeHtml(edge.from)}</span>`
        : `<a class="edge-node" href="#state-${fromIndex}">${escapeHtml(run.states[fromIndex].title || edge.from)}</a>`;
      const to = edge.to === undefined
        ? `<span class="edge-node end-node">End</span>`
        : toIndex === undefined
          ? `<span class="edge-node">${escapeHtml(edge.to)}</span>`
          : `<a class="edge-node" href="#state-${toIndex}">${escapeHtml(run.states[toIndex].title || edge.to)}</a>`;
      return `<li class="edge-item"><div class="edge-flow">${from}<span class="edge-arrow" aria-hidden="true">→</span>${to}</div><p>${escapeHtml(edge.action)}</p>${edge.error ? `<p class="edge-error"><span>Failure</span>${escapeHtml(edge.error)}</p>` : ""}</li>`;
    }).join("")}</ol>`
    : `<p class="empty-note">No navigation transitions recorded.</p>`;

  const runLink = renderSiteLink(run.url, "run-link", "Open run ↗");
  const title = run.goal || "Journey review";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(title)} — Jev Gallery</title>
  <style>
    :root{color-scheme:light;--paper:#f3f1eb;--surface:#fffefa;--ink:#20251f;--muted:#677067;--line:#d9ddd3;--accent:#176b53;--accent-pale:#e4efe8;--warning:#a44d32;--warning-pale:#f8e9e2;--serif:Georgia,"Times New Roman",serif;--sans:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:ui-monospace,SFMono-Regular,Consolas,monospace}
    *{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 var(--sans)}a{color:inherit}a:focus-visible{outline:3px solid #bc762b;outline-offset:3px}img{display:block;max-width:100%}.shell{width:min(100% - 40px,1320px);margin-inline:auto}.topbar{height:58px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:16px;font-size:12px}.brand{display:flex;align-items:center;gap:10px;font-weight:800;letter-spacing:.13em;text-transform:uppercase}.brand-mark{width:25px;height:25px;border:1px solid var(--accent);display:grid;place-items:center;color:var(--accent);font:700 14px var(--serif);transform:rotate(-4deg)}.top-meta{display:flex;align-items:center;gap:16px;color:var(--muted);font-family:var(--mono);font-size:11px}.run-link{color:var(--accent);font-weight:700;text-decoration-thickness:1px;text-underline-offset:3px}.source-url{overflow-wrap:anywhere;word-break:break-word}.intro{padding:48px 0 35px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:24px;border-bottom:1px solid var(--ink)}.eyebrow{margin:0;color:var(--accent);font:700 10px/1.3 var(--mono);letter-spacing:.13em;text-transform:uppercase}.intro h1{max-width:850px;margin:10px 0 12px;font:500 clamp(30px,5vw,54px)/1.04 var(--serif);letter-spacing:-.035em}.intro-copy{max-width:720px;margin:0;color:var(--muted);font-size:15px}.summary{display:flex;gap:22px;padding-bottom:4px}.summary-item{min-width:65px}.summary-item strong{display:block;font:500 28px/1 var(--serif)}.summary-item span{display:block;margin-top:7px;color:var(--muted);font:10px var(--mono);letter-spacing:.06em;text-transform:uppercase}.overview{display:grid;grid-template-columns:1.2fr 1fr 1fr 1fr;gap:0;margin:0 0 42px;border-bottom:1px solid var(--line)}.overview-panel{min-width:0;padding:22px 24px 23px 0}.overview-panel+.overview-panel{padding-left:24px;border-left:1px solid var(--line)}.panel-title{margin:0 0 13px;font:500 20px/1.15 var(--serif)}.goal-copy{margin:0;max-width:48ch;font-size:14px}.coverage-list,.finding-list{list-style:none;margin:0;padding:0}.coverage-list{display:grid;gap:8px}.coverage-list li{display:grid;grid-template-columns:18px minmax(0,1fr) auto;gap:8px;align-items:start;font-size:13px}.coverage-mark{color:var(--accent);font-weight:800}.coverage-list small{color:var(--muted);font:10px var(--mono);white-space:nowrap}.finding-list{display:grid;gap:7px}.finding-list li{position:relative;padding-left:15px;font-size:13px}.finding-list li:before{position:absolute;left:0;top:.68em;width:6px;height:6px;border-radius:50%;background:var(--warning);content:""}.missed-list li:before{background:#be7928}.empty-note{margin:0;color:var(--muted);font-size:13px}.path-group{margin:0 0 48px}.path-heading{display:grid;grid-template-columns:minmax(150px,.8fr) minmax(0,2fr) auto;align-items:end;gap:18px;margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid var(--line)}.path-heading h2{margin:4px 0 0;font:500 25px/1.1 var(--serif)}.breadcrumbs ol{display:flex;flex-wrap:wrap;gap:0;list-style:none;margin:0;padding:0;color:var(--muted);font-size:12px}.breadcrumbs li+li:before{content:"/";padding:0 8px;color:#a0a79d}.empty-breadcrumb{font-size:12px}.path-count{color:var(--muted);font:10px var(--mono);white-space:nowrap}.capture-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:14px}.state-card{min-width:0;background:var(--surface);border:1px solid var(--line);scroll-margin-top:18px}.state-heading{padding:15px 17px 12px}.state-meta{display:flex;flex-wrap:wrap;align-items:center;gap:7px;color:var(--muted);font:10px var(--mono)}.viewport-pill{padding:2px 7px;border-radius:2px;background:#e9ece6;color:#48534a;font-weight:700;text-transform:uppercase;letter-spacing:.07em}.viewport-pill.mobile{background:var(--accent-pale);color:var(--accent)}.viewport-pill.desktop{background:#e8ece8;color:#38463d}.viewport-pill.other{background:#eee9df;color:#665c4d}.state-id{margin-left:auto;color:#899087}.state-heading h3{margin:9px 0 2px;font:500 21px/1.15 var(--serif)}.state-url{display:block;overflow:hidden;color:var(--muted);font:10px/1.5 var(--mono);text-overflow:ellipsis;white-space:nowrap;text-decoration:none}.state-url[href]:hover{text-decoration:underline;text-underline-offset:2px}.screen{margin:0;background:#e8e7e0;border-block:1px solid var(--line)}.screen-link{position:relative;display:block;overflow:hidden;background:#e5e6e0}.screen-link img{width:100%;height:clamp(150px,20vw,230px);object-fit:contain}.screen-hint{position:absolute;right:9px;bottom:8px;padding:4px 7px;background:#20251fe8;color:white;font:10px var(--mono);opacity:0;transition:opacity .15s}.screen-link:hover .screen-hint,.screen-link:focus-visible .screen-hint{opacity:1}.screen figcaption{display:flex;justify-content:space-between;gap:8px;padding:7px 11px;color:var(--muted);font:9px var(--mono)}.screen-missing{display:grid;min-height:130px;place-items:center;color:var(--muted);font:11px var(--mono)}.state-details{padding:13px 16px 14px}.decision{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:15px;padding-bottom:12px;border-bottom:1px solid var(--line)}.decision p{margin:4px 0 0;font:500 15px/1.35 var(--serif)}.state-value{text-align:right}.state-value strong{display:block;margin-top:3px;font:500 20px/1 var(--serif)}.probabilities,.covered{padding-top:12px}.probabilities h4,.covered h4{margin:0 0 7px;color:var(--muted);font:700 9px var(--mono);letter-spacing:.1em;text-transform:uppercase}.probabilities ul,.covered ul{display:grid;gap:7px;list-style:none;margin:0;padding:0}.probability-row{display:grid;grid-template-columns:minmax(70px,1fr) 44px minmax(55px,1.2fr);gap:8px;align-items:center;font-size:11px}.probability-name{overflow-wrap:anywhere}.probability-value{text-align:right;color:var(--muted);font:10px var(--mono)}.probability-track{height:4px;background:#e9ece6}.probability-track span{display:block;height:100%;background:var(--accent)}.covered li{font-size:12px}.artifacts{display:flex;flex-wrap:wrap;gap:6px;margin-top:14px;padding-top:11px;border-top:1px solid var(--line)}.artifacts a{min-height:30px;display:inline-flex;align-items:center;padding:4px 8px;border:1px solid var(--line);color:var(--muted);font:10px var(--mono);text-decoration:none}.artifacts a:hover{border-color:var(--accent);color:var(--accent)}.artifact-note{margin:13px 0 0;padding-top:11px;border-top:1px solid var(--line);color:var(--muted);font-size:11px}.lower-grid{display:grid;grid-template-columns:1.3fr 1fr;gap:35px;margin:52px 0 64px;padding-top:24px;border-top:1px solid var(--ink)}.lower-grid h2{margin:0 0 15px;font:500 26px/1.1 var(--serif)}.edge-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;list-style:none;margin:0;padding:0}.edge-item{min-width:0;padding:12px;border:1px solid var(--line);background:var(--surface)}.edge-flow{display:flex;align-items:center;gap:7px;min-width:0}.edge-node{max-width:43%;overflow:hidden;padding:3px 6px;background:#e9ece6;color:#39463d;font:10px var(--mono);text-overflow:ellipsis;white-space:nowrap;text-decoration:none}.edge-node[href]:hover{text-decoration:underline}.end-node{background:#f0ece4;color:#6b604e}.edge-arrow{flex:none;color:var(--accent)}.edge-item>p{margin:8px 0 0;font-size:12px}.edge-error{display:flex;gap:7px;color:var(--warning)}.edge-error span{font:700 9px var(--mono);letter-spacing:.08em;text-transform:uppercase}.footer{display:flex;justify-content:space-between;gap:20px;padding:13px 0 20px;border-top:1px solid var(--line);color:var(--muted);font:10px var(--mono)}
    @media(max-width:900px){.overview{grid-template-columns:1fr 1fr}.overview-panel:nth-child(3){padding-left:0;border-left:0}}
    @media(max-width:760px){.shell{width:min(100% - 30px,620px)}.topbar{height:52px}.top-meta{gap:8px}.intro{grid-template-columns:1fr;align-items:start;padding:34px 0 24px;gap:22px}.intro h1{font-size:clamp(32px,9vw,46px)}.summary{gap:18px}.summary-item strong{font-size:24px}.overview{grid-template-columns:1fr 1fr;margin-bottom:34px}.overview-panel{padding:18px 12px 18px 0}.overview-panel+.overview-panel{padding-left:14px}.overview-panel:first-child{grid-column:1/-1;padding-right:0;border-bottom:1px solid var(--line)}.overview-panel:nth-child(2){padding-left:0;border-left:0}.panel-title{font-size:19px}.path-heading{grid-template-columns:1fr auto;gap:10px}.breadcrumbs{grid-column:1/-1;grid-row:2}.path-count{grid-column:2;grid-row:1}.capture-grid{grid-template-columns:1fr}.path-group{margin-bottom:36px}.lower-grid{grid-template-columns:1fr;gap:30px;margin:40px 0 48px}.edge-list{grid-template-columns:1fr}}
    @media(max-width:380px){.shell{width:calc(100% - 24px)}.top-meta{font-size:9px}.brand{font-size:10px;letter-spacing:.1em}.intro h1{font-size:32px}.overview-panel{padding-right:8px}.overview-panel+.overview-panel{padding-left:9px}.panel-title{font-size:17px}.state-heading{padding:13px 12px 10px}.state-details{padding:12px}.probability-row{grid-template-columns:minmax(58px,1fr) 40px minmax(42px,1fr);gap:6px}.artifacts{gap:5px}.artifacts a{padding-inline:6px;font-size:9px}}
    @media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*,*::before,*::after{transition:none!important}}
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar"><div class="brand"><span class="brand-mark" aria-hidden="true">J</span><span>Jev / Gallery</span></div><div class="top-meta"><span>Journey review</span>${runLink}</div></header>
    <main>
      <section class="intro" aria-labelledby="page-title"><div><p class="eyebrow">Run review / visual evidence</p><h1 id="page-title">${escapeHtml(title)}</h1><p class="intro-copy">A compact field guide to the captured journey: compare viewports, follow navigation, and inspect the decisions behind each state.</p></div><div class="summary" aria-label="Run summary"><div class="summary-item"><strong>${run.states.length}</strong><span>States</span></div><div class="summary-item"><strong>${groups.size}</strong><span>Paths</span></div><div class="summary-item"><strong>${run.edges.length}</strong><span>Transitions</span></div></div></section>
      <section class="overview" aria-label="Goal and findings">
        <section class="overview-panel"><p class="eyebrow">Review goal</p><h2 class="panel-title">What we set out to learn</h2><p class="goal-copy">${escapeHtml(run.goal)}</p></section>
        <section class="overview-panel"><p class="eyebrow">Observed coverage</p><h2 class="panel-title">Goal coverage</h2>${coverageMarkup}</section>
        <section class="overview-panel"><p class="eyebrow">Stops &amp; failures</p><h2 class="panel-title">Where it breaks</h2>${renderList(run.stops, "No stops recorded.")}</section>
        <section class="overview-panel"><p class="eyebrow">Not reached</p><h2 class="panel-title">Missed opportunities</h2><div class="missed-list">${renderList(run.missed, "No missed items recorded.")}</div></section>
      </section>
      <section aria-label="Capture review"><p class="eyebrow">Screens &amp; decisions</p><h2 class="panel-title" style="margin-top:5px;margin-bottom:22px">Compare the journey</h2>${groupsMarkup || `<p class="empty-note">No states were captured.</p>`}</section>
      <section class="lower-grid" aria-label="Navigation and source">
        <section><p class="eyebrow">Journey map</p><h2>Navigation &amp; failures</h2>${edgesMarkup}</section>
        <section><p class="eyebrow">Source</p><h2>Run origin</h2><p class="goal-copy">${renderSiteLink(run.url, "source-url")}</p><p class="empty-note" style="margin-top:12px">Rendered captures are evidence only. HTML artifacts are untrusted and offered as downloads; they are never embedded or executed in this review.</p></section>
      </section>
    </main>
    <footer class="footer"><span>Jev Gallery · static review sheet</span><span>${run.states.length} captured ${run.states.length === 1 ? "state" : "states"}</span></footer>
  </div>
</body>
</html>`;
}
