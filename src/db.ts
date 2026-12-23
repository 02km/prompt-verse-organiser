import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ExtractionOutput } from "./guardrails.js";
import { assessIntake, missingSlotLabel, type MissingSlot, type TaskCategory } from "./intake.js";

export interface ReferenceLink {
  title: string;
  url: string;
}

export interface StoredTask {
  id: number;
  parent_task_id: number | null;
  project: string;
  task: string;
  owner: string | null;
  due_date: string | null;
  planned_date: string | null;
  planned_time: string | null;
  location: string | null;
  estimated_minutes: number | null;
  estimate_source: "user" | "agent" | null;
  estimate_confidence: "high" | "medium" | "low" | null;
  priority: "high" | "medium" | "low";
  status: "todo" | "done" | "cancelled";
  needs_clarification: boolean;
  clarification_reason: string | null;
  intake_category: TaskCategory | null;
  intake_status: "ready" | "needs_info";
  missing_slots: MissingSlot[];
  research_status: "idle" | "queued" | "running" | "complete" | "failed";
  agent_summary: string | null;
  reference_links: ReferenceLink[];
  created_at: string;
  completed_at?: string | null;
}

export interface AgentJob {
  id: number;
  task_id: number;
  chat_id: number;
  request: string;
  status: "queued" | "running" | "completed" | "failed";
  summary: string | null;
  follow_up_question: string | null;
  references: ReferenceLink[];
  error: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface ResearchUpdate {
  summary: string;
  follow_up_question: string | null;
  references: ReferenceLink[];
  subtasks: Array<{
    task: string;
    estimated_minutes: number | null;
    estimate_confidence: "high" | "medium" | "low" | null;
  }>;
}

export interface StoredNote {
  id: number;
  raw_text: string;
  note_type: string;
  project: string;
  summary: string;
  rerouted: boolean;
  follow_up_question?: string | null;
  task_ids?: number[];
  created_at: string;
}

export interface ActiveIntake {
  chatId: number;
  taskId: number;
  questionMessageId: number;
  category: TaskCategory;
  missingSlots: MissingSlot[];
  createdAt: string;
  expiresAt: number;
  attempts: number;
}

interface DatabaseSchema {
  nextNoteId: number;
  nextTaskId: number;
  nextJobId: number;
  notes: StoredNote[];
  tasks: StoredTask[];
  jobs: AgentJob[];
  activeIntakes: ActiveIntake[];
  lastReferencedTaskIds: Record<number, number>;
}

const DB_DIR = path.resolve(process.env.ORGANISER_DATA_DIR || path.resolve(process.cwd(), "data"));
const DB_PATH = path.join(DB_DIR, "store.json");
const EMPTY_DB: DatabaseSchema = { nextNoteId: 1, nextTaskId: 1, nextJobId: 1, notes: [], tasks: [], jobs: [], activeIntakes: [], lastReferencedTaskIds: {} };
let queue: Promise<unknown> = Promise.resolve();

function serialized<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation, operation);
  queue = result.then(() => undefined, () => undefined);
  return result;
}

async function readDb(): Promise<DatabaseSchema> {
  try {
    const raw = await readFile(DB_PATH, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isDatabase(parsed)) throw new Error(`Invalid database structure in ${DB_PATH}`);
    const legacy = parsed as Partial<DatabaseSchema>;
    return {
      nextNoteId: legacy.nextNoteId!,
      nextTaskId: legacy.nextTaskId!,
      nextJobId: Number.isInteger(legacy.nextJobId) ? legacy.nextJobId! : 1,
      notes: legacy.notes!,
      tasks: legacy.tasks!.map(normalizeTask),
      jobs: Array.isArray(legacy.jobs) ? legacy.jobs : [],
      activeIntakes: Array.isArray(legacy.activeIntakes) ? legacy.activeIntakes.map(normalizeActiveIntake) : [],
      lastReferencedTaskIds: normalizeLastReferenced(legacy.lastReferencedTaskIds),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return structuredClone(EMPTY_DB);
    throw error;
  }
}

function isDatabase(value: unknown): value is DatabaseSchema {
  if (!value || typeof value !== "object") return false;
  const db = value as Partial<DatabaseSchema>;
  return Number.isInteger(db.nextNoteId) && Number.isInteger(db.nextTaskId) && Array.isArray(db.notes) && Array.isArray(db.tasks)
    && (db.activeIntakes === undefined || Array.isArray(db.activeIntakes))
    && (db.lastReferencedTaskIds === undefined || typeof db.lastReferencedTaskIds === "object");
}

function normalizeLastReferenced(value: unknown): Record<number, number> {
  const result: Record<number, number> = {};
  if (!value || typeof value !== "object") return result;
  for (const [key, taskId] of Object.entries(value as Record<string, unknown>)) {
    const chatId = Number(key);
    const parsedTaskId = Number(taskId);
    if (Number.isInteger(chatId) && Number.isInteger(parsedTaskId)) result[chatId] = parsedTaskId;
  }
  return result;
}

function normalizeActiveIntake(intake: Partial<ActiveIntake>): ActiveIntake {
  return {
    chatId: intake.chatId ?? 0,
    taskId: intake.taskId ?? 0,
    questionMessageId: intake.questionMessageId ?? 0,
    category: intake.category ?? "errand",
    missingSlots: intake.missingSlots ?? [],
    createdAt: intake.createdAt ?? new Date().toISOString(),
    expiresAt: intake.expiresAt ?? Date.now() + 24 * 60 * 60 * 1000,
    attempts: intake.attempts ?? 1,
  };
}

function normalizeTask(task: Partial<StoredTask>): StoredTask {
  return {
    id: task.id ?? 0,
    parent_task_id: task.parent_task_id ?? null,
    project: task.project ?? "Unsorted",
    task: task.task ?? "Untitled task",
    owner: task.owner ?? null,
    due_date: task.due_date ?? null,
    planned_date: task.planned_date ?? null,
    planned_time: task.planned_time ?? null,
    location: task.location ?? null,
    estimated_minutes: task.estimated_minutes ?? null,
    estimate_source: task.estimate_source ?? null,
    estimate_confidence: task.estimate_confidence ?? null,
    priority: task.priority ?? "medium",
    status: task.status ?? "todo",
    needs_clarification: task.needs_clarification ?? true,
    clarification_reason: task.clarification_reason ?? null,
    intake_category: task.intake_category ?? null,
    intake_status: task.intake_status ?? "ready",
    missing_slots: task.missing_slots ?? [],
    research_status: task.research_status ?? "idle",
    agent_summary: task.agent_summary ?? null,
    reference_links: task.reference_links ?? [],
    created_at: task.created_at ?? new Date().toISOString(),
    completed_at: task.completed_at ?? null,
  };
}

function withIntake(task: StoredTask): StoredTask {
  const assessment = assessIntake({
    task: task.task,
    category: task.intake_category ?? undefined,
    owner: task.owner,
    due_date: task.due_date,
    planned_date: task.planned_date,
    planned_time: task.planned_time,
    location: task.location,
  });
  return {
    ...task,
    intake_category: assessment.category,
    intake_status: assessment.intake_status,
    missing_slots: assessment.missing_slots,
    needs_clarification: assessment.intake_status === "needs_info",
    clarification_reason: assessment.intake_status === "needs_info"
      ? `Missing ${assessment.missing_slots.map(missingSlotLabel).join(" and ")}.`
      : null,
  };
}

async function writeDb(db: DatabaseSchema): Promise<void> {
  await mkdir(DB_DIR, { recursive: true });
  const tempPath = path.join(DB_DIR, `.store-${randomUUID()}.tmp`);
  try {
    await writeFile(tempPath, JSON.stringify(db, null, 2), "utf8");
    await rename(tempPath, DB_PATH);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

export function getExistingProjects(): Promise<string[]> {
  return serialized(async () => {
    const db = await readDb();
    return [...new Set(db.tasks.map((task) => task.project))];
  });
}

export function saveExtraction(
  rawText: string,
  extraction: ExtractionOutput,
  rerouted: boolean,
): Promise<{ note: StoredNote; tasks: StoredTask[] }> {
  return serialized(async () => {
    const db = await readDb();
    const createdAt = new Date().toISOString();
    const note: StoredNote = {
      id: db.nextNoteId++,
      raw_text: rawText,
      note_type: extraction.note_type,
      project: extraction.project,
      summary: extraction.summary,
      rerouted,
      follow_up_question: extraction.follow_up_question,
      task_ids: [],
      created_at: createdAt,
    };
    db.notes.push(note);
    const tasks = extraction.action_items.map((item): StoredTask => ({
      id: db.nextTaskId++,
      parent_task_id: null,
      project: extraction.project,
      task: item.task,
      owner: item.owner,
      due_date: item.due_date,
      planned_date: item.planned_date ?? null,
      planned_time: item.planned_time ?? null,
      location: item.location ?? null,
      estimated_minutes: item.estimated_minutes ?? null,
      estimate_source: item.estimate_source ?? null,
      estimate_confidence: item.estimate_confidence ?? null,
      priority: item.priority,
      status: item.status,
      needs_clarification: item.needs_clarification,
      clarification_reason: item.clarification_reason,
      intake_category: item.category ?? null,
      intake_status: "ready",
      missing_slots: [],
      research_status: "idle",
      agent_summary: null,
      reference_links: [],
      created_at: createdAt,
    })).map(withIntake);
    note.task_ids = tasks.map((task) => task.id);
    db.tasks.push(...tasks);
    await writeDb(db);
    return { note, tasks };
  });
}

export function reviseExtraction(
  noteId: number,
  rawText: string,
  extraction: ExtractionOutput,
  rerouted: boolean,
): Promise<{ note: StoredNote; tasks: StoredTask[] } | null> {
  return serialized(async () => {
    const db = await readDb();
    const note = db.notes.find((item) => item.id === noteId);
    if (!note) return null;

    const previousIds = note.task_ids ?? [];
    const previousTasks = previousIds
      .map((id) => db.tasks.find((task) => task.id === id))
      .filter((task): task is StoredTask => task !== undefined);
    const createdAt = new Date().toISOString();
    const tasks = extraction.action_items.map((item, index): StoredTask => {
      const previous = previousTasks[index];
      return {
        id: previous?.id ?? db.nextTaskId++,
        parent_task_id: previous?.parent_task_id ?? null,
        project: extraction.project,
        task: item.task,
        owner: item.owner,
        due_date: item.due_date ?? previous?.due_date ?? null,
        planned_date: item.planned_date ?? previous?.planned_date ?? null,
        planned_time: item.planned_time ?? previous?.planned_time ?? null,
        location: item.location ?? previous?.location ?? null,
        estimated_minutes: item.estimated_minutes ?? previous?.estimated_minutes ?? null,
        estimate_source: item.estimate_source ?? previous?.estimate_source ?? null,
        estimate_confidence: item.estimate_confidence ?? previous?.estimate_confidence ?? null,
        priority: item.priority,
        status: previous?.status ?? item.status,
        needs_clarification: item.needs_clarification,
        clarification_reason: item.clarification_reason,
        intake_category: item.category ?? previous?.intake_category ?? null,
        intake_status: "ready",
        missing_slots: [],
        research_status: previous?.research_status ?? "idle",
        agent_summary: previous?.agent_summary ?? null,
        reference_links: previous?.reference_links ?? [],
        created_at: previous?.created_at ?? createdAt,
      };
    }).map(withIntake);

    note.raw_text = rawText;
    note.note_type = extraction.note_type;
    note.project = extraction.project;
    note.summary = extraction.summary;
    note.rerouted = rerouted;
    note.follow_up_question = extraction.follow_up_question;
    note.task_ids = tasks.map((task) => task.id);
    db.tasks = [...db.tasks.filter((task) => !previousIds.includes(task.id)), ...tasks];
    await writeDb(db);
    return { note, tasks };
  });
}

export function getTaskById(taskId: number): Promise<StoredTask | null> {
  return serialized(async () => (await readDb()).tasks.find((task) => task.id === taskId) ?? null);
}

export function enqueueResearchJob(taskId: number, chatId: number, request: string): Promise<AgentJob | null> {
  return serialized(async () => {
    const db = await readDb();
    const task = db.tasks.find((item) => item.id === taskId);
    if (!task || task.status === "done") return null;
    const job: AgentJob = {
      id: db.nextJobId++,
      task_id: taskId,
      chat_id: chatId,
      request: request.slice(0, 2000),
      status: "queued",
      summary: null,
      follow_up_question: null,
      references: [],
      error: null,
      created_at: new Date().toISOString(),
      completed_at: null,
    };
    task.research_status = "queued";
    db.jobs.push(job);
    await writeDb(db);
    return job;
  });
}

export function claimNextResearchJob(): Promise<AgentJob | null> {
  return serialized(async () => {
    const db = await readDb();
    const job = db.jobs.find((item) => item.status === "queued");
    if (!job) return null;
    job.status = "running";
    const task = db.tasks.find((item) => item.id === job.task_id);
    if (task) task.research_status = "running";
    await writeDb(db);
    return job;
  });
}

export function recoverInterruptedResearchJobs(): Promise<number> {
  return serialized(async () => {
    const db = await readDb();
    let recovered = 0;
    for (const job of db.jobs) {
      if (job.status !== "running") continue;
      job.status = "queued";
      const task = db.tasks.find((item) => item.id === job.task_id);
      if (task) task.research_status = "queued";
      recovered += 1;
    }
    if (recovered) await writeDb(db);
    return recovered;
  });
}

export function completeResearchJob(jobId: number, update: ResearchUpdate): Promise<{ job: AgentJob; task: StoredTask; subtasks: StoredTask[] } | null> {
  return serialized(async () => {
    const db = await readDb();
    const job = db.jobs.find((item) => item.id === jobId);
    if (!job || job.status === "completed" || job.status === "failed") return null;
    const task = db.tasks.find((item) => item.id === job.task_id);
    if (!task) return null;
    if (task.status === "cancelled") {
      job.status = "failed";
      job.error = "Task was cancelled before research finished.";
      job.completed_at = new Date().toISOString();
      task.research_status = "failed";
      await writeDb(db);
      return null;
    }

    const references = update.references
      .filter((reference) => reference.url.startsWith("https://"))
      .slice(0, 3);
    task.agent_summary = update.summary.slice(0, 4000);
    task.reference_links = references;
    task.research_status = "complete";
    const completedAt = new Date().toISOString();
    const subtasks: StoredTask[] = [];
    for (const suggestion of update.subtasks.slice(0, 6)) {
      const name = suggestion.task.trim();
      if (!name) continue;
      const hasEstimate = Number.isInteger(suggestion.estimated_minutes)
        && suggestion.estimated_minutes !== null
        && suggestion.estimated_minutes > 0
        && suggestion.estimated_minutes <= 1440;
      const existing = db.tasks.find((item) => item.parent_task_id === task.id && item.task.trim().toLowerCase() === name.toLowerCase());
      if (existing) {
        if (hasEstimate && existing.estimate_source !== "user") {
          existing.estimated_minutes = suggestion.estimated_minutes;
          existing.estimate_source = "agent";
          existing.estimate_confidence = suggestion.estimate_confidence;
        }
        continue;
      }
      subtasks.push({
        id: db.nextTaskId++,
        parent_task_id: task.id,
        project: task.project,
        task: name.slice(0, 240),
        owner: null,
        due_date: null,
        planned_date: null,
        planned_time: null,
        location: null,
        estimated_minutes: hasEstimate ? suggestion.estimated_minutes : null,
        estimate_source: hasEstimate ? "agent" : null,
        estimate_confidence: hasEstimate ? suggestion.estimate_confidence : null,
        priority: task.priority,
        status: "todo",
        needs_clarification: true,
        clarification_reason: "Schedule, owner, and due date still need confirmation.",
        intake_category: "errand",
        intake_status: "ready",
        missing_slots: [],
        research_status: "idle",
        agent_summary: null,
        reference_links: [],
        created_at: completedAt,
      });
    }
    db.tasks.push(...subtasks.map(withIntake));
    job.status = "completed";
    job.summary = update.summary.slice(0, 4000);
    job.follow_up_question = update.follow_up_question;
    job.references = references;
    job.error = null;
    job.completed_at = completedAt;
    await writeDb(db);
    return { job, task, subtasks };
  });
}

export function failResearchJob(jobId: number, message: string): Promise<AgentJob | null> {
  return serialized(async () => {
    const db = await readDb();
    const job = db.jobs.find((item) => item.id === jobId);
    if (!job || job.status === "completed" || job.status === "failed") return null;
    job.status = "failed";
    job.error = message.slice(0, 500);
    job.completed_at = new Date().toISOString();
    const task = db.tasks.find((item) => item.id === job.task_id);
    if (task) task.research_status = "failed";
    await writeDb(db);
    return job;
  });
}

export function updateTaskPlanning(
  taskId: number,
  patch: Partial<Pick<StoredTask, "planned_date" | "planned_time" | "location" | "estimated_minutes" | "estimate_source" | "estimate_confidence">>,
): Promise<StoredTask | null> {
  return serialized(async () => {
    const db = await readDb();
    const task = db.tasks.find((item) => item.id === taskId);
    if (!task) return null;
    Object.assign(task, patch);
    Object.assign(task, withIntake(task));
    await writeDb(db);
    return task;
  });
}

export function updateTaskIntake(
  taskId: number,
  patch: Partial<Pick<StoredTask, "due_date" | "planned_date" | "planned_time" | "intake_category">>,
): Promise<StoredTask | null> {
  return serialized(async () => {
    const db = await readDb();
    const task = db.tasks.find((item) => item.id === taskId);
    if (!task || task.status !== "todo") return null;
    Object.assign(task, patch);
    Object.assign(task, withIntake(task));
    await writeDb(db);
    return task;
  });
}

export function getOpenTasks(): Promise<StoredTask[]> {
  return serialized(async () => (await readDb()).tasks.filter((task) => task.status === "todo"));
}

export function getRecentlyDoneTasks(limit = 5): Promise<StoredTask[]> {
  return serialized(async () => {
    const db = await readDb();
    return db.tasks
      .filter((task) => task.status === "done")
      .sort((left, right) => (right.completed_at ?? "").localeCompare(left.completed_at ?? "") || right.id - left.id)
      .slice(0, Math.max(1, limit));
  });
}

export function markTaskDone(id: number): Promise<StoredTask | null> {
  return serialized(async () => {
    const db = await readDb();
    const task = db.tasks.find((item) => item.id === id);
    if (!task) return null;
    task.status = "done";
    task.completed_at = new Date().toISOString();
    await writeDb(db);
    return task;
  });
}

export function markTaskCancelled(id: number): Promise<StoredTask | null> {
  return serialized(async () => {
    const db = await readDb();
    const task = db.tasks.find((item) => item.id === id);
    if (!task) return null;
    task.status = "cancelled";
    await writeDb(db);
    return task;
  });
}

export function updateTaskDueDate(id: number, dueDate: string | null): Promise<StoredTask | null> {
  return serialized(async () => {
    const db = await readDb();
    const task = db.tasks.find((item) => item.id === id);
    if (!task) return null;
    task.due_date = dueDate;
    Object.assign(task, withIntake(task));
    await writeDb(db);
    return task;
  });
}

export function setActiveIntake(intake: ActiveIntake): Promise<void> {
  return serialized(async () => {
    const db = await readDb();
    db.activeIntakes = db.activeIntakes.filter((item) => item.chatId !== intake.chatId);
    db.activeIntakes.push(intake);
    await writeDb(db);
  });
}

export function getActiveIntake(chatId: number): Promise<ActiveIntake | null> {
  return serialized(async () => {
    const db = await readDb();
    const intake = db.activeIntakes.find((item) => item.chatId === chatId);
    if (!intake) return null;
    if (intake.expiresAt <= Date.now()) {
      db.activeIntakes = db.activeIntakes.filter((item) => item.chatId !== chatId);
      await writeDb(db);
      return null;
    }
    return intake;
  });
}

export function clearActiveIntake(chatId: number): Promise<void> {
  return serialized(async () => {
    const db = await readDb();
    db.activeIntakes = db.activeIntakes.filter((item) => item.chatId !== chatId);
    await writeDb(db);
  });
}

export function setLastReferencedTask(chatId: number, taskId: number): Promise<void> {
  return serialized(async () => {
    const db = await readDb();
    db.lastReferencedTaskIds[chatId] = taskId;
    await writeDb(db);
  });
}

export function getLastReferencedTask(chatId: number): Promise<number | null> {
  return serialized(async () => {
    const db = await readDb();
    const taskId = db.lastReferencedTaskIds[chatId];
    return Number.isInteger(taskId) ? taskId : null;
  });
}
