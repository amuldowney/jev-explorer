import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { once } from "node:events";
import { session, observe, press } from "./browser.ts";

test("only scoped navigation and display actions; dialog changes fingerprint, writes denied", async (t) => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, {
        Location:
          "http://localhost:" +
          (server.address() as { port: number }).port +
          "/escaped",
      });
      res.end();
      return;
    }
    requests.push(req.url!);
    requests.push(req.method!);
    res.setHeader("content-type", "text/html");
    res.end(`
      <a href="/guide">Guide</a><a href="https://example.org">Leave</a>
      <button onclick="document.querySelector('dialog').showModal()">Compare plans</button>
      <button>Delete</button><form><button>More</button></form><dialog>Prices</dialog>`);
  }).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await session(b, url, "desktop", 60, []);
  await p.goto(url);
  const a = await observe(p);
  assert.deepEqual(
    a.actions.map((x) => x.label),
    ["link: Guide", "button: Compare plans"],
  );
  await p.evaluate(() => fetch("/write", { method: "POST" }).catch(() => null));
  assert(!requests.includes("POST"));
  await p.evaluate(() => fetch("/redirect").catch(() => null));
  assert(!requests.includes("/escaped"));
  await p
    .locator("button")
    .first()
    .evaluate((el) => (el.textContent = "Delete"));
  await assert.rejects(press(p, a.actions[1]));
  await p
    .locator("button")
    .first()
    .evaluate((el) => (el.textContent = "Compare plans"));
  await press(p, (await observe(p)).actions[1]);
  const d = await observe(p);
  assert.notEqual(a.key, d.key);
  assert.match(d.snapshot, /Prices/);
  assert.deepEqual(d.actions, []);
});

test("approved data origin can populate a delayed table but not load scripts, navigate or write", async (t) => {
  const hits: string[] = [];
  const api = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    res.setHeader("Access-Control-Allow-Origin", "*");
    setTimeout(() => res.end("Final 21–16"), 600);
  }).listen(0, "127.0.0.1");
  await once(api, "listening");
  const origin = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  const site = createServer((_, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      `<script src="${origin}/script"></script><h1>Loading</h1><script>fetch('${origin}/stats').then(r=>r.text()).then(s=>document.querySelector('h1').textContent=s).catch(()=>{});fetch('${origin}/write',{method:'POST'}).catch(()=>{})</script>`,
    );
  }).listen(0, "127.0.0.1");
  await once(site, "listening");
  t.after(() => {
    api.close();
    site.close();
  });
  const url = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await session(b, url, "desktop", 30, [], [origin]);
  await p.goto(url);
  assert.match((await observe(p)).snapshot, /Final 21–16/);
  await assert.rejects(p.goto(origin + "/page"));
  assert.deepEqual(hits, ["GET /stats"]);
});

test("plain same-origin links in forms navigate without submitting the form", async (t) => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.setHeader("content-type", "text/html");
    res.end(
      req.url === "/"
        ? `<form action="/write" method="post"><a href="/guide">Guide</a></form>
           <form onsubmit="fetch('/write',{method:'POST'})"><a href="/handler">Handler</a></form>
           <form><input name="q"><a href="/control">Control</a></form>
           <a href="javascript:fetch('/write',{method:'POST'})">Script URL</a>
           <a href="/guide" download>Download</a>
           <a href="/guide" onclick="fetch('/write',{method:'POST'})">Scripted</a>
           <a href="https://example.org/guide">Off origin</a>
           <button>Delete</button>`
        : `<h1>Guide</h1>`,
    );
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await session(b, url, "desktop", 20, []);
  await p.goto(url);
  const screen = await observe(p);
  assert.deepEqual(
    screen.actions.map((action) => action.label),
    ["link: Guide"],
  );
  await press(p, screen.actions[0]);
  assert.equal(new URL(p.url()).pathname, "/guide");
  assert.deepEqual(requests, ["GET /", "GET /guide"]);
});

test("blocked cross-origin requests do not consume the allowed GET budget", async (t) => {
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(
      req.url === "/" ? `<a href="/next">Next</a>` : `<h1>Next page</h1>`,
    );
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const b = await chromium.launch();
  t.after(() => b.close());
  const blocked: string[] = [];
  const p = await session(b, url, "desktop", 4, blocked);
  await p.goto(url);
  await p.evaluate(
    async (otherOrigin) => {
      await Promise.all(
        Array.from({ length: 20 }, () =>
          fetch(`${otherOrigin}/blocked`).catch(() => null),
        ),
      );
    },
    url.replace("127.0.0.1", "localhost").replace(/\/$/, ""),
  );
  const action = (await observe(p)).actions[0];
  assert.ok(action);
  await press(p, action);
  assert.equal(new URL(p.url()).pathname, "/next");
  assert(!blocked.includes("Request budget reached"));
});

test("allowed GET exhaustion retains its exact diagnostic marker", async (t) => {
  const server = createServer((_, res) => {
    res.setHeader("content-type", "text/html");
    res.end("<h1>Local page</h1>");
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const b = await chromium.launch();
  t.after(() => b.close());
  const blocked: string[] = [];
  const p = await session(b, url, "desktop", 1, blocked);
  await p.goto(url);
  await assert.rejects(p.goto(`${url}extra`));
  assert.deepEqual(blocked, ["Request budget reached"]);
});

test("repeated blocked requests are represented by bounded aggregate diagnostics", async (t) => {
  const server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<h1>Local page</h1>`);
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const b = await chromium.launch();
  t.after(() => b.close());
  const blocked: string[] = [];
  const p = await session(b, url, "desktop", 100, blocked);
  await p.goto(url);
  await p.evaluate(
    async (otherOrigin) => {
      await Promise.all([
        ...Array.from({ length: 20 }, () =>
          fetch(`${otherOrigin}/blocked`).catch(() => null),
        ),
        ...Array.from({ length: 60 }, (_, i) =>
          fetch(`${otherOrigin}/blocked/${i}`).catch(() => null),
        ),
      ]);
    },
    url.replace("127.0.0.1", "localhost").replace(/\/$/, ""),
  );
  assert.ok(blocked.length <= 50);
  assert.equal(
    blocked.filter((item) => item.endsWith("/blocked (20 requests)")).length,
    1,
  );
  assert.ok(
    blocked.some((item) => item.startsWith("Additional blocked requests:")),
  );
});

test("full page captures below-fold content in a scrolling body", async (t) => {
  const { capture } = await import("./browser.ts");
  const { output } = await import("./explorer.ts");
  const { readFile, rm } = await import("node:fs/promises");
  const dir = await output();
  t.after(() => rm(dir, { recursive: true }));
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage({ viewport: { width: 500, height: 300 } });
  await p.setContent(
    "<style>html{height:100%;overflow:scroll}body{height:100%;margin:0;overflow:auto}div{height:800px;background:red}</style><div>Scores</div>",
  );
  await capture(p, await observe(p), dir);
  const png = await readFile(dir + "/full-page.png");
  const pixel = await p.evaluate(async (data) => {
    const img = new Image();
    img.src = "data:image/png;base64," + data;
    await img.decode();
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.drawImage(img, 0, -700);
    return Array.from(ctx.getImageData(20, 0, 1, 1).data);
  }, png.toString("base64"));
  assert.deepEqual(pixel, [255, 0, 0, 255]);
});

test("server-rendered schedule form with hidden state exposes only plain report URLs", async (t) => {
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage();
  await p.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<form method="post"><input type="hidden" name="state" value="private"><a href="/report?game=1">Match Report</a><a href="/report?game=2">Match: Two</a><a href="/post" onclick="this.form.submit()">Submit</a></form>`,
    }),
  );
  await p.goto("https://example.org/schedule");
  const { actions } = await observe(p);
  assert.deepEqual(
    actions.map((a) => a.label),
    ["link: Match Report", "link: Match: Two"],
  );
});

test("ordinary application links keep client-side navigation outside forms", async (t) => {
  const b = await chromium.launch();
  t.after(() => b.close());
  const p = await b.newPage();
  await p.route("**/*", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<a href="/item">Item</a><script>document.querySelector('a').addEventListener('click',e=>{e.preventDefault();document.body.textContent='Opened in place'})</script>`,
    }),
  );
  await p.goto("https://example.org/");
  await press(p, (await observe(p)).actions[0]);
  assert.equal(await p.locator("body").innerText(), "Opened in place");
});
