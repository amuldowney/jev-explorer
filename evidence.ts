import { load, type CheerioAPI } from "cheerio";

export type Evidence = {
  content: {
    title: string;
    author: string;
    published: string;
    updated: string;
    text: string;
    quotes: string[];
  };
  sections: { heading: string; text: string; table?: number }[];
  links: { label: string; href: string }[];
  tables: string[][][];
  gated: boolean;
};

const TABLES = "table,[role=table],[role=grid],.ReactTable";
const ROWS = "tr,[role=row],.rt-tr";
const CELLS =
  "td,th,[role=cell],[role=gridcell],[role=rowheader],[role=columnheader],.rt-td,.rt-th";
const GATE_MARKER =
  /paywall|subscriber[-_ ]?only|subscription[-_ ]?wall|subscription[-_ ]?required|premium[-_ ]?(?:only|content)|\bgated\b|sign[-_ ]?in[-_ ]?required|login[-_ ]?required/i;
const GATE_CUES = [
  /\b(?:please\s+)?(?:sign|log)\s+in\b.{0,60}\b(?:to\s+(?:continue|read|view|access|unlock)|before\s+(?:reading|continuing)|required)\b/i,
  /\b(?:sign|log)\s+in\s+(?:is\s+)?required\b/i,
  /\b(?:subscribe|subscription)\b.{0,60}\b(?:to\s+(?:continue|read|access|unlock)|required|only)\b/i,
  /\b(?:subscribers|members)\s+only\b/i,
  /\b(?:premium|subscriber|members?)\s+content\b/i,
  /\b(?:article|story|content)\s+(?:is\s+)?(?:only\s+available\s+to|available\s+to)\s+(?:paid\s+)?(?:subscribers|members)\b/i,
  /\b(?:unlock|subscribe)\s+(?:this\s+)?(?:article|story|content)\b/i,
  /\b(?:continue reading|read the full (?:article|story))\b.{0,60}\b(?:subscribe|sign in|log in)\b/i,
  /\b(?:you need|you must have)\s+(?:a\s+)?(?:paid\s+)?(?:subscription|membership|subscriber account)\b/i,
  /\byou(?:'ve| have)\s+reached\s+(?:your\s+)?(?:free\s+)?(?:article|reading)\s+(?:limit|allowance)\b/i,
];

function normalize(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function makeDom(html: string, stripNavigation = true): CheerioAPI {
  const $ = load(html);
  const hiddenSelectors = new Set<string>();
  $("style").each((_index, element) => {
    const css = $(element).text();
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (
        !/(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|content-visibility\s*:\s*hidden|opacity\s*:\s*0)/i.test(
          rule[2],
        )
      ) {
        continue;
      }
      for (const selector of rule[1].split(",")) {
        const candidate = selector.trim();
        if (candidate && !candidate.startsWith("@"))
          hiddenSelectors.add(candidate);
      }
    }
  });
  for (const selector of hiddenSelectors) {
    try {
      $(selector).remove();
    } catch {
      // Unsupported CSS selectors cannot be evaluated by the static parser.
    }
  }
  $("script,style,template,noscript,svg,canvas,iframe").remove();

  $("*").each((_index, element) => {
    const node = $(element);
    const style = node.attr("style") ?? "";
    const classes = (node.attr("class") ?? "").toLowerCase().split(/\s+/);
    const isHidden =
      node.is("[hidden], [inert], [aria-hidden=true], [data-hidden=true]") ||
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|content-visibility\s*:\s*hidden|opacity\s*:\s*0)(?:\s*!important)?\s*(?:;|$)/i.test(
        style,
      ) ||
      classes.some((name) =>
        [
          "hidden",
          "d-none",
          "is-hidden",
          "u-hidden",
          "visually-hidden",
          "sr-only",
          "screen-reader-only",
          "invisible",
        ].includes(name),
      );
    if (isHidden) node.remove();
  });

  if (stripNavigation) {
    $(
      "nav,[role=navigation],[role=search],[role=menu],[role=menubar],[role=toolbar],[role=tablist],.breadcrumb,.breadcrumbs,[aria-label*=breadcrumb i]",
    ).remove();
    $("header,footer").each((_index, element) => {
      const node = $(element);
      if (!node.parents("article,main,[role=main]").length) node.remove();
    });
  }
  return $;
}

function isGate($: CheerioAPI, text: string): boolean {
  let explicitGate = false;
  $("[data-paywall],[data-gated]").each((_index, element) => {
    const node = $(element);
    const values = [node.attr("data-paywall"), node.attr("data-gated")].filter(
      (value): value is string => value !== undefined,
    );
    if (
      values.some(
        (value) => !["false", "0", "no"].includes(value.toLowerCase()),
      )
    ) {
      explicitGate = true;
    }
  });
  if (explicitGate) return true;
  let marker = false;
  $("[class],[id]").each((_index, element) => {
    const value = `${$(element).attr("class") ?? ""} ${$(element).attr("id") ?? ""}`;
    if (GATE_MARKER.test(value)) marker = true;
  });
  return marker || GATE_CUES.some((cue) => cue.test(text));
}

function supported(value: string, visibleText: string | undefined): boolean {
  const candidate = normalize(value);
  return Boolean(
    candidate &&
    (visibleText === undefined || normalize(visibleText).includes(candidate)),
  );
}

function valueIfSupported(
  value: string | undefined,
  visibleText: string | undefined,
): string {
  const candidate = normalize(value ?? "");
  return supported(candidate, visibleText) ? candidate : "";
}

function contentRoot($: CheerioAPI) {
  const articles = $("article")
    .toArray()
    .filter((element) => !$(element).parents("article").length);
  if (articles.length) {
    const largest = articles.reduce((best, current) =>
      normalize($(current).text()).length > normalize($(best).text()).length
        ? current
        : best,
    );
    return $(largest);
  }
  const main = $("main,[role=main]").first();
  return main.length ? main : $("body");
}

function textOf($: CheerioAPI, selector: string): string {
  return normalize($(selector).first().text());
}

function metadata(
  $: CheerioAPI,
  root: ReturnType<CheerioAPI>,
  visibleText: string | undefined,
) {
  const h1 = normalize(root.find("h1").first().text());
  const title =
    h1 ||
    $("meta[property='og:title'],meta[name='twitter:title']")
      .first()
      .attr("content") ||
    textOf($, "title");

  const byline = root
    .find("[rel=author],[itemprop=author],[class*=byline]")
    .first();
  const authorRaw =
    normalize(byline.text()) ||
    $("meta[name=author],meta[property='article:author']")
      .first()
      .attr("content") ||
    "";
  const author = normalize(authorRaw).replace(/^by\s+/i, "");

  const publishedTime = root
    .find("time[itemprop=datePublished],time[pubdate],time")
    .filter(
      (_index, element) =>
        !$(element)
          .attr("itemprop")
          ?.match(/modified/i),
    )
    .first();
  const publishedMeta = $(
    "meta[property='article:published_time'],meta[name=date],meta[name=publish_date]",
  )
    .first()
    .attr("content");
  const published =
    normalize(publishedTime.text()) ||
    publishedTime.attr("datetime") ||
    publishedMeta ||
    "";

  const updatedTime = root
    .find(
      "time[itemprop=dateModified],[itemprop=dateModified] time,time[data-updated]",
    )
    .first();
  const updatedMeta = $(
    "meta[property='article:modified_time'],meta[name=last-modified],meta[name=updated]",
  )
    .first()
    .attr("content");
  const updated =
    normalize(updatedTime.text()) ||
    updatedTime.attr("datetime") ||
    updatedTime.attr("content") ||
    updatedMeta ||
    "";

  return {
    title: valueIfSupported(title, visibleText),
    author: valueIfSupported(author, visibleText),
    published: valueIfSupported(published, visibleText),
    updated: valueIfSupported(updated, visibleText),
  };
}

function quoteTexts(
  $: CheerioAPI,
  root: ReturnType<CheerioAPI>,
  visibleText: string | undefined,
): string[] {
  const quotes: string[] = [];
  root.find("blockquote").each((_index, element) => {
    const quote = normalize($(element).text());
    if (supported(quote, visibleText) && !quotes.includes(quote)) {
      quotes.push(quote);
    }
  });
  root.find("q").each((_index, element) => {
    if ($(element).parents("blockquote").length) return;
    const quote = normalize($(element).text());
    if (supported(quote, visibleText) && !quotes.includes(quote)) {
      quotes.push(quote);
    }
  });
  return quotes;
}

function links(
  $: CheerioAPI,
  pageDom: CheerioAPI,
  root: ReturnType<CheerioAPI>,
  url: string,
  visibleText: string | undefined,
) {
  const contentLinkKeys = new Set(
    root
      .find("a")
      .toArray()
      .map(
        (anchor) =>
          `${normalize($(anchor).text())}\n${$(anchor).attr("href") ?? ""}`,
      ),
  );
  const anchors = pageDom("a")
    .toArray()
    .filter((anchor) => {
      const node = pageDom(anchor);
      const label = normalize(node.text());
      const href = node.attr("href") ?? "";
      return (
        contentLinkKeys.has(`${label}\n${href}`) ||
        /match[\s_-]*report/i.test(`${label} ${href}`)
      );
    });

  const found: { label: string; href: string }[] = [];
  const seen = new Set<string>();
  for (const anchor of anchors) {
    const node = pageDom(anchor);
    const label = normalize(node.text());
    const rawHref = node.attr("href")?.trim();
    if (!label || !rawHref || !supported(label, visibleText)) continue;
    try {
      const resolved = new URL(rawHref, url);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:")
        continue;
      const href = resolved.href;
      const key = `${label}\n${href}`;
      if (!seen.has(key)) {
        seen.add(key);
        found.push({ label, href });
      }
    } catch {
      // Invalid base URLs and malformed hrefs are not evidence links.
    }
  }
  return found;
}

export function tables(html: string): string[][][] {
  const $ = makeDom(html);
  return tableSections($).map((t) => t.rows);
}

function tableSections($: CheerioAPI, visibleText?: string) {
  const visible =
    visibleText === undefined ? undefined : normalize(visibleText);
  const result: { heading: string; rows: string[][] }[] = [];
  let heading = "";
  $(`h1,h2,h3,h4,h5,h6,${TABLES}`).each((_, el) => {
    const node = $(el);
    if (node.parents(TABLES).length) return;
    if (!node.is(TABLES)) {
      heading = valueIfSupported(node.text(), visibleText);
      return;
    }
    const rows = node
      .find(ROWS)
      .toArray()
      .filter((row) => !$(row).parents(ROWS).length)
      .map((row) =>
        $(row)
          .find(CELLS)
          .toArray()
          .filter((cell) => $(cell).closest(ROWS)[0] === row)
          .map((cell) => normalize($(cell).text())),
      )
      .filter(
        (row) =>
          row.length &&
          (visible === undefined ||
            row.every((cell) => !cell || visible.includes(cell))),
      );
    if (!rows.length) return;
    const label =
      node.find("caption").first().text() ||
      (rows[0].length === 1 ? rows[0][0] : "");
    result.push({
      heading:
        valueIfSupported(label, visibleText) ||
        heading ||
        `Table ${result.length + 1}`,
      rows,
    });
  });
  return result;
}

export function extractEvidence(
  html: string,
  url: string,
  visibleText?: string,
): Evidence {
  const $ = makeDom(html);
  const pageDom = makeDom(html, false);
  const pageText = normalize(
    visibleText === undefined ? $("body").text() : visibleText,
  );
  const gated = isGate($, pageText);
  const root = contentRoot($);
  const fields = metadata($, root, visibleText);
  const extractedLinks = links($, pageDom, root, url, visibleText);

  if (gated) {
    return {
      content: { ...fields, text: "", quotes: [] },
      sections: [],
      links: extractedLinks.filter((link) =>
        /match[\s_-]*report/i.test(`${link.label} ${link.href}`),
      ),
      tables: [],
      gated: true,
    };
  }

  const paragraphs: string[] = [];
  const sections: { heading: string; paragraphs: string[] }[] = [];
  let current: { heading: string; paragraphs: string[] } = {
    heading: "",
    paragraphs: [],
  };
  const flush = () => {
    if (current.paragraphs.length) sections.push(current);
  };

  root.find("h1,h2,h3,h4,h5,h6,p,blockquote").each((_index, element) => {
    const node = $(element);
    const tag = (element as { tagName?: string }).tagName?.toLowerCase() ?? "";
    if (tag === "h1") return;
    if (/^h[2-6]$/.test(tag)) {
      flush();
      current = {
        heading: valueIfSupported(node.text(), visibleText),
        paragraphs: [],
      };
      return;
    }
    if (
      tag === "p" &&
      node.closest("[rel=author],[itemprop=author],[class*=byline]").length
    )
      return;
    if (tag === "blockquote" && node.find("p").length) return;
    const paragraph = normalize(node.text());
    if (!supported(paragraph, visibleText)) return;
    paragraphs.push(paragraph);
    current.paragraphs.push(paragraph);
  });
  flush();

  const sectionOutput = sections.map(({ heading, paragraphs: text }) => ({
    heading,
    text: text.join(" "),
  }));
  const text = paragraphs.join(" ");
  const extractedTables = tableSections($, visibleText);

  return {
    content: {
      ...fields,
      text,
      quotes: quoteTexts($, root, visibleText),
    },
    sections: [
      ...sectionOutput,
      ...extractedTables.map(({ heading, rows }, i) => ({
        heading,
        table: i + 1,
        text: rows.map((row) => row.join(" | ")).join("\n"),
      })),
    ],
    links: extractedLinks,
    tables: extractedTables.map((t) => t.rows),
    gated: false,
  };
}
