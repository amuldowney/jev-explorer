import test from "node:test";
import assert from "node:assert/strict";
import type { SystemOneRequest } from "@typesafe-ai/sdk";
import { rank, type RankOptions } from "./ranking.ts";

function judged(request: SystemOneRequest, scoreValue = 2, supportValue = 0.6) {
  const answers: Record<string, unknown> = {};
  for (const key of Object.keys(request.questions)) {
    answers[key] = key.startsWith("relevance_")
      ? { type: "score", score: scoreValue }
      : { type: "noul", noul: supportValue };
  }
  return { answers };
}

function mock(
  respond: (request: SystemOneRequest, call: number) => unknown = (request) =>
    judged(request),
) {
  const requests: SystemOneRequest[] = [];
  const options: RankOptions = {
    systemOne: async (request) => {
      requests.push(request);
      return respond(request, requests.length);
    },
  };
  return { requests, options };
}

test("ranks verbatim evidence while keeping IDs and source URLs out of Jev requests", async () => {
  const { requests, options } = mock((request) => judged(request, 3, 0.8));
  const source = {
    id: "private-id-42",
    url: "https://private.example/path?token=secret",
    heading: "Pricing",
    text: "The annual plan costs $120 per year.",
  };

  const result = await rank("What does the annual plan cost?", [source], options);

  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.model, "jev-latest");
  const serializedRequest = JSON.stringify(requests[0]);
  assert(!serializedRequest.includes(source.id));
  assert(!serializedRequest.includes(source.url));
  assert(!serializedRequest.includes("token=secret"));
  assert.deepEqual(result.ranked, [
    {
      id: source.id,
      url: source.url,
      section: source.heading,
      excerpt: source.text,
      relevanceScore: 3,
      directSupportProbability: 0.8,
    },
  ]);
  assert.equal(result.limits.judgedChunks, 1);
  assert.equal(result.limits.omittedChunks, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
});

test("orders ranked excerpts by relevance, then direct-support probability", async () => {
  const { options } = mock((request) => {
    const answers: Record<string, unknown> = {};
    for (const key of Object.keys(request.questions)) {
      const index = Number(key.split("_")[1]);
      answers[key] = key.startsWith("relevance_")
        ? { type: "score", score: [3, 3, 4][index] }
        : { type: "noul", noul: [0.99, 0.4, 0.1][index] };
    }
    return { answers };
  });
  const passages = ["a", "b", "c"].map((id) => ({
    id,
    url: `https://${id}.test`,
    heading: `Section ${id}`,
    text: `Verbatim evidence from ${id}.`,
  }));

  const result = await rank("Find evidence.", passages, options);

  assert.deepEqual(result.ranked.map(({ id }) => id), ["c", "a", "b"]);
  assert.deepEqual(result.ranked.map(({ directSupportProbability }) => directSupportProbability), [0.1, 0.99, 0.4]);
  assert.equal(result.ranked[0]?.excerpt, passages[2]?.text);
});

test("batches at most 24 bounded chunks fairly across sources and reports omissions", async () => {
  const { requests, options } = mock();
  const chunk = (label: string, i: number) => `${label} chunk ${i}: billing terms. `.padEnd(1_200, ".");
  const first = Array.from({ length: 40 }, (_, i) => chunk("first", i)).join("");
  const second = Array.from({ length: 3 }, (_, i) => chunk("second", i)).join("");

  const result = await rank("billing terms", [
    { id: "first", url: "https://one.test", heading: "One", text: first },
    { id: "second", url: "https://two.test", heading: "Two", text: second },
  ], options);

  assert.equal(requests.length, 4);
  assert(result.limits.requests <= result.limits.maxRequests);
  assert(result.limits.submittedChunks <= 24);
  assert.equal(result.limits.submittedChunks, 24);
  assert.equal(result.limits.omittedChunks, result.limits.availableChunks - 24);
  const submitted = requests.flatMap((request) => {
    const state = request.state as { evidence: string[]; question: string };
    assert(state.evidence.length <= 6);
    assert(state.evidence.every((text) => text.length <= 1_200));
    assert.equal(state.question, "billing terms");
    return state.evidence;
  });
  assert.match(submitted[0], /^first chunk 0:/);
  assert.match(submitted[1], /^second chunk 0:/);
  assert.match(submitted[2], /^first chunk 1:/);
  assert.match(submitted[3], /^second chunk 1:/);
  assert.equal(
    result.limits.omissions
      .filter((item) => item.id === "second")
      .reduce((sum, item) => sum + item.chunks, 0),
    0,
  );
  assert.equal(
    result.limits.omissions
      .filter((item) => item.id === "first")
      .reduce((sum, item) => sum + item.chunks, 0),
    19,
  );
});

test("caps an oversized query and excludes malformed typed judgments with an omission", async () => {
  const { requests, options } = mock((request) => {
    const firstKey = Object.keys(request.questions)[0];
    return {
      answers: {
        [firstKey]: { type: "score", score: 9 },
      },
    };
  });
  const longQuestion = "x".repeat(1_500);
  const result = await rank(longQuestion, [
    { id: "bad", url: "https://bad.test", heading: "Bad", text: "Evidence text." },
  ], options);

  assert.equal(requests.length, 1);
  const state = requests[0].state as { question: string };
  assert.equal(state.question.length, 1_000);
  assert.equal(result.limits.maxQuestionChars, 1_000);
  assert.equal(result.limits.questionTruncated, true);
  assert.equal(result.ranked.length, 0);
  assert.equal(result.limits.omittedChunks, 1);
  assert.deepEqual(result.limits.omissions, [
    { id: "bad", chunks: 1, reason: "malformed-judgment" },
  ]);
  assert.equal(
    result.limits.omissions.reduce((sum, item) => sum + item.chunks, 0),
    result.limits.omittedChunks,
  );
});

test("does not call Jev when there is no non-empty evidence", async () => {
  let calls = 0;
  const result = await rank(
    "question",
    [{ id: "empty", url: "https://empty.test", heading: "Empty", text: "  " }],
    { systemOne: async () => { calls++; return {}; } },
  );

  assert.equal(calls, 0);
  assert.deepEqual(result.ranked, []);
  assert.equal(result.limits.requests, 0);
});
