import { Bot, InlineKeyboard, Keyboard, type Context } from "grammy";
import { buildPlanningWindow, addCalendarDays, daysBetween, formatPlanningWindow, getDeadlineColor } from "./planning.js";
import { findReference, type ReferenceResult } from "./references.js";
import { conductResearch } from "./agent.js";
import { processNote, type PipelineResult } from "./pipeline.js";
import { parseTaskId } from "./intent.js";
import { classifyIncoming } from "./intentGate.js";
import { parseTaskAction, type TaskActionParse } from "./taskRefs.js";
import {
  getActiveIntake,
  setActiveIntake,
  clearActiveIntake,
  updateTaskIntake,
  getExistingProjects,
  getOpenTasks,
  getTaskById,
  enqueueResearchJob,
  claimNextResearchJob,
  completeResearchJob,
  failResearchJob,
  recoverInterruptedResearchJobs,
  markTaskDone,
  markTaskCancelled,
  reviseExtraction,
  saveExtraction,
  updateTaskDueDate,
  updateTaskPlanning,
  getLastReferencedTask,
  setLastReferencedTask,
  getRecentlyDoneTasks,
  type ActiveIntake,
  type StoredTask,
} from "./db.js";
import {
  intakeQuestion,
  missingSlotLabel,
  parseIntakeReply,
  type MissingSlot,
} from "./intake.js";

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("Missing TELEGRAM_BOT_TOKEN. Add it to .env.local before starting the bot.");
const allowedUserId = Number(process.env.TELEGRAM_ALLOWED_USER_ID);
if (!Number.isSafeInteger(allowedUserId) || allowedUserId <= 0) {
  throw new Error("Set TELEGRAM_ALLOWED_USER_ID to your numeric Telegram user ID in .env.local.");
}

const bot = new Bot(token);
bot.use(async (ctx, next) => {
  if (ctx.from?.id !== allowedUserId) return;
  await next();
});
const FOLLOW_UP_TTL_MS = 15 * 60 * 1000;
const INTAKE_TTL_MS = 24 * 60 * 60 * 1000;
type PendingFollowup =
  | { kind: "note"; noteId: number; rawNote: string; question: string; questionMessageId: number; expiresAt: number }
  | { kind: "planning"; taskId: number; taskText: string; dueDate: string | null; question: string; questionMessageId: number; expiresAt: number };
const pendingFollowups = new Map<number, PendingFollowup>();
let researchWorkerRunning = false;

function getToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: process.env.APP_TIMEZONE || "Africa/Johannesburg" }).format(new Date());
}

function formatCompletedAt(value: string | null | undefined): string {
  if (!value) return "unknown date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown date";
  return new Intl.DateTimeFormat("en-CA", { timeZone: process.env.APP_TIMEZONE || "Africa/Johannesburg" }).format(date);
}

function helpText(): string {
  return [
    "I turn messy notes into tasks and keep one plan.",
    "",
    "Send a note: meeting notes, a voice transcript, or a brain dump.",
    "A bare number like 1 opens that task.",
    "/refresh — next 2 weeks",
    "/daily — same as /refresh",
    "/weekly — next 5 weeks",
    "/today — focus list (due today or high priority)",
    "/projects — open tasks grouped by project",
    "/research <task_id> [question] — research and update a task",
    "/done <task_id> — mark complete; /done with no id shows recent completions",
    "/cancel <task_id> — remove a task",
    "/skip — dismiss a pending question",
    "/help — this list",
    "",
    "You can also reply to a planning question with your time, day, or place.",
    "When a task needs a date or time, I'll ask once and save it as needs_info. Reply to that question or use the buttons.",
    "After referencing a task, you can say “cancel that”, “mark it done”, or “move it to Friday” without repeating the number.",
  ].join("\n");
}

function dateAtOffset(days: number): string {
  return addCalendarDays(getToday(), days);
}

async function sendPlanningSnapshot(ctx: Context, horizonDays: 14 | 35): Promise<void> {
  const tasks = await getOpenTasks();
  const today = getToday();
  await ctx.reply(formatPlanningWindow(buildPlanningWindow(tasks, today, horizonDays), today));
}

function formatResult(result: PipelineResult, tasks: StoredTask[], reference: ReferenceResult | null): string {
  if (!result.output) return `Could not validate the extraction after one correction pass.\n${result.finalErrors.map((error) => `- ${error}`).join("\n")}`;
  const lines = [
    `Type: ${result.output.note_type} | Project: ${result.output.project}`,
    `Guardrail: ${result.rerouted ? "Corrected after a guardrail failure" : "Passed guardrails on first pass"}`,
    "",
    `Summary: ${result.output.summary}`,
    "",
    "Action items:",
    ...(tasks.length
      ? tasks.flatMap((task) => {
        const days = task.due_date ? daysBetween(getToday(), task.due_date) : null;
        const color = getDeadlineColor(task.due_date, getToday());
        const badge = color === "green" ? "🟢" : color === "orange" ? "🟠" : color === "red" ? "🔴" : "";
        const due = task.due_date ? `${badge} due ${task.due_date}${days !== null && days < 0 ? ` (${Math.abs(days)}d overdue)` : ""}` : "deadline not set";
        const planned = task.planned_date ? `Planned ${task.planned_date}${task.planned_time ? ` ${task.planned_time}` : ""}${task.location ? ` at ${task.location}` : ""}` : "not scheduled";
        const estimate = task.estimated_minutes ? (task.estimate_source === "agent" ? `~${task.estimated_minutes} min estimate (${task.estimate_confidence ?? "low"} confidence)` : `~${task.estimated_minutes} min`) : "time estimate needed";
        const main = `#${task.id} [${task.priority}] ${task.task}\nOwner: ${task.owner ?? "Unassigned"} | ${due}\n${planned} | ${estimate}`;
        const research = task.agent_summary ? [`Research: ${task.agent_summary}`, ...task.reference_links.map((link) => `${link.title}: ${link.url}`)] : [];
        return [main, ...research];
      })
      : ["No actionable tasks found."]),
  ];
  if (reference) lines.push("", `Reference: ${reference.title}`, reference.url);
  return lines.join("\n");
}

function buildIntakeKeyboard(taskId: number, missingSlots: MissingSlot[]): InlineKeyboard | undefined {
  if (!missingSlots.includes("due_date") && !missingSlots.includes("date")) return undefined;
  return new InlineKeyboard()
    .text("Today", `intake:${taskId}:${dateAtOffset(0)}`)
    .text("Tomorrow", `intake:${taskId}:${dateAtOffset(1)}`)
    .text("+7 days", `intake:${taskId}:${dateAtOffset(7)}`)
    .text("No date", `intake:${taskId}:none`);
}

function taskActionsKeyboard(taskId: number): InlineKeyboard {
  return new InlineKeyboard().text("✅ Done", `done:${taskId}`).text("🗑 Cancel", `cancel:${taskId}`);
}

function formatTaskCard(task: StoredTask): string {
  const schedule = task.due_date
    ? `due ${task.due_date}`
    : task.planned_date
      ? `scheduled ${task.planned_date}`
      : "no date";
  const details = [schedule];
  if (task.planned_time) details.push(`at ${task.planned_time}`);
  if (task.location) details.push(`at ${task.location}`);
  details.push(`owner ${task.owner ?? "you"}`);
  return [`Got it — #${task.id} is ready.`, `${task.task} · ${task.project}`, details.join(" · ")].join("\n");
}

function formatCompactResult(result: PipelineResult, tasks: StoredTask[], reference: ReferenceResult | null): string {
  if (!result.output) return formatResult(result, tasks, reference);
  const lines = [`Got it — I logged ${tasks.length} task${tasks.length === 1 ? "" : "s"}.`];
  if (result.output.summary) lines.push("", result.output.summary);
  lines.push("");
  for (const task of tasks.slice(0, 4)) {
    const due = task.due_date
      ? `due ${task.due_date}`
      : task.intake_status === "needs_info"
        ? "needs a date"
        : "no date";
    lines.push(`#${task.id} ${task.task} — ${due}; owner ${task.owner ?? "you"}`);
  }
  if (tasks.length > 4) lines.push(`...and ${tasks.length - 4} more.`);
  lines.push("", "Full breakdown: /refresh");
  if (reference) lines.push(`Reference: ${reference.title}`);
  return lines.join("\n");
}

async function sendIntakeQuestion(ctx: Context, task: StoredTask): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  const assessment = {
    category: task.intake_category ?? "errand",
    intake_status: "needs_info" as const,
    missing_slots: task.missing_slots,
  };
  const keyboard = buildIntakeKeyboard(task.id, task.missing_slots);
  const message = await ctx.reply([
    `Got it — I saved #${task.id}: ${task.task} (${task.project}).`,
    `Missing: ${task.missing_slots.map(missingSlotLabel).join(" and ")}. ${intakeQuestion(task.task, assessment)}`,
    "",
    "Reply to this message with the date or time, or use the buttons. /skip drops it.",
  ].join("\n"), keyboard ? { reply_markup: keyboard } : {});
  await setActiveIntake({
    chatId,
    taskId: task.id,
    questionMessageId: message.message_id,
    category: assessment.category,
    missingSlots: task.missing_slots,
    createdAt: new Date().toISOString(),
    expiresAt: Date.now() + INTAKE_TTL_MS,
    attempts: 1,
  });
}

async function handleIntakeAnswer(ctx: Context, intake: ActiveIntake, rawNote: string, statusMessageId: number): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  if (/^\s*skip\s*$/i.test(rawNote)) {
    await clearActiveIntake(chatId);
    await ctx.api.editMessageText(chatId, statusMessageId, "Skipped. The task stays as needs_info and /refresh will show it.");
    return;
  }
  if (parseIntakeReply(rawNote, getToday(), intake.category, intake.missingSlots).cancel) {
    await markTaskCancelled(intake.taskId);
    await clearActiveIntake(chatId);
    await ctx.api.editMessageText(chatId, statusMessageId, "Cancelled — I removed that task.");
    return;
  }
  const task = await getTaskById(intake.taskId);
  if (!task) {
    await clearActiveIntake(chatId);
    await ctx.api.editMessageText(chatId, statusMessageId, "That task no longer exists. Send /help for commands.");
    return;
  }
  const answer = parseIntakeReply(rawNote, getToday(), intake.category, intake.missingSlots);
  if (!answer.has_info) {
    await ctx.api.editMessageText(chatId, statusMessageId, "I didn't catch that. Reply with a date or time, or /cancel to drop it.");
    return;
  }
  if (answer.category === "deadline" && answer.due_date === undefined) {
    const sourceDate = task.due_date ?? task.planned_date ?? null;
    if (sourceDate) answer.due_date = sourceDate;
  }
  const patch: Parameters<typeof updateTaskIntake>[1] = {};
  if (answer.due_date !== undefined) patch.due_date = answer.due_date;
  if (answer.planned_date !== undefined) patch.planned_date = answer.planned_date;
  if (answer.planned_time !== undefined) patch.planned_time = answer.planned_time;
  if (answer.category) patch.intake_category = answer.category;
  const updated = await updateTaskIntake(task.id, patch);
  if (!updated) {
    await clearActiveIntake(chatId);
    await ctx.api.editMessageText(chatId, statusMessageId, "I couldn't update that task. Send /help for commands.");
    return;
  }
  if (updated.intake_status === "ready") {
    await clearActiveIntake(chatId);
    await ctx.api.editMessageText(chatId, statusMessageId, formatTaskCard(updated), { reply_markup: taskActionsKeyboard(updated.id) });
    return;
  }
  const assessment = {
    category: updated.intake_category ?? intake.category,
    intake_status: "needs_info" as const,
    missing_slots: updated.missing_slots,
  };
  const nextAttempts = intake.attempts + 1;
  if (nextAttempts > 2) {
    await clearActiveIntake(chatId);
    await ctx.api.editMessageText(chatId, statusMessageId, `Still need: ${intakeQuestion(updated.task, assessment)}\nThe task stays needs_info. Reply /refresh or send /skip.`);
    return;
  }
  await setActiveIntake({
    chatId,
    taskId: updated.id,
    questionMessageId: intake.questionMessageId,
    category: updated.intake_category ?? intake.category,
    missingSlots: updated.missing_slots,
    createdAt: intake.createdAt,
    expiresAt: Date.now() + INTAKE_TTL_MS,
    attempts: nextAttempts,
  });
  const keyboard = buildIntakeKeyboard(updated.id, updated.missing_slots);
  await ctx.api.editMessageText(
    chatId,
    statusMessageId,
    `Still need: ${intakeQuestion(updated.task, assessment)}\nReply here or use the buttons.`,
    keyboard ? { reply_markup: keyboard } : undefined,
  );
}

async function handleTaskAction(ctx: Context, action: TaskActionParse, lastTaskId: number | null, statusMessageId: number): Promise<boolean> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return false;
  if (!action.action) return false;
  const taskId = action.taskId ?? lastTaskId;
  if (!taskId) {
    await ctx.api.editMessageText(chatId, statusMessageId, "Which task? Send its number, or /help for commands.");
    return true;
  }
  const task = await getTaskById(taskId);
  if (!task) {
    await ctx.api.editMessageText(chatId, statusMessageId, `Task #${taskId} not found. Send /help for commands.`);
    return true;
  }
  if (action.action === "cancel" || action.action === "done") {
    const updated = action.action === "cancel" ? await markTaskCancelled(taskId) : await markTaskDone(taskId);
    const active = await getActiveIntake(chatId);
    if (active?.taskId === taskId) await clearActiveIntake(chatId);
    await setLastReferencedTask(chatId, taskId);
    await ctx.api.editMessageText(chatId, statusMessageId, updated
      ? `${action.action === "cancel" ? "Cancelled" : "Done"} — #${updated.id}: ${updated.task}`
      : `Task #${taskId} not found.`);
    return true;
  }

  if (!action.date) {
    await ctx.api.editMessageText(chatId, statusMessageId, `When should #${task.id} move to? Send a day/date (for example, Friday).`);
    return true;
  }
  const updated = await updateTaskIntake(taskId, { due_date: action.date, planned_date: action.date });
  if (!updated) {
    await ctx.api.editMessageText(chatId, statusMessageId, `Task #${taskId} not found.`);
    return true;
  }
  await setLastReferencedTask(chatId, taskId);
  await ctx.api.editMessageText(chatId, statusMessageId, [
    `Moved #${updated.id} to ${action.date}.`,
    updated.task,
    `Due: ${updated.due_date ?? "no date"}${updated.planned_time ? ` at ${updated.planned_time}` : ""}`,
  ].join("\n"));
  return true;
}

async function handleQuestion(ctx: Context, rawNote: string, statusMessageId: number): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  if (/what'?s? due|what(?:'s| is) (?:on|in) (?:my )?(?:plate|todo|schedule)|what are my tasks/i.test(rawNote)) {
    const tasks = await getOpenTasks();
    if (!tasks.length) {
      await ctx.api.editMessageText(chatId, statusMessageId, "No open tasks yet. Send me a note and I'll log the first one.");
      return;
    }
    const today = getToday();
    const focus = tasks.filter((task) => task.due_date === today || task.priority === "high").slice(0, 8);
    const lines = focus.length
      ? focus.map((task) => `#${task.id} [${task.priority}] ${task.task}${task.due_date ? ` — due ${task.due_date}` : ""}`)
      : ["Nothing is due today and no task is marked high priority."];
    await ctx.api.editMessageText(chatId, statusMessageId, `Focus list:\n${lines.join("\n")}\n\n/refresh for the next 2 weeks.`);
    return;
  }
  await ctx.api.editMessageText(chatId, statusMessageId, helpText());
}

async function runResearchQueue(): Promise<void> {
  if (researchWorkerRunning) return;
  researchWorkerRunning = true;
  try {
    for (;;) {
      const job = await claimNextResearchJob();
      if (!job) break;
      const task = await getTaskById(job.task_id);
      if (!task) {
        await failResearchJob(job.id, "The linked task no longer exists.");
        continue;
      }
      try {
        const update = await conductResearch(task, job.request);
        const completed = await completeResearchJob(job.id, update);
        if (!completed) continue;
        const doneLines = [
          `Research finished — updated task #${completed.task.id}: ${completed.task.task}`,
          "",
          completed.task.agent_summary ?? update.summary,
          "",
          completed.subtasks.length ? "Added to the backlog:" : "No new subtasks were needed.",
          ...completed.subtasks.map((item) => `#${item.id} ${item.task}${item.estimated_minutes ? ` (~${item.estimated_minutes} min estimate)` : " (time estimate needed)"}`),
          ...completed.job.references.flatMap((reference) => ["", `${reference.title}: ${reference.url}`]),
        ];
        try {
          await bot.api.sendMessage(job.chat_id, doneLines.join("\n"));
          if (completed.job.follow_up_question) {
            const question = await bot.api.sendMessage(job.chat_id, `${completed.job.follow_up_question}\n\nReply to this message within 15 minutes to update task #${task.id}, or send /skip.`);
            pendingFollowups.set(job.chat_id, {
              kind: "planning",
              taskId: task.id,
              taskText: task.task,
              dueDate: task.due_date,
              question: completed.job.follow_up_question,
              questionMessageId: question.message_id,
              expiresAt: Date.now() + FOLLOW_UP_TTL_MS,
            });
          }
        } catch (sendError) {
          console.error("Research completed, but Telegram notification failed:", sendError);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await failResearchJob(job.id, message);
        await bot.api.sendMessage(job.chat_id, `Research for task #${task.id} couldn't finish: ${message}`).catch(() => undefined);
      }
    }
  } finally {
    researchWorkerRunning = false;
  }
}

async function queueResearchForTask(task: StoredTask, chatId: number, request: string): Promise<boolean> {
  const job = await enqueueResearchJob(task.id, chatId, request);
  if (!job) return false;
  await bot.api.sendMessage(chatId, `Started background research for task #${task.id}: ${task.task}. I'll update this task when it finishes.`);
  void runResearchQueue();
  return true;
}

bot.command("start", async (ctx) => {
  await ctx.reply([
    "AI Organiser is ready.",
    "Send a messy note, transcript, or brain dump to organize it.",
    "",
    "/refresh — 2-week view of due work, plans, and backlog",
    "/weekly — 5-week planning view",
    "/research <task_id> [question] — research and update a task",
    "/done <id> — mark a task done",
    "/cancel <id> — remove a task",
    "/help — all commands",
    "/skip — dismiss a pending follow-up question",
  ].join("\n"), {
    reply_markup: new Keyboard().text("🔄 Refresh").text("📅 Weekly").resized(),
  });
});

bot.command("refresh", async (ctx) => sendPlanningSnapshot(ctx, 14));
bot.command("daily", async (ctx) => sendPlanningSnapshot(ctx, 14));
bot.command("weekly", async (ctx) => sendPlanningSnapshot(ctx, 35));

bot.command("research", async (ctx) => {
  const rawMatch = ctx.match.trim().replace(/^#/, "");
  const match = rawMatch.match(/^(\d+)(?:\s+([\s\S]+))?$/);
  if (!match) {
    const tasks = await getOpenTasks();
    if (!tasks.length) {
      await ctx.reply("No open tasks to research. Send me a note first.");
      return;
    }
    await ctx.reply([
      "Usage: /research <task_id> [what to find out]",
      "",
      "Open tasks:",
      ...tasks.slice(0, 10).map((task) => `#${task.id} ${task.task}`),
    ].join("\n"));
    return;
  }
  const task = await getTaskById(Number(match[1]));
  if (!task) {
    await ctx.reply(`Task #${match[1]} not found. Send /research with no id to list open tasks.`);
    return;
  }
  const request = match[2] ?? `Find useful references and break down this task: ${task.task}`;
  const queued = await queueResearchForTask(task, ctx.chat.id, request);
  if (queued) await setLastReferencedTask(ctx.chat.id, task.id);
  if (!queued) await ctx.reply("Could not queue research for that task. It may already be done.");
});

bot.command("today", async (ctx) => {
  const today = dateAtOffset(0);
  const tasks = await getOpenTasks();
  const urgent = tasks.filter((task) => task.due_date === today || task.priority === "high");
  if (!urgent.length) {
    await ctx.reply("Nothing urgent or due today.");
    return;
  }
  await ctx.reply(`Focus list:\n\n${urgent.map((task) =>
    `#${task.id} [${task.priority}] ${task.task} (${task.project}) — ${task.due_date ? `due ${task.due_date}` : "no date"}`,
  ).join("\n")}`);
});

bot.command("projects", async (ctx) => {
  const tasks = await getOpenTasks();
  if (!tasks.length) {
    await ctx.reply("No open tasks yet. Send me a note to get started.");
    return;
  }
  const grouped = new Map<string, typeof tasks>();
  for (const task of tasks) grouped.set(task.project, [...(grouped.get(task.project) ?? []), task]);
  const sections = [...grouped].map(([project, items]) => [
    project,
    ...items.map((task) => `  #${task.id} ${task.task} | Owner: ${task.owner ?? "?"} | Due: ${task.due_date ?? "?"}`),
  ].join("\n"));
  await ctx.reply(sections.join("\n\n"));
});

bot.command("done", async (ctx) => {
  const raw = ctx.match.trim();
  if (!raw) {
    const doneTasks = await getRecentlyDoneTasks(5);
    if (!doneTasks.length) {
      await ctx.reply("Nothing marked done yet. Send /done <task_id> after completing a task.");
      return;
    }
    await ctx.reply([
      "Recently done:",
      ...doneTasks.map((task) => `#${task.id} ${task.task} — ${formatCompletedAt(task.completed_at)}`),
      "",
      "/done <task_id> to mark one complete.",
    ].join("\n"));
    return;
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) {
    await ctx.reply("Usage: /done <task_id>");
    return;
  }
  const task = await markTaskDone(id);
  const active = await getActiveIntake(ctx.chat!.id);
  if (active?.taskId === id) await clearActiveIntake(ctx.chat!.id);
  if (task) await setLastReferencedTask(ctx.chat!.id, id);
  await ctx.reply(task ? `Marked #${task.id} done: ${task.task}` : `Task #${id} not found.`);
});

bot.command("help", async (ctx) => {
  await ctx.reply(helpText());
});

bot.command("cancel", async (ctx) => {
  const raw = ctx.match.trim().replace(/^#/, "");
  const id = Number(raw);
  if (!raw || !Number.isSafeInteger(id) || id < 1) {
    await ctx.reply("Usage: /cancel <task_id>");
    return;
  }
  const task = await markTaskCancelled(id);
  const active = await getActiveIntake(ctx.chat!.id);
  if (active?.taskId === id) await clearActiveIntake(ctx.chat!.id);
  if (task) await setLastReferencedTask(ctx.chat!.id, id);
  await ctx.reply(task ? `Cancelled #${task.id}: ${task.task}` : `Task #${id} not found.`);
});

bot.command("skip", async (ctx) => {
  pendingFollowups.delete(ctx.chat!.id);
  await clearActiveIntake(ctx.chat!.id);
  await ctx.reply("Follow-up dismissed; the current tasks are unchanged.");
});

bot.callbackQuery(/^intake:(\d+):(\d{4}-\d{2}-\d{2}|none)$/, async (ctx) => {
  const taskId = Number(ctx.match[1]);
  const selected = ctx.match[2];
  const intake = await getActiveIntake(ctx.chat!.id);
  if (!intake || intake.taskId !== taskId) {
    await ctx.answerCallbackQuery({ text: "This intake expired." });
    return;
  }
  const patch: Parameters<typeof updateTaskIntake>[1] = selected === "none"
    ? { due_date: null, intake_category: "errand" }
    : { due_date: selected, planned_date: intake.category === "event" ? selected : null };
  const updated = await updateTaskIntake(taskId, patch);
  if (!updated) {
    await ctx.answerCallbackQuery({ text: "Task not found." });
    return;
  }
  await ctx.answerCallbackQuery({ text: "Updated." });
  if (updated.intake_status === "ready") {
    await clearActiveIntake(ctx.chat!.id);
    await ctx.editMessageText(formatTaskCard(updated), { reply_markup: taskActionsKeyboard(updated.id) });
    return;
  }
  const assessment = {
    category: updated.intake_category ?? intake.category,
    intake_status: "needs_info" as const,
    missing_slots: updated.missing_slots,
  };
  const nextAttempts = intake.attempts + 1;
  if (nextAttempts > 2) {
    await clearActiveIntake(ctx.chat!.id);
    await ctx.editMessageText(`Still need: ${intakeQuestion(updated.task, assessment)}\nThe task stays needs_info. Reply /refresh or send /skip.`);
    return;
  }
  await setActiveIntake({
    chatId: ctx.chat!.id,
    taskId: updated.id,
    questionMessageId: intake.questionMessageId,
    category: updated.intake_category ?? intake.category,
    missingSlots: updated.missing_slots,
    createdAt: intake.createdAt,
    expiresAt: Date.now() + INTAKE_TTL_MS,
    attempts: nextAttempts,
  });
  const keyboard = buildIntakeKeyboard(updated.id, updated.missing_slots);
  await ctx.editMessageText(
    `Still need: ${intakeQuestion(updated.task, assessment)}\nReply here or use the buttons.`,
    keyboard ? { reply_markup: keyboard } : undefined,
  );
});

bot.callbackQuery(/^done:(\d+)$/, async (ctx) => {
  const task = await markTaskDone(Number(ctx.match[1]));
  await clearActiveIntake(ctx.chat!.id);
  if (task) await setLastReferencedTask(ctx.chat!.id, task.id);
  await ctx.answerCallbackQuery({ text: "Marked done." });
  if (task) await ctx.editMessageText(`Done — #${task.id}: ${task.task}`);
});

bot.callbackQuery(/^cancel:(\d+)$/, async (ctx) => {
  const task = await markTaskCancelled(Number(ctx.match[1]));
  await clearActiveIntake(ctx.chat!.id);
  if (task) await setLastReferencedTask(ctx.chat!.id, task.id);
  await ctx.answerCallbackQuery({ text: "Cancelled." });
  if (task) await ctx.editMessageText(`Cancelled — #${task.id}: ${task.task}`);
});

bot.callbackQuery(/^due:(\d+):(\d{4}-\d{2}-\d{2}|none)$/, async (ctx) => {
  const taskId = Number(ctx.match[1]);
  const selected = ctx.match[2];
  const dueDate = selected === "none" ? null : selected;
  const task = await updateTaskDueDate(taskId, dueDate);
  if (!task) {
    await ctx.answerCallbackQuery({ text: "Task not found." });
    return;
  }
  await ctx.answerCallbackQuery({ text: "Updated." });
  await ctx.editMessageText(`Updated #${task.id}: ${task.task}\nDue: ${task.due_date ?? "No date"}${task.needs_clarification ? `\nStill needs clarification: ${task.clarification_reason}` : ""}`);
});

bot.on("message:text", async (ctx) => {
  const rawNote = ctx.message.text.trim();
  if (!rawNote || rawNote.startsWith("/")) return;
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  if (!ctx.message.reply_to_message && /^(what can you do|what do you do|help|commands?)\??$/i.test(rawNote)) {
    await ctx.reply(helpText());
    return;
  }
  if (rawNote === "🔄 Refresh") {
    await sendPlanningSnapshot(ctx, 14);
    return;
  }
  if (rawNote === "📅 Weekly") {
    await sendPlanningSnapshot(ctx, 35);
    return;
  }

  const activeIntake = await getActiveIntake(chatId);
  const intakeAnswer = activeIntake && ctx.message.reply_to_message?.message_id === activeIntake.questionMessageId ? activeIntake : null;
  if (activeIntake && !intakeAnswer) await clearActiveIntake(chatId);

  const pending = pendingFollowups.get(chatId);
  const isAnswer = pending
    && pending.expiresAt > Date.now()
    && ctx.message.reply_to_message?.message_id === pending.questionMessageId;
  const noteAnswer = isAnswer && pending?.kind === "note" ? pending : null;
  const planningAnswer = isAnswer && pending?.kind === "planning" ? pending : null;
  if (pending && pending.expiresAt <= Date.now()) pendingFollowups.delete(chatId);

  const bareTaskId = parseTaskId(rawNote);
  const intent = classifyIncoming(rawNote);
  const taskAction = parseTaskAction(rawNote, getToday());
  const lastTaskId = await getLastReferencedTask(chatId);

  const status = await ctx.reply(intakeAnswer || taskAction.action
    ? "Got it — updating that task…"
    : isAnswer
      ? "Thanks — updating the same note with your answer…"
      : bareTaskId
        ? `Checking task #${bareTaskId}…`
        : intent === "small_talk"
          ? "Got it — nothing actionable there."
          : intent === "question"
            ? "Checking…"
            : "Got it — organizing this and finding a useful reference…");

  try {
    if (intakeAnswer) {
      await handleIntakeAnswer(ctx, intakeAnswer, rawNote, status.message_id);
      return;
    }

    if (planningAnswer) {
      pendingFollowups.delete(chatId);
      const planningNote = `Task: ${planningAnswer.taskText}\nExisting deadline: ${planningAnswer.dueDate ?? "not set"}\nUser planning context: ${rawNote}`;
      const parsed = await processNote(planningNote, [], getToday());
      if (!parsed.output?.action_items[0]) {
        await ctx.api.editMessageText(chatId, status.message_id, "I couldn't extract schedule details from that reply. Try including a day/date, time estimate, and place.");
        return;
      }
      const item = parsed.output.action_items[0];
      const patch: Parameters<typeof updateTaskPlanning>[1] = {};
      if (item.planned_date) patch.planned_date = item.planned_date;
      if (item.planned_time) patch.planned_time = item.planned_time;
      if (item.location) patch.location = item.location;
      if (item.estimated_minutes) {
        patch.estimated_minutes = item.estimated_minutes;
        patch.estimate_source = item.estimate_source ?? "user";
        patch.estimate_confidence = item.estimate_confidence ?? "medium";
      }
      const updated = await updateTaskPlanning(planningAnswer.taskId, patch);
      if (!updated) {
        await ctx.api.editMessageText(chatId, status.message_id, `Task #${planningAnswer.taskId} was not found.`);
        return;
      }
      await setLastReferencedTask(chatId, updated.id);
      await ctx.api.editMessageText(chatId, status.message_id, [
        `Planning details updated for task #${updated.id}: ${updated.task}`,
        `Planned: ${updated.planned_date ?? "not set"}${updated.planned_time ? ` at ${updated.planned_time}` : ""}`,
        `Location: ${updated.location ?? "not set"}`,
        `Estimate: ${updated.estimated_minutes ? `~${updated.estimated_minutes} min` : "still needed"}`,
        `Deadline: ${updated.due_date ?? "not set"}`,
      ].join("\n"));
      return;
    }

    if (taskAction.action) {
      const handled = await handleTaskAction(ctx, taskAction, lastTaskId, status.message_id);
      if (handled) return;
    }

    if (intent === "small_talk") {
      await ctx.api.editMessageText(chatId, status.message_id, "Got it — nothing to log. Send me a task when you have one, or /help for commands.");
      return;
    }

    if (intent === "question") {
      await handleQuestion(ctx, rawNote, status.message_id);
      return;
    }

    if (bareTaskId) {
      const task = await getTaskById(bareTaskId);
      if (!task) {
        await ctx.api.editMessageText(chatId, status.message_id, `No task #${bareTaskId}. Send /help for commands, or send me a note to add something.`);
        return;
      }
      if (task.status !== "todo") {
        await ctx.api.editMessageText(chatId, status.message_id, `Task #${task.id} is already ${task.status}. Use /refresh to see what's left.`);
        return;
      }
      await setLastReferencedTask(chatId, task.id);
      const estimate = task.estimated_minutes ? `~${task.estimated_minutes} min` : "time estimate needed";
      await ctx.api.editMessageText(chatId, status.message_id, [
        `Task #${task.id}: ${task.task}`,
        `Project: ${task.project} | Due: ${task.due_date ?? "not set"} | Estimate: ${estimate}`,
        "",
        `Use /done ${task.id} to mark it complete, /research ${task.id} to study it, or /cancel ${task.id} to remove it.`,
      ].join("\n"));
      return;
    }

    const combinedNote = noteAnswer
      ? `${noteAnswer.rawNote}\n\nAdditional context in response to “${noteAnswer.question}”: ${rawNote}`
      : rawNote;
    if (noteAnswer) pendingFollowups.delete(chatId);
    const existingProjects = await getExistingProjects();
    const [result, reference] = await Promise.all([
      processNote(combinedNote, existingProjects, getToday()),
      findReference(combinedNote),
    ]);

    if (!result.output) {
      await ctx.api.editMessageText(chatId, status.message_id, formatResult(result, [], null));
      return;
    }

    let tasks: StoredTask[];
    if (noteAnswer) {
      const revised = await reviseExtraction(noteAnswer.noteId, combinedNote, result.output, result.rerouted);
      if (!revised) {
        await ctx.api.editMessageText(chatId, status.message_id, "I couldn't find the original note to update. Please send the details as a new note.");
        return;
      }
      tasks = revised.tasks;
    } else {
      const saved = await saveExtraction(combinedNote, result.output, result.rerouted);
      tasks = saved.tasks;
      if (result.output.follow_up_question) {
        const questionMessage = await ctx.reply(`${result.output.follow_up_question}\n\nReply to this message within 15 minutes to update this note, or send /skip.`);
        pendingFollowups.set(chatId, {
          kind: "note",
          noteId: saved.note.id,
          rawNote: combinedNote,
          question: result.output.follow_up_question,
          questionMessageId: questionMessage.message_id,
          expiresAt: Date.now() + FOLLOW_UP_TTL_MS,
        });
      }
    }

    if (tasks.length === 0) {
      await ctx.api.editMessageText(chatId, status.message_id, [
        "Got it — nothing actionable there.",
        "",
        `Summary: ${result.output?.summary ?? ""}`,
        "",
        "Send me a task when you have one, or /help for commands.",
      ].join("\n"));
      return;
    }

    const focusTask = tasks.find((task) => task.intake_status === "needs_info") ?? tasks[tasks.length - 1];
    if (focusTask) await setLastReferencedTask(chatId, focusTask.id);

    const needsInfoTasks = tasks.filter((task) => task.intake_status === "needs_info");
    if (needsInfoTasks.length > 0) {
      await sendIntakeQuestion(ctx, needsInfoTasks[0]!);
      return;
    }

    if (tasks.length === 1) {
          await ctx.api.editMessageText(chatId, status.message_id, formatTaskCard(tasks[0]!), { reply_markup: taskActionsKeyboard(tasks[0]!.id) });
        } else {
          await ctx.api.editMessageText(chatId, status.message_id, formatCompactResult(result, tasks, reference));
        }
    if (!noteAnswer && /\b(research|look up|find (?:a )?reference|break down)\b/i.test(rawNote)) {
      const researchTask = tasks.find((task) => /\b(research|study|learn|prepare|break down)\b/i.test(task.task)) ?? tasks[0];
      if (researchTask) await queueResearchForTask(researchTask, ctx.chat.id, rawNote);
    }
  } catch (error) {
    const message = `Error: ${error instanceof Error ? error.message : String(error)}`;
    await ctx.api.editMessageText(ctx.chat.id, status.message_id, message).catch(() => ctx.reply(message));
  }
});

bot.catch((error) => console.error("Telegram bot error:", error));
void bot.start();
void recoverInterruptedResearchJobs().then((recovered) => {
  if (recovered) console.log(`Recovered ${recovered} interrupted research job(s).`);
  return runResearchQueue();
}).catch((error) => console.error("Could not recover research queue:", error));
const researchPoll = setInterval(() => void runResearchQueue(), 5_000);
researchPoll.unref();
console.log("AI Organiser Telegram bot running.");
