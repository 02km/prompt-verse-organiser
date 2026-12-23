import assert from "node:assert/strict";
import test from "node:test";
import { isMetaTask, validateExtraction, withoutMetaTasks, type ExtractionOutput } from "../src/guardrails.js";

const note = "Sam will email the client tomorrow.";
const referenceDate = "2026-12-23";
const validOutput: ExtractionOutput = {
  note_type: "meeting",
  project: "Client Email",
  summary: "Sam will email the client tomorrow.",
  follow_up_question: null,
  action_items: [
    {
      task: "Email the client",
      owner: "Sam",
      due_date: "2026-12-24",
      priority: "medium",
      status: "todo",
      needs_clarification: false,
      clarification_reason: null,
    },
  ],
};

const encode = (value: unknown) => JSON.stringify(value);

test("filters process/meta tasks without removing real tasks", () => {
  const items = [
    { task: "Determine owner and due date" },
    { task: "Provide source note for extraction" },
    { task: "Ask for clarification" },
    { task: "Send the pricing PDF to Sam" },
    { task: "Ask the landlord about the garage door" },
  ];
  assert.equal(isMetaTask("Ask for clarification"), true);
  assert.deepEqual(withoutMetaTasks(items).map((item) => item.task), [
    "Send the pricing PDF to Sam",
    "Ask the landlord about the garage door",
  ]);
});

test("accepts a valid extraction wrapped in a JSON markdown fence", () => {
  const fenced = `\u0060\u0060\u0060json\n${encode(validOutput)}\n\u0060\u0060\u0060`;
  const result = validateExtraction(fenced, note, referenceDate);
  assert.equal(result.passed, true);
  assert.equal(result.data?.action_items[0]?.owner, "Sam");
});

test("rejects impossible calendar dates", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0]!.due_date = "2026-02-30";
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, false);
  assert.match(result.errors.join(" "), /valid calendar date/);
});

test("requires clarification when due date is missing", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0]!.category = "deadline";
  draft.action_items[0]!.due_date = null;
  draft.action_items[0]!.needs_clarification = false;
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, false);
  assert.match(result.errors.join(" "), /Missing due_date/);
});

test("does not require clarification for a missing owner when a due date is present", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0]!.owner = null;
  draft.action_items[0]!.needs_clarification = false;
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, true);
});

test("accepts an errand with no date and no clarification", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0] = {
    ...draft.action_items[0]!,
    task: "Pick up cable ties",
    category: "errand",
    due_date: null,
    needs_clarification: false,
    clarification_reason: null,
  };
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, true, result.errors.join("; "));
});

test("rejects a clarification flag on an errand or idea with no date", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0] = {
    ...draft.action_items[0]!,
    task: "Pick up cable ties",
    category: "errand",
    due_date: null,
    needs_clarification: true,
    clarification_reason: "No date given.",
  };
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, false);
  assert.match(result.errors.join(" "), /ready without a date/);
});

test("does not accept an owner name found only as a substring", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0]!.owner = "Sam";
  const result = validateExtraction(encode(draft), "Use the same template tomorrow.", referenceDate);
  assert.equal(result.passed, false);
  assert.match(result.errors.join(" "), /does not appear as a name/);
});

test("requires a clarification reason when clarification is flagged", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0]!.category = "deadline";
  draft.action_items[0]!.due_date = null;
  draft.action_items[0]!.needs_clarification = true;
  draft.action_items[0]!.clarification_reason = null;
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, false);
  assert.match(result.errors.join(" "), /clarification_reason/);
});

test("rejects an unnecessary clarification flag when owner and date are present", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0]!.needs_clarification = true;
  draft.action_items[0]!.clarification_reason = "Needs review.";
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, false);
  assert.match(result.errors.join(" "), /must be false when due_date is present/);
});

test("rejects a real calendar date that is unsupported by the source note", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0]!.owner = null;
  draft.action_items[0]!.needs_clarification = true;
  draft.action_items[0]!.clarification_reason = "No owner named.";
  const result = validateExtraction(encode(draft), "Sam will email the client when convenient.", referenceDate);
  assert.equal(result.passed, false);
  assert.match(result.errors.join(" "), /not supported by a date in the source note/);
});

test("rejects a due date that does not match the relative date in the source", () => {
  const draft = structuredClone(validOutput);
  draft.action_items[0]!.due_date = "2026-12-25";
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, false);
  assert.match(result.errors.join(" "), /not supported by a date in the source note/);
});

test("resolves weekday references relative to the injected date", () => {
  const fridayDraft = structuredClone(validOutput);
  fridayDraft.action_items[0]!.due_date = "2026-12-25";
  assert.equal(validateExtraction(encode(fridayDraft), "Sam will email the client by Friday.", referenceDate).passed, true);

  const mondayDraft = structuredClone(validOutput);
  mondayDraft.action_items[0]!.due_date = "2026-12-28";
  assert.equal(validateExtraction(encode(mondayDraft), "Sam will email the client before Monday.", referenceDate).passed, true);
});

test("recognizes day-month-year dates written with abbreviated month names", () => {
  const source = "study algorithm and problem solving in java for test 02 feb 2027";
  const draft: ExtractionOutput = {
    note_type: "brain_dump",
    project: "Java Algorithms",
    summary: "Study algorithms and problem solving in Java for a test on February 2, 2027.",
    follow_up_question: null,
    action_items: [{
      task: "Study algorithms and problem solving in Java",
      owner: null,
      due_date: "2027-02-02",
      priority: "medium",
      status: "todo",
      needs_clarification: false,
      clarification_reason: null,
    }],
  };
  const result = validateExtraction(encode(draft), source, referenceDate);
  assert.equal(result.passed, true, result.errors.join("; "));
});

test("accepts explicit schedule date, time, location, and effort estimate", () => {
  const source = "Sam will study tomorrow at 09:30 in the library for 30 minutes, due Friday.";
  const draft = structuredClone(validOutput);
  Object.assign(draft.action_items[0]!, {
    task: "Study algorithms",
    due_date: "2026-12-25",
    planned_date: "2026-12-24",
    planned_time: "09:30",
    location: "library",
    estimated_minutes: 30,
    estimate_source: "user",
    estimate_confidence: "high",
  });
  const result = validateExtraction(encode(draft), source, referenceDate);
  assert.equal(result.passed, true, result.errors.join("; "));
  const item = result.data?.action_items[0] as unknown as Record<string, unknown>;
  assert.equal(item.planned_date, "2026-12-24");
  assert.equal(item.estimated_minutes, 30);
});

test("accepts one concise proactive follow-up question", () => {
  const draft = { ...structuredClone(validOutput), follow_up_question: "Which topics are included on the test?" };
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, true);
  assert.equal(result.data?.follow_up_question, "Which topics are included on the test?");
});

test("rejects summaries longer than two sentences", () => {
  const draft = structuredClone(validOutput);
  draft.summary = "First sentence. Second sentence. Third sentence.";
  const result = validateExtraction(encode(draft), note, referenceDate);
  assert.equal(result.passed, false);
  assert.match(result.errors.join(" "), /keep it to 1-2/);
});
