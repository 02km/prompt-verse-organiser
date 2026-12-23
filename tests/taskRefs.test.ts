import assert from "node:assert/strict";
import test from "node:test";
import { parseTaskAction } from "../src/taskRefs.js";

test("recognizes cancel, done, and reschedule against it/that", () => {
  assert.equal(parseTaskAction("cancel that", "2026-12-23").action, "cancel");
  assert.equal(parseTaskAction("mark it done", "2026-12-23").action, "done");
  assert.equal(parseTaskAction("i'm done with it", "2026-12-23").action, "done");
});

test("extracts an explicit task id and a new date", () => {
  const move = parseTaskAction("move task #4 to Friday", "2026-12-23");
  assert.equal(move.action, "reschedule");
  assert.equal(move.taskId, 4);
  assert.equal(move.date, "2026-12-25");

  const cancel = parseTaskAction("cancel task 4", "2026-12-23");
  assert.equal(cancel.action, "cancel");
  assert.equal(cancel.taskId, 4);
});

test("does not treat ordinary notes or meeting cancellations as task actions", () => {
  assert.equal(parseTaskAction("send the pricing PDF", "2026-12-23").action, null);
  assert.equal(parseTaskAction("cancel the meeting", "2026-12-23").action, null);
  assert.equal(parseTaskAction("what's due?", "2026-12-23").action, null);
});
