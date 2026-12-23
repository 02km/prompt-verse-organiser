import { datesMentionedIn } from "./guardrails.js";

export type TaskAction = "cancel" | "done" | "reschedule" | null;

export interface TaskActionParse {
  action: TaskAction;
  taskId: number | null;
  date: string | null;
}

const ID_PATTERN = /(?:\btask\b\s*#?(\d+)|#(\d+))/i;
const CANCEL_PATTERN = /^(?:can you|please|could you)?\s*(?:cancel|drop)\s+(?:it|that|the last one|the task|task(?:\s*#\s*\d+)?|this)\b/i;
const DONE_PATTERN = /^(?:can you|please|could you)?\s*(?:mark|set)\s+(?:it|that|the task|task(?:\s*#\s*\d+)?)\s+(?:as\s+)?(?:done|complete)\b/i;
const DONE_WITH_IT_PATTERN = /^(?:can you|please|could you)?\s*(?:i'?m|i am)\s+done\s+with\s+(?:it|that)\b/i;
const RESCHEDULE_PATTERN = /^(?:can you|please|could you)?\s*(?:move|reschedule|push|change|set)\s+(?:it|that|the task|task(?:\s*#\s*\d+)?)\s+(?:to|for|on)\b/i;
const CHANGE_DATE_PATTERN = /^(?:can you|please|could you)?\s*change\s+(?:its|the)\s+date\s+to\b/i;

export function parseTaskAction(text: string, currentDate: string): TaskActionParse {
  const value = text.trim();
  const idMatch = value.match(ID_PATTERN);
  const taskId = idMatch ? Number(idMatch[1] ?? idMatch[2]) : null;
  const date = datesMentionedIn(value, currentDate)[0] ?? null;

  let action: TaskAction = null;
  if (CANCEL_PATTERN.test(value)) action = "cancel";
  else if (DONE_PATTERN.test(value) || DONE_WITH_IT_PATTERN.test(value)) action = "done";
  else if (RESCHEDULE_PATTERN.test(value) || CHANGE_DATE_PATTERN.test(value)) action = "reschedule";

  return { action, taskId, date: action === "reschedule" ? date : null };
}
