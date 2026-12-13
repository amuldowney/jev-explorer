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
