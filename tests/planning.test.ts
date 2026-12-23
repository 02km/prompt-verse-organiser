import assert from "node:assert/strict";
import test from "node:test";
import { buildPlanningWindow, formatPlanningWindow, getDeadlineColor } from "../src/planning.js";

const tasks = [
  { id: 1, task: "Overdue", status: "todo", due_date: "2026-12-22", planned_date: null },
  { id: 2, task: "Planned next week", status: "todo", due_date: "2027-01-04", planned_date: "2026-12-29" },
  { id: 3, task: "Due soon, unscheduled", status: "todo", due_date: "2026-12-25", planned_date: null },
  { id: 4, task: "Backlog", status: "todo", due_date: null, planned_date: null },
  { id: 5, task: "Done", status: "done", due_date: "2026-12-24", planned_date: null },
  { id: 6, task: "Beyond daily, inside weekly", status: "todo", due_date: "2027-01-27", planned_date: null },
  { id: 7, task: "Cancelled", status: "cancelled", due_date: "2026-12-24", planned_date: null },
];

test("colors deadlines green at 3 days, orange at 2, red at 1 or less", () => {
  assert.equal(getDeadlineColor("2026-12-26", "2026-12-23"), "green");
  assert.equal(getDeadlineColor("2026-12-25", "2026-12-23"), "orange");
  assert.equal(getDeadlineColor("2026-12-24", "2026-12-23"), "red");
  assert.equal(getDeadlineColor("2026-12-23", "2026-12-23"), "red");
  assert.equal(getDeadlineColor("2026-12-22", "2026-12-23"), "red");
  assert.equal(getDeadlineColor(null, "2026-12-23"), null);
});

test("daily horizon contains 14 days of planned and due work plus backlog", () => {
  const window = buildPlanningWindow(tasks, "2026-12-23", 14);
  assert.deepEqual(window.overdue.map((task) => task.id), [1]);
  assert.deepEqual(window.planned.map((task) => task.id), [2]);
  assert.deepEqual(window.dueSoon.map((task) => task.id), [3]);
  assert.deepEqual(window.backlog.map((task) => task.id), [4, 6]);
  assert.equal(window.backlog.some((task) => task.id === 7), false);
  assert.equal(window.horizonDays, 14);
});

test("formats a concise planning snapshot with deadline colors and missing planning context", () => {
  const window = buildPlanningWindow([
    { id: 7, task: "Practice sorting", status: "todo", due_date: "2026-12-26", planned_date: "2026-12-24", planned_time: "09:30", location: "library", estimated_minutes: null, research_status: "running" },
    { id: 8, task: "Review graphs", status: "todo", due_date: null, planned_date: null, estimated_minutes: null },
  ], "2026-12-23", 14);
  const message = formatPlanningWindow(window, "2026-12-23");
  assert.match(message, /2-week view/);
  assert.match(message, /🟢/);
  assert.match(message, /Researching/);
  assert.match(message, /time estimate needed/);
  assert.match(message, /Review graphs/);
});

test("weekly horizon shows planned work out to 35 days", () => {
  const window = buildPlanningWindow(tasks, "2026-12-23", 35);
  assert.deepEqual(window.backlog.map((task) => task.id), [4]);
  assert.deepEqual(window.dueSoon.map((task) => task.id), [3, 6]);
  assert.equal(window.horizonDays, 35);
});
