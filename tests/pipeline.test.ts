import assert from "node:assert/strict";
import test from "node:test";
import { processNote } from "../src/pipeline.js";

const extraction = {
  note_type: "brain_dump",
  project: "Java Algorithms",
  summary: "Study algorithms in Java for a test on February 2, 2027.",
  follow_up_question: "Which topics are included on the test?",
  action_items: [{
    task: "Study algorithms in Java",
    category: "deadline",
    owner: null,
    due_date: "2027-02-02",
    priority: "medium",
    status: "todo",
    needs_clarification: false,
    clarification_reason: null,
  }],
};

test("classifies and extracts a note in one model request", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.OPENROUTER_API_KEY;
  let calls = 0;
  process.env.OPENROUTER_API_KEY = "test-key";
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(extraction) } }],
    }), { status: 200 });
  };

  try {
    const result = await processNote(
      "study algorithms in java for test 02 feb 2027",
      [],
      "2026-12-23",
    );
    assert.equal(result.output?.note_type, "brain_dump");
    assert.equal(result.output?.action_items[0]?.due_date, "2027-02-02");
    assert.equal(result.rerouted, false);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = originalKey;
  }
});
