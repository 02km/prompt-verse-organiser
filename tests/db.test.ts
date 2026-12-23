import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ExtractionOutput } from "../src/guardrails.js";

test("revises the existing note tasks in place after follow-up context", async () => {
  const originalDataDir = process.env.ORGANISER_DATA_DIR;
  const tempRoot = process.env.TMPDIR ?? os.tmpdir();
  const tempDir = await mkdtemp(path.join(tempRoot, "prompt-verse-db-"));
  try {
    process.env.ORGANISER_DATA_DIR = tempDir;
    const db = await import(`../src/db.js?isolated=${Date.now()}`);
    const initial: ExtractionOutput = {
      note_type: "brain_dump",
      project: "Java Algorithms",
      summary: "Prepare for a Java algorithms test.",
      follow_up_question: "Which topics are included?",
      action_items: [{
        task: "Study algorithms and problem solving in Java",
        owner: null,
        due_date: "2027-02-02",
        priority: "medium",
        status: "todo",
        needs_clarification: true,
        clarification_reason: "No owner explicitly named.",
      }],
    };
    Object.assign(initial.action_items[0]!, {
      planned_date: "2027-01-04",
      planned_time: "09:30",
      location: "library",
      estimated_minutes: 45,
      estimate_source: "user",
      estimate_confidence: "high",
    });
    const saved = await db.saveExtraction("study algorithms for test 02 feb 2027", initial, false);
    assert.equal(saved.tasks[0]?.planned_date, "2027-01-04");
    assert.equal(saved.tasks[0]?.planned_time, "09:30");
    assert.equal(saved.tasks[0]?.location, "library");
    assert.equal(saved.tasks[0]?.estimated_minutes, 45);
    assert.equal(saved.tasks[0]?.intake_status, "ready");
    assert.equal(saved.tasks[0]?.intake_category, "deadline");
    assert.deepEqual(saved.tasks[0]?.missing_slots, []);
    const revised: ExtractionOutput = {
      ...initial,
      summary: "Prepare arrays, recursion, and sorting in Java for the test.",
      follow_up_question: null,
      action_items: [{
        ...initial.action_items[0]!,
        task: "Practice arrays, recursion, and sorting in Java",
      }],
    };

    const result = await db.reviseExtraction(saved.note.id, "original note plus topics: arrays, recursion, sorting", revised, false);
    assert.ok(result);
    assert.equal(result.tasks.length, 1);
    assert.equal(result.tasks[0]?.id, saved.tasks[0]?.id);
    assert.equal(result.tasks[0]?.task, "Practice arrays, recursion, and sorting in Java");
    assert.equal((await db.getOpenTasks()).length, 1);
    assert.equal(result.note.follow_up_question, null);

    const jobApi = db as unknown as {
      enqueueResearchJob: (taskId: number, chatId: number, request: string) => Promise<{ id: number; status: string }>;
      claimNextResearchJob: () => Promise<{ id: number; status: string } | null>;
      completeResearchJob: (jobId: number, update: import("../src/db.js").ResearchUpdate) => Promise<{ task: { id: number; agent_summary: string | null; research_status: string }; subtasks: Array<{ parent_task_id: number | null }> } | null>;
      recoverInterruptedResearchJobs: () => Promise<number>;
      failResearchJob: (jobId: number, message: string) => Promise<{ status: string } | null>;
      getTaskById: (taskId: number) => Promise<{ research_status: string } | null>;
    };
    const queued = await jobApi.enqueueResearchJob(saved.tasks[0]!.id, 321, "Research algorithms for the test");
    assert.equal(queued.status, "queued");
    const claimed = await jobApi.claimNextResearchJob();
    assert.equal(claimed?.id, queued.id);
    assert.equal(claimed?.status, "running");
    const completion = await jobApi.completeResearchJob(queued.id, {
      summary: "Start with arrays, recursion, and sorting practice.",
      follow_up_question: null,
      references: [{ title: "Java exercises", url: "https://example.com/java" }],
      subtasks: [{ task: "Practice array problems", estimated_minutes: 30, estimate_confidence: "medium" }],
    });
    assert.equal(completion?.task.agent_summary, "Start with arrays, recursion, and sorting practice.");
    assert.equal(completion?.task.research_status, "complete");
    assert.equal(completion?.subtasks[0]?.parent_task_id, saved.tasks[0]?.id);
    assert.equal((await db.getOpenTasks()).length, 2);

    const rerun = await jobApi.enqueueResearchJob(saved.tasks[0]!.id, 321, "Refine the existing breakdown");
    await jobApi.claimNextResearchJob();
    const refined = await jobApi.completeResearchJob(rerun.id, {
      summary: "Updated estimate for the same study plan.",
      follow_up_question: null,
      references: [{ title: "Java exercises", url: "https://example.com/java" }],
      subtasks: [{ task: "Practice array problems", estimated_minutes: 45, estimate_confidence: "high" }],
    });
    assert.equal(refined?.subtasks.length, 0);
    const childAfterRefine = (await db.getOpenTasks()).find((item: { parent_task_id: number | null }) => item.parent_task_id === saved.tasks[0]?.id);
    assert.equal(childAfterRefine?.estimated_minutes, 45);
    assert.equal(childAfterRefine?.estimate_confidence, "high");

    const interrupted = await jobApi.enqueueResearchJob(saved.tasks[0]!.id, 321, "Continue researching");
    await jobApi.claimNextResearchJob();
    assert.equal(await jobApi.recoverInterruptedResearchJobs(), 1);
    const resumed = await jobApi.claimNextResearchJob();
    assert.equal(resumed?.id, interrupted.id);
    assert.equal((await jobApi.failResearchJob(interrupted.id, "provider unavailable"))?.status, "failed");
    assert.equal((await jobApi.getTaskById(saved.tasks[0]!.id))?.research_status, "failed");

    const planningApi = db as unknown as {
      updateTaskPlanning: (taskId: number, patch: Record<string, unknown>) => Promise<{ location: string | null; planned_date: string | null; estimated_minutes: number | null } | null>;
    };
    const planned = await planningApi.updateTaskPlanning(saved.tasks[0]!.id, {
      planned_date: "2026-12-29",
      planned_time: "10:00",
      location: "library",
      estimated_minutes: 45,
      estimate_source: "user",
      estimate_confidence: "high",
    });
    assert.equal(planned?.planned_date, "2026-12-29");
    assert.equal(planned?.location, "library");
    assert.equal(planned?.estimated_minutes, 45);

    const cancelApi = db as unknown as { markTaskCancelled: (taskId: number) => Promise<{ status: string } | null> };
    const cancelled = await cancelApi.markTaskCancelled(saved.tasks[0]!.id);
    assert.equal(cancelled?.status, "cancelled");
    assert.equal((await db.getOpenTasks()).some((task: { id: number }) => task.id === saved.tasks[0]?.id), false);

    const staleJob = await jobApi.enqueueResearchJob(saved.tasks[0]!.id, 321, "Research after cancel");
    assert.equal(staleJob.status, "queued");
    assert.equal(await jobApi.completeResearchJob(staleJob.id, {
      summary: "Should not be applied.",
      follow_up_question: null,
      references: [],
      subtasks: [],
    }), null);
    assert.equal((await jobApi.getTaskById(saved.tasks[0]!.id))?.research_status, "failed");
  } finally {
    if (originalDataDir === undefined) delete process.env.ORGANISER_DATA_DIR;
    else process.env.ORGANISER_DATA_DIR = originalDataDir;
    await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("records completion time and lists recently done tasks", async () => {
  const originalDataDir = process.env.ORGANISER_DATA_DIR;
  const tempRoot = process.env.TMPDIR ?? os.tmpdir();
  const tempDir = await mkdtemp(path.join(tempRoot, "prompt-verse-done-"));
  try {
    process.env.ORGANISER_DATA_DIR = tempDir;
    const db = await import(`../src/db.js?isolated=${Date.now()}`);
    const saved = await db.saveExtraction("Submit the report by Friday", {
      note_type: "brain_dump",
      project: "Work",
      summary: "Submit the report before the deadline.",
      follow_up_question: null,
      action_items: [{
        task: "Submit the report",
        owner: null,
        due_date: "2026-12-25",
        priority: "high",
        status: "todo",
        needs_clarification: false,
        clarification_reason: null,
      }],
    }, false);
    const done = await db.markTaskDone(saved.tasks[0]!.id);
    assert.ok(done?.completed_at);
    const recent = await db.getRecentlyDoneTasks(5);
    assert.equal(recent[0]?.id, saved.tasks[0]?.id);
    assert.equal(recent[0]?.status, "done");
    assert.equal((await db.getOpenTasks()).some((task: { id: number }) => task.id === saved.tasks[0]?.id), false);
  } finally {
    if (originalDataDir === undefined) delete process.env.ORGANISER_DATA_DIR;
    else process.env.ORGANISER_DATA_DIR = originalDataDir;
    await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("persists intake state and the active intake for chat replies", async () => {
  const originalDataDir = process.env.ORGANISER_DATA_DIR;
  const tempRoot = process.env.TMPDIR ?? os.tmpdir();
  const tempDir = await mkdtemp(path.join(tempRoot, "prompt-verse-intake-"));
  try {
    process.env.ORGANISER_DATA_DIR = tempDir;
    const db = await import(`../src/db.js?isolated=${Date.now()}`);
    const initial: ExtractionOutput = {
      note_type: "brain_dump",
      project: "Holiday Promo",
      summary: "Send the pricing PDF for the promo.",
      follow_up_question: null,
      action_items: [{
        task: "Send pricing PDF",
        category: "deadline",
        owner: null,
        due_date: null,
        priority: "medium",
        status: "todo",
        needs_clarification: true,
        clarification_reason: "No due date.",
      }],
    };

    const saved = await db.saveExtraction("Send the pricing PDF for the holiday promo", initial, false);
    assert.equal(saved.tasks[0]?.intake_category, "deadline");
    assert.equal(saved.tasks[0]?.intake_status, "needs_info");
    assert.deepEqual(saved.tasks[0]?.missing_slots, ["due_date"]);
    assert.equal(saved.tasks[0]?.needs_clarification, true);

    const api = db as unknown as {
      setActiveIntake: (intake: Record<string, unknown>) => Promise<void>;
      getActiveIntake: (chatId: number) => Promise<Record<string, unknown> | null>;
      clearActiveIntake: (chatId: number) => Promise<void>;
      updateTaskIntake: (taskId: number, patch: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
      setLastReferencedTask: (chatId: number, taskId: number) => Promise<void>;
      getLastReferencedTask: (chatId: number) => Promise<number | null>;
    };
    await api.setActiveIntake({
      chatId: 555,
      taskId: saved.tasks[0]!.id,
      questionMessageId: 900,
      category: "deadline",
      missingSlots: ["due_date"],
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() + 60_000,
    });
    const active = await api.getActiveIntake(555);
    assert.equal(active?.taskId, saved.tasks[0]!.id);
    assert.deepEqual(active?.missingSlots, ["due_date"]);

    const updated = await api.updateTaskIntake(saved.tasks[0]!.id, { due_date: "2026-12-25" });
    assert.equal(updated?.intake_status, "ready");
    assert.deepEqual(updated?.missing_slots, []);
    assert.equal(updated?.needs_clarification, false);

    await api.clearActiveIntake(555);
    assert.equal(await api.getActiveIntake(555), null);

    await api.setLastReferencedTask(557, saved.tasks[0]!.id);
    assert.equal(await api.getLastReferencedTask(557), saved.tasks[0]!.id);
    assert.equal(await api.getLastReferencedTask(558), null);
    const dbAgain = await import(`../src/db.js?isolated=${Date.now()}`);
    assert.equal(await dbAgain.getLastReferencedTask(557), saved.tasks[0]!.id);

    await api.setActiveIntake({
      chatId: 556,
      taskId: saved.tasks[0]!.id,
      questionMessageId: 901,
      category: "deadline",
      missingSlots: ["due_date"],
      createdAt: new Date().toISOString(),
      expiresAt: Date.now() - 1,
    });
    assert.equal(await api.getActiveIntake(556), null);
  } finally {
    if (originalDataDir === undefined) delete process.env.ORGANISER_DATA_DIR;
    else process.env.ORGANISER_DATA_DIR = originalDataDir;
    await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
