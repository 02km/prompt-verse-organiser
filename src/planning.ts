export interface PlanningTask {
  id: number;
  task: string;
  status: string;
  due_date: string | null;
  planned_date: string | null;
  planned_time?: string | null;
  location?: string | null;
  estimated_minutes?: number | null;
  estimate_source?: "user" | "agent" | null;
  estimate_confidence?: "high" | "medium" | "low" | null;
  research_status?: string;
  agent_summary?: string | null;
  priority?: string;
}

export interface PlanningWindow {
  horizonDays: number;
  endDate: string;
  overdue: PlanningTask[];
  planned: PlanningTask[];
  dueSoon: PlanningTask[];
  backlog: PlanningTask[];
}

function utcDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month! - 1 || date.getUTCDate() !== day) return null;
  return date;
}

export function daysBetween(from: string, to: string): number | null {
  const fromDate = utcDate(from);
  const toDate = utcDate(to);
  if (!fromDate || !toDate) return null;
  return Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000);
}

export function addCalendarDays(from: string, days: number): string {
  const date = utcDate(from);
  if (!date || !Number.isInteger(days)) throw new Error("Expected a real YYYY-MM-DD date and integer day offset.");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function getDeadlineColor(dueDate: string | null, today: string): "green" | "orange" | "red" | null {
  if (!dueDate) return null;
  const days = daysBetween(today, dueDate);
  if (days === null) return null;
  if (days <= 1) return "red";
  if (days === 2) return "orange";
  if (days === 3) return "green";
  return null;
}

function byDate(key: "due_date" | "planned_date") {
  return (left: PlanningTask, right: PlanningTask) => (left[key] ?? "9999-12-31").localeCompare(right[key] ?? "9999-12-31");
}

export function buildPlanningWindow(
  tasks: readonly PlanningTask[],
  today: string,
  horizonDays: 14 | 35,
): PlanningWindow {
  if (!utcDate(today)) throw new Error("today must be a real YYYY-MM-DD date.");
  const endDate = addCalendarDays(today, horizonDays);
  const open = tasks.filter((task) => task.status === "todo");
  const overdue = open.filter((task) => task.due_date !== null && task.due_date < today).sort(byDate("due_date"));
  const overdueIds = new Set(overdue.map((task) => task.id));
  const planned = open.filter((task) => !overdueIds.has(task.id)
    && task.planned_date !== null && task.planned_date >= today && task.planned_date <= endDate).sort(byDate("planned_date"));
  const plannedIds = new Set(planned.map((task) => task.id));
  const dueSoon = open.filter((task) => !overdueIds.has(task.id) && !plannedIds.has(task.id)
    && task.due_date !== null && task.due_date >= today && task.due_date <= endDate).sort(byDate("due_date"));
  const dueSoonIds = new Set(dueSoon.map((task) => task.id));
  const backlog = open.filter((task) => !overdueIds.has(task.id) && !plannedIds.has(task.id) && !dueSoonIds.has(task.id))
    .sort((left, right) => left.id - right.id);
  return { horizonDays, endDate, overdue, planned, dueSoon, backlog };
}

function formatTask(task: PlanningTask, today: string): string {
  const urgency = getDeadlineColor(task.due_date, today);
  const badge = urgency === "green" ? "🟢" : urgency === "orange" ? "🟠" : urgency === "red" ? "🔴" : "•";
  const details: string[] = [];
  if (task.planned_date) details.push(`planned ${task.planned_date}${task.planned_time ? ` ${task.planned_time}` : ""}`);
  if (task.location) details.push(`at ${task.location}`);
  if (task.estimated_minutes) {
    const estimateLabel = task.estimate_source === "agent"
      ? `~${task.estimated_minutes} min estimate (${task.estimate_confidence ?? "low"} confidence)`
      : `~${task.estimated_minutes} min`;
    details.push(estimateLabel);
  } else details.push("time estimate needed");
  if (!task.planned_date) details.push("work day not set");
  if (!task.location) details.push("place not set");
  if (task.due_date) details.push(`${badge} due ${task.due_date}`);
  if (task.research_status === "queued" || task.research_status === "running") details.push("Researching");
  if (task.research_status === "complete") details.push("research ready");
  if (task.research_status === "failed") details.push("Research failed — retry available");
  if (task.agent_summary) details.push(`Research: ${task.agent_summary.slice(0, 100)}`);
  return `#${task.id} [${task.priority ?? "medium"}] ${task.task}\n  ${details.join(" · ")}`;
}

export function formatPlanningWindow(window: PlanningWindow, today: string): string {
  const title = window.horizonDays === 14 ? "2-week view" : "5-week view";
  const lines = [`${title}: ${today} → ${window.endDate}`];
  const sections: Array<[string, PlanningTask[]]> = [
    ["OVERDUE", window.overdue],
    ["PLANNED", window.planned],
    ["DUE SOON — not scheduled", window.dueSoon],
    ["BACKLOG — not in this horizon", window.backlog],
  ];
  let shown = 0;
  for (const [label, tasks] of sections) {
    if (!tasks.length) continue;
    lines.push("", `${label} (${tasks.length})`);
    lines.push(...tasks.slice(0, 8).map((task) => formatTask(task, today)));
    if (tasks.length > 8) lines.push(`…and ${tasks.length - 8} more`);
    shown += tasks.length;
  }
  if (!shown) lines.push("", "No open tasks. Capture a note or ask me to research a goal.");
  const next = window.overdue[0] ?? window.dueSoon[0] ?? window.planned[0] ?? window.backlog[0];
  if (next) lines.push("", `Suggested next: #${next.id} ${next.task}`);
  return lines.join("\n");
}
