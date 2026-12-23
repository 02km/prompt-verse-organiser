import assert from "node:assert/strict";
import test from "node:test";
import { isAcknowledgment, parseTaskId } from "../src/intent.js";

test("parses a bare task id with an optional hash", () => {
  assert.equal(parseTaskId("1"), 1);
  assert.equal(parseTaskId("#1"), 1);
  assert.equal(parseTaskId(" 10 "), 10);
  assert.equal(parseTaskId("0"), null);
  assert.equal(parseTaskId("1.5"), null);
  assert.equal(parseTaskId("abc"), null);
});

test("recognizes standalone acknowledgments but not task notes", () => {
  assert.equal(isAcknowledgment("hi"), true);
  assert.equal(isAcknowledgment("Hi!"), true);
  assert.equal(isAcknowledgment("thank you"), true);
  assert.equal(isAcknowledgment("ok"), true);
  assert.equal(isAcknowledgment("hi, I need milk"), false);
  assert.equal(isAcknowledgment("do the dishes"), false);
  assert.equal(isAcknowledgment(""), false);
});
