import { datesMentionedIn } from "./guardrails.js";

export type TaskCategory = "deadline" | "event" | "errand" | "idea";
export type MissingSlot = "due_date" | "date" | "time";

export interface IntakeInput {
  task: string;
  category?: TaskCategory;
  owner?: string | null;
  due_date?: string | null;
  planned_date?: string | null;
  planned_time?: string | null;
  location?: string | null;
}

export interface IntakeAssessment {
  category: TaskCategory;
  intake_status: "ready" | "needs_info";
  missing_slots: MissingSlot[];
}

export interface IntakeAnswerPatch {
  cancel: boolean;
  has_info: boolean;
  due_date?: string | null;
  planned_date?: string | null;
  planned_time?: string | null;
  category?: TaskCategory;
}

const EVENT_PATTERN = /\b(meeting|sync|appointment|interview|standup|stand-up|lunch|dinner|check-?in|class|session|one-on-one|1:?1)\b/i;
const IDEA_PATTERN = /\b(idea|ideas|maybe|explore|exploring|consider|considering|brainstorm|look into|someday|later|wonder)\b/i;
const ERRAND_PATTERN = /\b(buy|pick up|pickup|grab|fetch|return|drop off|drop-off|pay|order|collect|run errand|mail|send back)\b/i;
const CANCEL_PATTERN = /^(cancel( that)?|never ?mind|scratch|drop it|skip)\b/i;
const NO_DATE_PATTERN = /\b(no date|no due|without a date|later|whenever|someday|anytime|free)\b/i;
const NO_TIME_PATTERN = /\b(no time|anytime|all day|flexible|whenever)\b/i;

export function inferCategory(input: IntakeInput): TaskCategory {
  if (input.category) return input.category;
  const text = input.task;
  const hasDate = Boolean(input.due_date ?? input.planned_date);
  if (EVENT_PATTERN.test(text)) return "event";
  if (IDEA_PATTERN.test(text) && !hasDate) return "idea";
  if (hasDate) return "deadline";
  if (ERRAND_PATTERN.test(text)) return "errand";
  return "errand";
}

export function assessIntake(input: IntakeInput): IntakeAssessment {
  const category = inferCategory(input);
  const date = input.due_date ?? input.planned_date ?? null;
  const time = input.planned_time ?? null;

  if (category === "event") {
    const missing: MissingSlot[] = [];
    if (!date) missing.push("date");
    if (!time) missing.push("time");
    return { category, intake_status: missing.length > 0 ? "needs_info" : "ready", missing_slots: missing };
  }

  if (category === "deadline") {
    return input.due_date
      ? { category, intake_status: "ready", missing_slots: [] }
      : { category, intake_status: "needs_info", missing_slots: ["due_date"] };
  }

  return { category, intake_status: "ready", missing_slots: [] };
}

export function missingSlotLabel(slot: MissingSlot): string {
  if (slot === "due_date") return "due date";
  if (slot === "date") return "date";
  return "time";
}

export function intakeQuestion(task: string, assessment: IntakeAssessment): string {
  const labels = assessment.missing_slots.map(missingSlotLabel);
  if (labels.length === 0) return "";
  if (labels.length >= 2) return "When is it, and what time?";
  if (assessment.missing_slots.includes("due_date")) return "When do you need this done?";
  if (assessment.missing_slots.includes("date")) return "When is it?";
  return "What time is it?";
}

function parseClockTime(text: string): string | null {
  const lower = text.toLowerCase();
  const meridian = lower.match(/\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/);
  if (meridian) {
    let hours = Number(meridian[1]);
    const minutes = Number(meridian[2] ?? "0");
    if (meridian[3] === "pm" && hours !== 12) hours += 12;
    if (meridian[3] === "am" && hours === 12) hours = 0;
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  }
  const military = lower.match(/\b([01]\d|2[0-3]):[0-5]\d\b/);
  return military ? `${military[1]}:${military[2]}` : null;
}

export function parseIntakeReply(
  text: string,
  currentDate: string,
  category: TaskCategory,
  missingSlots: MissingSlot[],
): IntakeAnswerPatch {
  const value = text.trim();
  if (CANCEL_PATTERN.test(value)) return { cancel: true, has_info: true };

  const patch: IntakeAnswerPatch = { cancel: false, has_info: false };
  const wantsDate = missingSlots.includes("due_date") || missingSlots.includes("date");
  const wantsTime = missingSlots.includes("time");
  const date = wantsDate ? datesMentionedIn(value, currentDate)[0] ?? null : null;
  const time = wantsTime ? parseClockTime(value) : null;

  if (wantsDate && date) {
    if (category === "event") {
      patch.planned_date = date;
      patch.due_date = date;
    } else {
      patch.due_date = date;
    }
    patch.has_info = true;
  } else if (wantsDate && NO_DATE_PATTERN.test(value)) {
    patch.due_date = null;
    patch.planned_date = null;
    patch.category = IDEA_PATTERN.test(value) ? "idea" : "errand";
    patch.has_info = true;
  }

  if (wantsTime && time) {
    patch.planned_time = time;
    patch.has_info = true;
  } else if (wantsTime && NO_TIME_PATTERN.test(value)) {
    patch.planned_time = null;
    if (category === "event") {
      patch.category = "deadline";
      if (patch.planned_date) patch.due_date = patch.planned_date;
    }
    patch.has_info = true;
  }

  return patch;
}
