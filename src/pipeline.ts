import { readFile } from "node:fs/promises";
import path from "node:path";
import { validateExtraction, withoutMetaTasks, type ExtractionOutput } from "./guardrails.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_MODEL = process.env.OPENROUTER_MODEL || "openrouter/free";

export interface PipelineResult {
  output: ExtractionOutput | null;
  rerouted: boolean;
  initialErrors: string[];
  finalErrors: string[];
  rawDraft: string;
  rawFinal: string;
}

async function loadPrompt(filename: string): Promise<string> {
  return readFile(path.resolve(process.cwd(), "prompts", filename), "utf8");
}

function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => vars[key] ?? "");
}

async function callOpenRouter(systemPrompt: string, userMessage: string): Promise<string> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error("Missing OPENROUTER_API_KEY. Add it to .env before running the sample CLI or bot.");

  const response = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.OPENROUTER_SITE_URL || "http://localhost",
      "X-Title": "Innoverse AI Organiser",
    },
    body: JSON.stringify({
      model: DEFAULT_MODEL,
      temperature: 0.1,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ],
    }),
  });

  if (!response.ok) {
    const message = (await response.text()).slice(0, 1200);
    throw new Error(`OpenRouter API error (${response.status}): ${message}`);
  }

  const body = await response.json() as { choices?: Array<{ message?: { content?: string | null } }> };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("OpenRouter returned an empty response.");
  return content;
}

export async function processNote(
  rawNote: string,
  existingProjects: string[] = [],
  currentDate = new Date().toISOString().slice(0, 10),
): Promise<PipelineResult> {
  const [classificationPrompt, extractionTemplate] = await Promise.all([
    loadPrompt("01-classify.md"),
    loadPrompt("02-extract.md"),
  ]);
  const context = {
    CURRENT_DATE: currentDate,
    NOTE_TYPE: "Classify the source note using the categories below",
    EXISTING_PROJECTS: existingProjects.length ? existingProjects.join(", ") : "None yet",
  };
  const extractPrompt = `${classificationPrompt}\n\n${renderTemplate(extractionTemplate, context)}`;
  const rawDraft = await callOpenRouter(extractPrompt, rawNote);
  const initialCheck = validateExtraction(rawDraft, rawNote, currentDate);
  const initialData = initialCheck.data
    ? { ...initialCheck.data, action_items: withoutMetaTasks(initialCheck.data.action_items) }
    : null;
  if (initialCheck.passed && initialData) {
    return {
      output: initialData,
      rerouted: false,
      initialErrors: [],
      finalErrors: [],
      rawDraft,
      rawFinal: rawDraft,
    };
  }

  const reroutePrompt = renderTemplate(await loadPrompt("03-reroute-fix.md"), {
    CURRENT_DATE: currentDate,
    NOTE_TYPE: initialCheck.data?.note_type ?? "Classify the source note from its content",
  });
  const rerouteInput = JSON.stringify({
    source_note: rawNote,
    previous_draft: rawDraft,
    guardrail_errors: initialCheck.errors,
  }, null, 2);
  const rawFinal = await callOpenRouter(reroutePrompt, rerouteInput);
  const finalCheck = validateExtraction(rawFinal, rawNote, currentDate);
  const finalData = finalCheck.data
    ? { ...finalCheck.data, action_items: withoutMetaTasks(finalCheck.data.action_items) }
    : null;

  return {
    output: finalData,
    rerouted: true,
    initialErrors: initialCheck.errors,
    finalErrors: finalCheck.passed && finalData ? [] : finalCheck.errors,
    rawDraft,
    rawFinal,
  };
}
