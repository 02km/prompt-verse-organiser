import assert from "node:assert/strict";
import test from "node:test";
import { buildReferenceQuery, findReference, parseReferenceResponse } from "../src/references.js";

const studyNote = "study algorithm and problem solving in java for test 02 feb 2027";

test("builds a concise reference query without dates or filler words", () => {
  assert.equal(buildReferenceQuery(studyNote), "algorithm problem solving java");
});

test("skips reference lookup for ordinary personal errands", () => {
  assert.equal(buildReferenceQuery("pick up cable ties whenever I get a gap"), null);
});

test("falls back to a useful link when the search API is rate limited", async () => {
  const throttledFetch: typeof fetch = async () => new Response("rate limited", { status: 429 });
  const result = await findReference(studyNote, throttledFetch);
  assert.equal(result?.title, "Java algorithm practice exercises (GeeksforGeeks)");
  assert.equal(result?.url, "https://www.geeksforgeeks.org/java/java-exercises/");
});

test("parses a Wikipedia search result into a safe fixed-host URL", () => {
  const result = parseReferenceResponse({
    pages: [{ key: "Algorithm", title: "Algorithm", description: "Step-by-step procedure", excerpt: "An algorithm is a procedure." }],
  });
  assert.deepEqual(result, {
    title: "Algorithm",
    url: "https://en.wikipedia.org/wiki/Algorithm",
    excerpt: "Step-by-step procedure",
  });
});

test("searches for a reference and returns the first result", async () => {
  let requestedUrl = "";
  const fetcher: typeof fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({
      pages: [{ key: "Algorithm", title: "Algorithm", description: "A procedure", excerpt: "Article excerpt." }],
    }), { status: 200 });
  };
  const result = await findReference(studyNote, fetcher);
  assert.match(requestedUrl, /en\.wikipedia\.org\/w\/rest\.php\/v1\/search\/page/);
  assert.equal(result?.title, "Algorithm");
});
