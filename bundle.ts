import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { extractEvidence, type Evidence } from "./evidence.ts";
import { quality, type Quality } from "./quality.ts";
import type { Page } from "playwright";

export type Source = { id: string; url: string };
export type RecordQuality = Quality & {
  source: Source;
  provenance: "browser" | "static";
  capturedAt?: string;
};
export type Bundle = Evidence & { quality: RecordQuality };
const parts = ["sections", "tables", "links", "content"] as const;
function restricted(e: Evidence, q: Quality) {
  if (q.status === "ready" || (q.status === "unverified" && q.characters > 0))
    return e;
  return {
    gated: q.status === "gated",
    content: {
      title: e.content.title,
      author: "",
      published: "",
      updated: "",
      text: "",
      quotes: [],
    },
    sections: [],
    tables: [],
    links: [],
  };
}
export async function saveEvidence(
  page: Page,
  dir: string,
  source: Source,
  snapshot: string,
): Promise<Bundle> {
  // Strip hidden subtrees on a detached clone. Never mutate the page or run captured markup.
  const { html, visible } = await page.evaluate(() => {
    const clone = document.documentElement.cloneNode(true) as HTMLElement;
    const original = document.documentElement.querySelectorAll("*"),
      copy = clone.querySelectorAll("*");
    original.forEach((node, i) => {
      if (!document.body.contains(node)) return;
      const style = getComputedStyle(node);
      if (
        node.matches(
          "script,style,template,noscript,[hidden],[aria-hidden=true],input[type=hidden]",
        ) ||
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.opacity === "0" ||
        style.contentVisibility === "hidden"
      )
        copy[i].remove();
    });
    return { html: clone.outerHTML, visible: document.body.innerText };
  });
  const extracted = extractEvidence(html, source.url, visible);
  const q: RecordQuality = {
    ...(await quality(dir, snapshot, extracted.gated)),
    source,
    provenance: "browser",
    capturedAt: new Date().toISOString(),
  };
  const bundle = { ...restricted(extracted, q), quality: q };
  for (const part of [...parts, "quality"] as const)
    await writeFile(
      join(dir, part + ".json"),
      JSON.stringify(bundle[part], null, 2),
    );
  return bundle;
}
async function json(dir: string, key: string) {
  return JSON.parse(await readFile(join(dir, key + ".json"), "utf8"));
}
export async function loadBundle(
  dir: string,
  { id, url }: Source,
): Promise<Bundle> {
  let q: RecordQuality | undefined;
  try {
    q = await json(dir, "quality");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  if (q) {
    if (q.source.id !== id || q.source.url !== url)
      throw Error(`Evidence source mismatch: ${id}`);
    const [sections, tables, links, content] = await Promise.all(
      parts.map((part) => json(dir, part)),
    );
    return {
      ...restricted(
        { content, sections, tables, links, gated: q.status === "gated" },
        q,
      ),
      quality: q,
    };
  }
  const snapshot = await readFile(join(dir, "accessibility.yaml"), "utf8");
  const html = await readFile(join(dir, "rendered.html"), "utf8");
  const e = extractEvidence(html, url);
  const legacy: RecordQuality = {
    ...(await quality(dir, snapshot, e.gated)),
    provenance: "static",
    source: { id, url },
  };
  return { ...restricted(e, legacy), quality: legacy };
}
