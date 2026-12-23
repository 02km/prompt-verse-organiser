import assert from "node:assert/strict";
import test from "node:test";
import { classifyIncoming } from "../src/intentGate.js";

test("routes greetings and acknowledgments to small talk", () => {
  assert.equal(classifyIncoming("hi"), "small_talk");
  assert.equal(classifyIncoming("thanks!"), "small_talk");
  assert.equal(classifyIncoming("ok"), "small_talk");
  assert.equal(classifyIncoming("yes"), "small_talk");
});

test("routes capability and schedule questions to question", () => {
  assert.equal(classifyIncoming("what can you do?"), "question");
  assert.equal(classifyIncoming("what's due today?"), "question");
  assert.equal(classifyIncoming("what are my tasks"), "question");
  assert.equal(classifyIncoming("help"), "question");
});

test("does not swallow task requests or task references", () => {
  assert.equal(classifyIncoming("Send the pricing PDF to Sam by Friday"), "task_or_note");
  assert.equal(classifyIncoming("Can you send the pricing PDF?"), "task_or_note");
  assert.equal(classifyIncoming("help me plan my week"), "task_or_note");
  assert.equal(classifyIncoming("1"), "task_or_note");
  assert.equal(classifyIncoming("#3"), "task_or_note");
  assert.equal(classifyIncoming("move it to Friday"), "task_or_note");
});
