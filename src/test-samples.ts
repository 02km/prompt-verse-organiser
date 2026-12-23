import { readFile } from "node:fs/promises";
import path from "node:path";
import { processNote } from "./pipeline.js";

const samples = [
  "01-meeting-notes.txt",
  "02-voice-transcript.txt",
  "03-brain-dump.txt",
];

async function main(): Promise<void> {
  const referenceDate = "2026-12-23";
  const knownProjects: string[] = [];
  for (const filename of samples) {
    const source = await readFile(path.resolve(process.cwd(), "samples", filename), "utf8");
    console.log(`\n=== ${filename} ===`);
    const result = await processNote(source, knownProjects, referenceDate);
    console.log("Type:", result.output?.note_type ?? "unvalidated");
    console.log("Rerouted:", result.rerouted);
    if (result.initialErrors.length) console.log("Initial guardrail errors:", result.initialErrors);
    if (result.finalErrors.length) console.log("Final guardrail errors:", result.finalErrors);
    console.log("Output:", JSON.stringify(result.output, null, 2));
    if (result.output && !knownProjects.includes(result.output.project)) knownProjects.push(result.output.project);
    if (!result.output) process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
