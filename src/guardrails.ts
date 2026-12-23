import { z } from "zod";

export const NoteTypeSchema = z.enum(["meeting", "voice_memo", "brain_dump"]);

export const ClassifyOutputSchema = z.object({
  note_type: NoteTypeSchema,
  confidence: z.enum(["high", "medium", "low"]),
  reason: z.string().min(1),
}).strict();

export const ActionItemSchema = z.object({
  task: z.string().min(1),
  category: z.enum(["deadline", "event", "errand", "idea"]).default("errand"),
  owner: z.string().min(1).nullable(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "due_date must be YYYY-MM-DD or null").nullable(),
  planned_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  planned_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  location: z.string().min(1).nullable().default(null),
  estimated_minutes: z.number().int().min(1).max(1440).nullable().default(null),
  estimate_source: z.enum(["user", "agent"]).nullable().default(null),
  estimate_confidence: z.enum(["high", "medium", "low"]).nullable().default(null),
  priority: z.enum(["high", "medium", "low"]),
  status: z.enum(["todo", "done"]),
  needs_clarification: z.boolean(),
  clarification_reason: z.string().min(1).nullable(),
}).strict();

export const ExtractionOutputSchema = z.object({
  note_type: NoteTypeSchema,
  project: z.string().min(1),
  summary: z.string().min(1),
  follow_up_question: z.string().min(1).max(240).nullable(),
  action_items: z.array(ActionItemSchema),
}).strict();

export type ClassifyOutput = z.infer<typeof ClassifyOutputSchema>;
export type ExtractionOutput = z.input<typeof ExtractionOutputSchema>;

const META_TASK_PATTERN = /^(determine|figure out|clarify|provide|note down|remember)\b.*(owner|due date|source note|extraction|clarification)/i;
const CLARIFICATION_REQUEST_PATTERN = /^(ask|ask yourself)\b.*(for\s+)?clarification/i;

export function isMetaTask(task: string): boolean {
  const value = task.trim();
  return META_TASK_PATTERN.test(value) || CLARIFICATION_REQUEST_PATTERN.test(value);
}

export function withoutMetaTasks<T extends { task: string }>(items: T[]): T[] {
  return items.filter((item) => !isMetaTask(item.task));
}

export interface GuardrailResult {
  passed: boolean;
  errors: string[];
  data?: ExtractionOutput;
}

export function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1]!.trim() : trimmed;
}

function isRealCalendarDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day;
}

function addDays(dateValue: string, days: number): string {
  const date = new Date(`${dateValue}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function sourceDateCandidates(source: string, currentDate: string): Set<string> {
  const candidates = new Set<string>();
  const normalized = source.toLowerCase();
  if (/\b(today|tonight|this evening|this afternoon)\b/.test(normalized)) candidates.add(currentDate);
  if (/\btomorrow\b/.test(normalized)) candidates.add(addDays(currentDate, 1));

  const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const currentWeekday = new Date(`${currentDate}T00:00:00.000Z`).getUTCDay();
  for (const [targetDay, weekday] of weekdays.entries()) {
    if (new RegExp(`\\b${weekday}\\b`, "i").test(normalized)) {
      const offset = (targetDay - currentWeekday + 7) % 7 || 7;
      candidates.add(addDays(currentDate, offset));
    }
  }

  for (const match of normalized.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) {
    if (isRealCalendarDate(match[0]!)) candidates.add(match[0]!);
  }

  const monthPattern = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const monthNumbers: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  const addNamedDate = (dayText: string, monthText: string, yearText: string) => {
    const month = monthNumbers[monthText.slice(0, 3)];
    const candidate = `${yearText}-${String(month).padStart(2, "0")}-${String(Number(dayText)).padStart(2, "0")}`;
    if (month && isRealCalendarDate(candidate)) candidates.add(candidate);
  };
  const dayFirst = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s./,-]+${monthPattern}\\.?[\\s,/-]+(\\d{4})\\b`, "gi");
  for (const match of normalized.matchAll(dayFirst)) addNamedDate(match[1]!, match[2]!, match[3]!);
  const monthFirst = new RegExp(`\\b${monthPattern}\\.?[\\s,]+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi");
  for (const match of normalized.matchAll(monthFirst)) addNamedDate(match[2]!, match[1]!, match[3]!);

  if (/\bend of (the )?month\b/.test(normalized)) {
    const [year, month] = currentDate.split("-").map(Number);
    candidates.add(new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10));
  }
  return candidates;
}

function statedDurationMinutes(source: string): Set<number> {
  const durations = new Set<number>();
  for (const match of source.toLowerCase().matchAll(/\b(\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h)\b/g)) {
    const amount = Number(match[1]);
    const unit = match[2]!;
    const minutes = /^(?:h|hr|hrs|hour|hours)$/.test(unit) ? amount * 60 : amount;
    if (Number.isInteger(minutes) && minutes > 0 && minutes <= 1440) durations.add(minutes);
  }
  if (/\bhalf an hour\b|\bhalf hour\b/i.test(source)) durations.add(30);
  return durations;
}

function countSentences(text: string): number {
  const sentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g);
  return sentences?.filter((sentence) => sentence.trim().length > 0).length ?? 0;
}

function ownerAppearsInSource(owner: string, source: string): boolean {
  const tokens = owner.trim().split(/\s+/).map(escapeRegExp);
  if (tokens.length === 0 || tokens.some((token) => !token)) return false;
  const pattern = new RegExp(`\\b${tokens.join("\\s+")}\\b`, "i");
  return pattern.test(source);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function datesMentionedIn(source: string, currentDate: string): string[] {
  return [...sourceDateCandidates(source, currentDate)];
}

export function validateExtraction(
  rawResponse: string,
  rawNote: string,
  currentDate = new Date().toISOString().slice(0, 10),
): GuardrailResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonString(rawResponse));
  } catch (error) {
    return {
      passed: false,
      errors: [`Output is not valid JSON: ${error instanceof Error ? error.message : String(error)}`],
    };
  }

  const schema = ExtractionOutputSchema.safeParse(parsed);
  if (!schema.success) {
    return {
      passed: false,
      errors: schema.error.issues.map((issue) => `Schema error at "${issue.path.join(".")}": ${issue.message}`),
    };
  }

  const data = schema.data;
  const errors: string[] = [];
  const sourceDates = sourceDateCandidates(rawNote, currentDate);
  const sourceDurations = statedDurationMinutes(rawNote);
  const sentenceCount = countSentences(data.summary);
  if (sentenceCount > 2) errors.push(`Summary has ${sentenceCount} sentences; keep it to 1-2 concise sentences.`);

  data.action_items.forEach((item, index) => {
    const label = `action_items[${index}] ("${item.task}")`;
    if (item.owner !== null && !ownerAppearsInSource(item.owner, rawNote)) {
      errors.push(`${label}: Assigned owner "${item.owner}" does not appear as a name in the source note. Set owner to null and needs_clarification to true.`);
    }
    if (item.due_date !== null && !isRealCalendarDate(item.due_date)) {
      errors.push(`${label}: "${item.due_date}" is not a valid calendar date (YYYY-MM-DD). Fix it or set to null.`);
    } else if (item.due_date !== null && !sourceDates.has(item.due_date)) {
      errors.push(`${label}: "${item.due_date}" is not supported by a date in the source note. Set it to null and request clarification.`);
    }
    if (item.planned_date !== null && (!isRealCalendarDate(item.planned_date) || !sourceDates.has(item.planned_date))) {
      errors.push(`${label}: planned_date must be a real date supported by the source note, or null.`);
    }
    if (item.planned_time !== null && item.planned_date === null) {
      errors.push(`${label}: planned_time requires a planned_date; ask which day if it is not stated.`);
    }
    if (item.estimated_minutes === null && (item.estimate_source !== null || item.estimate_confidence !== null)) {
      errors.push(`${label}: estimate_source and estimate_confidence must be null when estimated_minutes is null.`);
    }
    if (item.estimated_minutes !== null && (item.estimate_source === null || item.estimate_confidence === null)) {
      errors.push(`${label}: an estimate requires its source and confidence.`);
    }
    if (item.estimate_source === "user" && item.estimated_minutes !== null && !sourceDurations.has(item.estimated_minutes)) {
      errors.push(`${label}: user-provided estimated_minutes must match a duration stated in the source.`);
    }
    if (item.due_date === null && !item.needs_clarification && item.category !== "errand" && item.category !== "idea") {
      errors.push(`${label}: Missing due_date, so needs_clarification must be true with a short clarification_reason.`);
    }
    if (item.due_date !== null && item.needs_clarification) {
      errors.push(`${label}: needs_clarification must be false when due_date is present; owner is optional.`);
    }
    if ((item.category === "errand" || item.category === "idea") && item.due_date === null && item.needs_clarification) {
      errors.push(`${label}: Errands and ideas are ready without a date; set needs_clarification false and clarification_reason null.`);
    }
    if (item.needs_clarification && item.clarification_reason === null) {
      errors.push(`${label}: clarification_reason must be a short explanation when needs_clarification is true.`);
    }
    if (!item.needs_clarification && item.clarification_reason !== null) {
      errors.push(`${label}: clarification_reason must be null when needs_clarification is false.`);
    }
  });

  return { passed: errors.length === 0, errors, data };
}
