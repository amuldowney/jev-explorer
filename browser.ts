import type { Browser, Page } from "playwright";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

export type Action = {
  ref: string;
  label: string;
  href: string;
  formLink?: boolean;
};
export async function session(
  browser: Browser,
  start: string,
  view: string,
  limit: number,
  blocked: string[],
  dataOrigins: string[] = [],
) {
  const origin = new URL(start).origin;
  const mobile = view === "mobile";
  const ctx = await browser.newContext({
    serviceWorkers: "block",
    acceptDownloads: false,
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  ctx.setDefaultTimeout(5000);
  const page = await ctx.newPage();
  ctx.on("page", (p) => {
    if (p !== page) void p.close().catch(() => {});
  });
  await ctx.routeWebSocket("**/*", (ws) => ws.close());
  let allowedRequests = 0;
  let blockedRequests = 0;
  const blockedDiagnostics = new Map<
    string,
    { index: number; count: number }
  >();
  let overflowCount = 0;
  let requestBudgetReached = false;
  // Blocked traffic has its own diagnostics cap and never spends the allowed GET budget.
  const blockedRequestBudget = 1000;
  const blockedDiagnosticLimit = 47;
  function recordBlocked(message: string) {
    if (blockedRequests >= blockedRequestBudget) {
      if (!blocked.includes("Blocked request budget reached"))
        blocked.push("Blocked request budget reached");
      return;
    }
    blockedRequests++;
    const previous = blockedDiagnostics.get(message);
    if (previous) {
      previous.count++;
      blocked[previous.index] = `${message} (${previous.count} requests)`;
    } else if (blockedDiagnostics.size < blockedDiagnosticLimit) {
      blockedDiagnostics.set(message, { index: blocked.length, count: 1 });
      blocked.push(message);
    } else {
      overflowCount++;
      const summary = `Additional blocked requests: ${overflowCount}`;
      const overflowIndex = blocked.findIndex((item) =>
        item.startsWith("Additional blocked requests:"),
      );
      if (overflowIndex === -1) blocked.push(summary);
      else blocked[overflowIndex] = summary;
    }
  }
  function recordRequestBudgetReached() {
    if (requestBudgetReached) return;
    requestBudgetReached = true;
    blocked.push("Request budget reached");
  }
  await ctx.route("**/*", async (route) => {
    const r = route.request(),
      u = new URL(r.url());
    const dataRead =
      dataOrigins.includes(u.origin) &&
      ["fetch", "xhr"].includes(r.resourceType()) &&
      !r.isNavigationRequest() &&
      !u.username &&
      !u.password;
    if (
      (u.origin !== origin && !dataRead) ||
      r.method() !== "GET" ||
      unsafe(u.pathname + u.search) ||
      (r.isNavigationRequest() && r.frame() !== page.mainFrame())
    ) {
      recordBlocked(`Blocked ${r.method()} ${u.origin}${u.pathname}`);
      return route.abort();
    }
    if (allowedRequests >= limit) {
      recordRequestBudgetReached();
      return route.abort();
    }
    allowedRequests++;
    // Surface each redirect to the browser rather than following it outside the policy.
    try {
      const response = await route.fetch({ maxRedirects: 0, timeout: 10000 });
      await route.fulfill({ response });
      await response.dispose();
    } catch {
      await route.abort().catch(() => {});
    }
  });
  return page;
}
function unsafe(text: string) {
  try {
    text = decodeURIComponent(text);
  } catch {
    return true;
  }
  return /delete|remove|destroy|logout|sign.?out|unsubscribe|checkout|purchase|order\b|buy\b|confirm|submit|save\b|reset|subscribe|download|sign.?up|register|add.to|pay\b|cancel|approve|accept|send\b|upload|disconnect/i.test(
    text,
  );
}
async function target(page: Page, ref: string, label: string) {
  const el = page.getByRef(ref);
  const info = await el.evaluate(
    (node) => {
      const a = node.closest("a");
      const form = a?.closest("form") ?? node.closest("form");
      const modal = document.querySelector(
        'dialog:modal,[role="dialog"][aria-modal="true"]:not([hidden])',
      );
      let scripted = false;
      for (
        let parent: Element | null = node;
        parent;
        parent = parent.parentElement
      ) {
        if (
          [...parent.attributes].some((attribute) =>
            /^on/i.test(attribute.name),
          )
        ) {
          scripted = true;
          break;
        }
      }
      return {
        href: a?.href ?? "",
        formLink: !!form,
        bad:
          (!!modal && !modal.contains(node)) ||
          !!node.closest("[download],[form],[disabled],[aria-disabled=true]") ||
          (form !== null &&
            (!a ||
              Array.from(form.elements).some(
                (el) => !el.matches('input[type="hidden"]'),
              ) ||
              [...form.attributes].some((attribute) =>
                /^on/i.test(attribute.name),
              ))) ||
          !!(
            a &&
            (!a.hasAttribute("href") ||
              a.hasAttribute("download") ||
              a.hasAttribute("ping") ||
              a.hasAttribute("form") ||
              (!!a.target && a.target !== "_self"))
          ) ||
          (!!a && scripted),
        display: node.matches(
          "summary,[role=tab],[aria-expanded],[aria-controls],[aria-haspopup]",
        ),
      };
    },
    undefined,
    { timeout: 600 },
  );
  if (info.bad || unsafe(label + " " + info.href)) return;
  if (info.href) {
    const u = new URL(info.href);
    if (
      u.origin !== new URL(page.url()).origin ||
      !/^https?:$/.test(u.protocol) ||
      u.username ||
      u.password
    )
      return;
  } else if (
    !info.display &&
    !/^button: (menu|navigation|open|close|view|more|show|hide|next|previous|compare|details|expand|collapse|learn|pricing|monthly|annual|yearly|back)\b/i.test(
      label,
    )
  )
    return;
  return { ref, label, href: info.href, formLink: info.formLink };
}
export async function observe(p: Page) {
  await p.waitForLoadState("domcontentloaded");
  await p.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(250);
  const snapshot = await p.ariaSnapshot({ mode: "ai" });
  const actions: Action[] = [];
  for (const [, role, name, ref] of snapshot.matchAll(
    /^\s*- '?(link|button|tab|menuitem|generic) "(.+?)" .*?\[ref=((?:f\d+)?e\d+)\]/gm,
  )) {
    const action = await target(p, ref, `${role}: ${name}`).catch(
      () => undefined,
    );
    if (action) actions.push(action);
    if (actions.length === 254) break;
  }
  const url = p.url(),
    title = await p.title();
  const stable = snapshot
    .replace(/ \[(?:ref=(?:f\d+)?e\d+|active|focused)\]/g, "")
    .replace(/\b\d\d?:\d\d(:\d\d)?\b/g, "TIME");
  const key = createHash("sha256")
    .update(url + "\n" + stable)
    .digest("hex");
  return { url, title, key, snapshot, actions };
}
export type Screen = Awaited<ReturnType<typeof observe>>;
export async function press(p: Page, a: Action) {
  const current = (await observe(p)).actions.find(
    (x) => x.ref === a.ref && x.label === a.label,
  );
  if (!current || current.href !== a.href || current.formLink !== a.formLink)
    throw Error("Target changed");
  if (current.href && current.formLink) {
    const target = new URL(current.href);
    const currentUrl = new URL(p.url());
    if (
      target.origin !== currentUrl.origin ||
      !/^https?:$/.test(target.protocol) ||
      target.username ||
      target.password
    )
      throw Error("Unsafe navigation target");
    await p.goto(target.href, { timeout: 5000 });
  } else {
    await p.getByRef(a.ref).click({ timeout: 2200 });
  }
}
export async function capture(p: Page, s: Screen, dir: string) {
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}/rendered.html`, await p.content());
  await writeFile(`${dir}/accessibility.yaml`, s.snapshot);
  await writeFile(`${dir}/actions.json`, JSON.stringify(s.actions, null, 2));
  // Chromium clips descendants of a viewport-height scrolling body even with fullPage.
  const scrollBody = await p.evaluate(
    () =>
      document.scrollingElement !== document.body &&
      document.body.scrollHeight > document.body.clientHeight &&
      /auto|scroll/.test(getComputedStyle(document.body).overflowY),
  );
  for (const fullPage of [false, true])
    await p.screenshot({
      path: `${dir}/${fullPage ? "full-page" : "viewport"}.png`,
      fullPage,
      style:
        fullPage && scrollBody
          ? "html,body { height:auto !important;max-height:none !important;overflow:visible !important }"
          : undefined,
      animations: "disabled",
    });
}
