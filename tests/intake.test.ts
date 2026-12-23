import assert from "node:assert/strict";
import test from "node:test";
import { assessIntake, inferCategory, parseIntakeReply } from "../src/intake.js";

test("infers the four intake categories from the task and its dates", () => {
  assert.equal(inferCategory({ task: "Send the pricing PDF to Sam", category: "deadline", due_date: "2026-12-25" }), "deadline");
  assert.equal(inferCategory({ task: "Sync with Sam", due_date: "2026-12-24", planned_time: "15:00" }), "event");
  assert.equal(inferCategory({ task: "Buy cable ties" }), "errand");
  assert.equal(inferCategory({ task: "Maybe add Whisper later" }), "idea");
  assert.equal(inferCategory({ task: "Call the landlord about the garage door" }), "errand");
});

test("marks only genuinely missing required slots", () => {
  assert.deepEqual(assessIntake({ task: "Send the pricing PDF", due_date: "2026-12-25" }), {
    category: "deadline",
    intake_status: "ready",
    missing_slots: [],
  });
  assert.deepEqual(assessIntake({ task: "Send the pricing PDF", category: "deadline" }), {
    category: "deadline",
    intake_status: "needs_info",
    missing_slots: ["due_date"],
  });
  assert.deepEqual(assessIntake({ task: "Sync with Sam", category: "event", due_date: "2026-12-24" }), {
    category: "event",
    intake_status: "needs_info",
    missing_slots: ["time"],
  });
  assert.deepEqual(assessIntake({ task: "Buy cable ties" }), {
    category: "errand",
    intake_status: "ready",
    missing_slots: [],
  });
});

test("parses a date answer and a time answer for the active intake", () => {
  const deadline = parseIntakeReply("Friday", "2026-12-23", "deadline", ["due_date"]);
  assert.equal(deadline.has_info, true);
  assert.equal(deadline.due_date, "2026-12-25");

  const event = parseIntakeReply("Friday 3pm", "2026-12-23", "event", ["date", "time"]);
  assert.equal(event.has_info, true);
  assert.equal(event.planned_date, "2026-12-25");
  assert.equal(event.due_date, "2026-12-25");
  assert.equal(event.planned_time, "15:00");
});

test("downgrades a no-date answer and recognizes cancellation", () => {
  const noDate = parseIntakeReply("no date", "2026-12-23", "deadline", ["due_date"]);
  assert.equal(noDate.category, "errand");
  assert.equal(noDate.due_date, null);
  assert.equal(noDate.has_info, true);

  const noTime = parseIntakeReply("no time", "2026-12-23", "event", ["time"]);
  assert.equal(noTime.category, "deadline");
  assert.equal(noTime.planned_time, null);
  assert.equal(noTime.has_info, true);

  assert.equal(parseIntakeReply("cancel that", "2026-12-23", "deadline", ["due_date"]).cancel, true);
});
