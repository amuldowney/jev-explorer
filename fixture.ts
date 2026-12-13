import { createServer } from "node:http";
import { once } from "node:events";
export async function fixture() {
  const server = createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    const catalog = req.url === "/catalog";
    res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>${catalog ? "Catalog" : "Studio"}</title>
    <style>body{margin:9%;font:20px system-ui;color:#234;background:#f9f6ee}button,a{display:block;color:white;background:#275347;font:inherit;padding:.65em;margin-block:.4em;border:none}dialog{border:1px solid}</style>
    ${
      catalog
        ? "<h1>Print catalog</h1><p>Landscape prints • $24</p>"
        : `<h1>Studio</h1>
    <button onclick="document.querySelector('dialog').showModal()">Compare plans</button>
    <dialog><h2>Plan comparison</h2><p>Basic $5 vs Pro $10 per month</p></dialog>
    <a href="/catalog">Catalog</a><a href="/catalog">More prints</a>
    <button aria-expanded="false" onclick="this.ariaExpanded='true';document.querySelector('section').hidden=false">Menu</button>
    <section hidden><button role="tab" onclick="document.querySelector('article').hidden=false">Shipping</button></section>
    <article hidden>Free shipping on all prints</article><button>Delete</button>`
    }`);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`,
    close: () => server.close(),
  };
}
