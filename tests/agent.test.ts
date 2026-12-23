import assert from "node:assert/strict";
import test from "node:test";
import { conductResearch } from "../src/agent.js";
import type { StoredTask } from "../src/db.js";

const task: StoredTask = {
  id: 12,
  parent_task_id: null,
  project: "Java Algorithms",
  task: "Study algorithms in Java",
  owner: null,
  due_date: "2027-02-02",
  planned_date: null,
  planned_time: null,
  location: null,
  estimated_minutes: null,
  estimate_source: null,
  estimate_confidence: null,
  priority: "high",
  status: "todo",
  needs_clarification: true,
  clarification_reason: "Planning context missing.",
  intake_category: "deadline",
  intake_status: "ready",
  missing_slots: [],
  research_status: "queued",
  agent_summary: null,
  reference_links: [],
  created_at: "2026-12-23T00:00:00.000Z",
};

test("repairs one malformed research response and only retries once", async () => {
  const originalKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  let calls = 0;
  const validDraft = {
    summary: "Review arrays, then do practice problems.",
    follow_up_question: null,
    subtasks: [{ task: "Practice arrays", estimated_minutes: null, estimate_confidence: null }],
  };
  const fetcher: typeof fetch = async () => {
    calls += 1;
    const content = calls === 1 ? "{broken" : JSON.stringify(validDraft);
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  };
  try {
    const result = await conductResearch(task, "Break this down", {
      fetcher,
      search: async () => null,
    });
    assert.equal(calls, 2);
    assert.equal(result.subtasks[0]?.task, "Practice arrays");
  } finally {
    if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = originalKey;
  }
});

test("researches a task, keeps its source link, and returns a small breakdown", async () => {
  const originalKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  let calls = 0;
  let userPayload = "";
  const fetcher: typeof fetch = async (_input, init) => {
    calls += 1;
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
    userPayload = body.messages.find((message) => message.role === "user")?.content ?? "";
    const modelContent = {
      summary: "Start with arrays and sorting, then practice timed problems.",
      follow_up_question: "How much time can you study per session, and where?",
      subtasks: [
        { task: "Review array traversal and searching", estimated_minutes: 30, estimate_confidence: "medium" },
        { task: "Practice sorting algorithms", estimated_minutes: null, estimate_confidence: null },
      ],
    };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(modelContent) } }] }), { status: 200 });
  };
  const search = async () => ({ title: "Java Exercises", url: "https://example.com/java", excerpt: "Practice includes arrays and sorting." });

  try {
    const result = await conductResearch(task, "Find a practical preparation plan", { fetcher, search });
    assert.equal(calls, 1);
    assert.match(userPayload, /Java Exercises/);
    assert.equal(result.references[0]?.url, "https://example.com/java");
    assert.equal(result.subtasks.length, 2);
    assert.equal(result.subtasks[0]?.estimated_minutes, null);
    assert.match(result.follow_up_question ?? "", /where|location/i);
  } finally {
    if (originalKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = originalKey;
  }
});
