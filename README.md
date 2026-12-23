# Prompt-Verse AI Organiser

A single-user Telegram bot that turns messy notes, meeting transcripts, and brain dumps into a small, checkable task list. It uses versioned prompts, deterministic guardrails, and a persisted intake state so it asks once for a missing date or time instead of guessing.

This is a personal organizer, not a team project-management tool. It runs as one local bot process and stores data in a local JSON file.

## What it does

- Extracts tasks from a note in one model request, with one optional correction pass if a guardrail fails.
- Categorizes each task as `deadline`, `event`, `errand`, or `idea` and checks only the slots that category requires.
- Saves the task immediately. If a deadline has no due date, or an event is missing a date/time, it saves the task as `needs_info` and asks once. The follow-up is persisted in `data/store.json`, so a bot restart does not drop it.
- Shows a short confirmation card. A single task gets a 3-line card with Done/Cancel buttons. Several tasks get a compact list with the summary and owner, with `/refresh` for the full planning view.
- Surfaces model priority (high/medium/low) and deadline colors. `/done` with no id lists the five most recent completions, so done work is visible, not just open work.
- Answers small talk and capability questions without creating a task. A bare number opens that task. After referencing a task, you can say “cancel that”, “mark it done”, or “move it to Friday” without repeating the number.
- Keeps a 14-day and 35-day planning view with deadline colors, overdue work, planned work, and backlog.
- Runs background research for a task and updates it with a summary, source links, and deduplicated subtasks.
- Stores everything locally in `data/store.json`. The bot refuses to start without an allowlisted Telegram user ID.

## What it is not

- Not a calendar, not a group collaboration tool, and not a full project manager. There is no OAuth, no calendar sync, and no multi-user auth yet.
- No voice-note transcription, no natural-language Q&A over old notes, and no proactive morning nudge yet. See the "What I would improve with more time" section below.
- The model can misclassify a category, a date, or an owner. Guardrails catch many errors, but not all. Read the extracted task before relying on it.
- The store is plain JSON with no encryption. Do not use it for highly sensitive material.

## How this meets the brief

| Brief requirement | Where it is answered |
| --- | --- |
| Make sense of notes: paste messy text and get a short summary plus action items, with owner and due date where the text gives them | `prompts/02-extract.md` and `src/pipeline.ts` produce a summary and verb-first action items. The model only sets an owner or date when the source supports it; `src/intake.ts` then checks the category's required slots. `How intake works` below explains the four categories and the one follow-up. |
| Keep you organised: one place across notes, showing what is due, what is done, and what matters most | `src/db.ts` stores every task in `data/store.json`. `/refresh` shows the next 14 days with overdue, planned, due-soon, and backlog sections; `/today` and `/weekly` focus the view; `/projects` groups open work; each task carries a high/medium/low priority and deadline colors. `/done` marks a task complete and `/done` with no id lists the five most recent completions. `/research` adds background work. |
| Creativity in how it organises | Four task categories, immediate save with one targeted follow-up, persisted `needs_info` state, separate deadline vs planned scheduling, 14/35-day planning windows, background research, a narrow intent gate, and last-referenced actions (`cancel that`, `mark it done`, `move it to Friday`). The default reply is compact; `/refresh` is the full view. |
| It must run: live link or clear local steps | There is no public live link in this repo. `Quick start` gives copy-paste local steps for the repo's actual OS, including a Windows PowerShell path, the exact env vars, the Telegram user-ID step, `npm test`, `npm start`, and a smoke checklist. The bot is a local polling process, not a hosted service. |
| Test at least three note sets and include samples | `samples/01-meeting-notes.txt`, `02-voice-transcript.txt`, and `03-brain-dump.txt` are three different inputs, with `samples/expected-outputs.md`. `npm test` is the offline suite; `npm run test:samples` re-runs the live model against all three (requires a key and may incur usage). |
| Keep API keys and secrets out of the repo | `.env.example` contains placeholders only. `.env.local` is ignored by Git and is not tracked. The README and tests contain no real keys; see `Security and code quality` below. |
| Aim for 6–8 hours; simple working beats ambitious | This is a single-user local bot with a JSON store and no hosted infrastructure. Phase 2 features are documented as not built, so the submission stays inside the intended scope. |
| Public repo, README with run/decisions/AI use/failure/improvements | This README has quick start, environment table, smoke checklist, commands, intake rules, data/privacy, architecture, design decisions, AI use, the AI mistake/fix, Phase 2 improvements, and a submission checklist. |
| Optional demo video up to 3 minutes | No video or screenshots are included yet; the submission checklist marks the live capture as pending. A 90-second screen recording can be made from the smoke checklist. |

## Quick start (about 5 minutes)

Requirements: Node.js 20.6+ (tested on 25.3.0), npm, a Telegram account, and an OpenRouter account with an API key.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create a Telegram bot with [@BotFather](https://t.me/BotFather). Send `/newbot`, choose a name and username, and copy the token it gives you.

3. Get your numeric Telegram user ID. Message [@userinfobot](https://t.me/userinfobot) from your own account and copy the number it replies with. Do not use your username or the bot's ID.

4. Create your local env file from the template:

   ```bash
   cp .env.example .env.local
   ```

   On Windows PowerShell, use:

   ```powershell
   Copy-Item .env.example .env.local
   notepad .env.local
   ```

5. Fill in `.env.local`:

   ```dotenv
   OPENROUTER_API_KEY=your_openrouter_key
   OPENROUTER_MODEL=openrouter/free
   TELEGRAM_BOT_TOKEN=your_bot_token_from_botfather
   TELEGRAM_ALLOWED_USER_ID=your_numeric_telegram_id
   APP_TIMEZONE=Africa/Johannesburg
   ```

   `TELEGRAM_ALLOWED_USER_ID` must be the numeric ID from step 3. The bot ignores everyone else. Run the bot in a private direct message; it is not configured for groups.

6. Run the offline tests first:

   ```bash
   npm test
   ```

   You should see 44 passing tests and no failures. This does not call the model.

7. Start the bot:

   ```bash
   npm start
   ```

   You should see `AI Organiser Telegram bot running.` Keep that terminal open. On Windows, leave the terminal window open or use a process manager/always-on machine; the repo does not include a service setup.

8. Open your bot in Telegram, send `/start`, then try one of the messages in [Smoke test](#smoke-test-before-you-submit).

The JSON store is created at `data/store.json` on the first saved task. It is local and ignored by Git. Back it up before resetting it. Delete it to start clean; the bot recreates it.

## Environment variables

| Variable | Required | What it does |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | Yes for extraction/research | OpenRouter API key. Without it, the bot cannot call the model. |
| `OPENROUTER_MODEL` | No | Defaults to `openrouter/free`. If the free model returns empty responses, try another model id here. |
| `TELEGRAM_BOT_TOKEN` | Yes | Token from BotFather. |
| `TELEGRAM_ALLOWED_USER_ID` | Yes | Your numeric Telegram user ID. The bot exits without it. |
| `APP_TIMEZONE` | No | IANA timezone used for “today” and relative dates. Default: `Africa/Johannesburg`. |
| `ORGANISER_DATA_DIR` | No | Overrides the data directory. Useful for isolated tests; normally leave it unset. |

Never commit `.env.local` or paste a token in chat. `.env.local` is ignored by Git. If a token leaks, revoke it in BotFather/OpenRouter and create a new one.

## Smoke test before you submit

Run these in order in your own Telegram chat. The model can choose different wording, but the behavior should match.

1. **Small talk:** send `hi`. Expected: a friendly reply, no task, no model extraction.
2. **Question:** send `what can you do?`. Expected: the command/help text, no task.
3. **Complete deliverable:** send `Submit the client proposal to Dana by Friday`. Expected: a compact card with a due date, owner if the model found one, and Done/Cancel buttons.
4. **Incomplete deliverable:** send `Submit the client proposal` with no date. Expected: the task is saved and the bot asks for a due date with Today/Tomorrow/+7 days/No date buttons. Reply `Friday`, or press a button. Expected: the same task updates and the card changes. Say `No date` if you want it to become an errand instead.
5. **Event:** send `Sync with Sam tomorrow at 3pm`. Expected: an event card with the date/time. If the model does not capture the time, the bot asks once.
6. **Errand:** send `Buy cable ties`. Expected: an errand card ready immediately; the bot should not ask for a date.
7. **Messy multi-person note:** send a short note with two or three people and tasks. Expected: a compact list of tasks, with `/refresh` for the full 2-week view.
8. **Reference + action:** send `2` (or the number of a task from `/refresh`), then `cancel that`, `mark it done`, or `move it to Friday`. Expected: the action resolves to that task. If you have not referenced a task, `cancel that` should ask which task rather than invent one.
9. **Restart:** stop `npm start`, start it again, then reply to a saved intake question. Expected: the reply still updates the same task because the active intake is persisted.
10. **Done view:** send `/done <task_id>` for a task you just completed, then send `/done` with no id. Expected: a “Recently done” list containing that task and its completion date.

If a message does something unexpected, send `/help` and check [Troubleshooting](#troubleshooting). The offline suite is the reliable check; the live model can vary.

## Commands

| Command | What it does |
| --- | --- |
| `/start` | Intro and quick links. |
| `/refresh` | 14-day planning view: overdue, due soon, planned work, backlog, and `needs_info` items. |
| `/daily` | Same as `/refresh`. |
| `/weekly` | 35-day outlook. |
| `/today` | Focus list: due today or high priority. |
| `/projects` | Open tasks grouped by project. |
| `/research <task_id> [question]` | Start background research for a task. The bot replies when it finishes. |
| `/done <task_id>` | Mark a task done; `/done` with no id shows the five most recent completions. |
| `/cancel <task_id>` | Cancel a task. Research updates for it are ignored. |
| `/skip` | Dismiss the pending extractor question or intake prompt. |
| `/help` | Full command list. |

Free text:

- Send a note to extract tasks. Greetings, acknowledgments, and capability/schedule questions get a conversational reply and do not create tasks.
- Reply to the exact intake question message with a date/time, or use its buttons. The prompt stays valid for 24 hours. `/skip` leaves the task `needs_info`.
- Reply to an extractor follow-up question within 15 minutes. That follow-up is in memory and expires on restart.
- A bare number like `2` opens task 2. `#2` also works.
- After referencing a task, say `cancel that`, `mark it done`, or `move it to Friday`. If there is no last referenced task, the bot asks which task instead of guessing.
- `cancel the meeting` is not treated as a task action; it may be extracted as a note. Use `/cancel <id>` for a known task.

## How intake works

Every extracted task gets a category and a deterministic slot check. The model classifies the category; the code decides whether the task is ready or needs information. This is not another model call.

| Category | Required slots | Behavior when missing |
| --- | --- | --- |
| `deadline` | Task, due date | Saves immediately, asks for the due date once. “No date” downgrades it to an errand instead of blocking. |
| `event` | Task, date, time | Saves immediately, asks for whatever is missing. A time can be given as `3pm`; “no time” downgrades it to a deadline with the date. |
| `errand` | Task only | Ready immediately, even with no date. |
| `idea` | Task only | Ready immediately, even with no date. |

Owner is optional. If the note names someone, the model uses that name; otherwise the card shows `you` and the bot does not ask. A missing owner no longer triggers a clarification question.

Persisted intake state on each task:

- `intake_category`: the category.
- `intake_status`: `ready` or `needs_info`.
- `missing_slots`: `due_date`, `date`, or `time`.

The bot keeps one active intake per chat for 24 hours, storing the task ID, question message ID, category, and missing slots. Replying to that message or pressing a button updates the same task. If the answer still does not fill the slot, the bot asks once more; it does not loop. `/skip` leaves the task in `needs_info` for `/refresh`. A new non-reply message clears the old prompt, but the old task remains in `/refresh` as `needs_info`.

## Data, privacy, and safety

- Notes you send and extracted task content are sent to OpenRouter. Reference search terms go to Wikipedia. Research also uses OpenRouter.
- The store is a local plain JSON file. It is not encrypted and is not synced to a cloud service. Treat it like a notes file: back it up and do not share it publicly.
- The bot only responds to the single allowed Telegram user ID. It is not designed for group chats or multiple users. Adding per-user auth is a Phase 2 storage/security upgrade.
- Research jobs are persisted in the store and recovered on restart, but the bot process must be running to execute them. If the bot is off, queued work waits.
- The `.env.local` file contains secrets. Keep it out of Git and screenshots. The repo includes `.env.example`, not real keys.

## Security and code quality

- **Single-user boundary:** the bot requires `TELEGRAM_ALLOWED_USER_ID` and ignores other Telegram users. It is a local polling bot, not a public webhook service. Anyone with the bot token could control it, so keep the token secret.
- **Secrets:** `.env.example` has placeholders; `.env.local` is ignored by Git and is not tracked. A secret scan found no live keys in the repository.
- **Model output:** every extraction passes through Zod and the guardrails before it is saved. Dates must be real and supported by the source, summaries are capped, owner matching is whole-word, and errands/ideas are not forced into a date clarification. The code still cannot prove a mentioned person was assigned; the prompt rules and human review matter.
- **No code execution or arbitrary writes:** the app has no shell/eval/child-process path and does not write files based on model output. It writes the JSON store atomically through a temp file and rename.
- **Outbound calls:** extraction/research call OpenRouter; reference lookup calls the fixed Wikipedia API endpoint and parses results back to that host. The fallback is a Google search link the user clicks, not an app-side fetch.
- **Input handling:** task IDs from commands and callbacks are numeric and looked up in the store; user text is rendered as plain Telegram text, not HTML/markdown. Errors are shown to the chat, research jobs run serially, and interrupted jobs are recovered or failed rather than silently lost.
- **Verification:** `npx tsc --noEmit`, `npm test`, and a clean `npm start` boot were run. The live Telegram smoke test and screenshots are still pending, so the README marks that item honestly.
- **Known limits:** the JSON store is not encrypted, there is no per-user auth, and deleting `data/store.json` deletes the task history. Back it up; do not use this for highly sensitive material.

## Architecture and prompt-verse decisions

- `src/bot.ts` — Telegram commands, messages, intake replies, action resolution, keyboards, and the research worker.
- `src/pipeline.ts` — builds prompts, calls OpenRouter once for classify+extract, retries once on guardrail failure, and returns the validated result.
- `src/guardrails.ts` — Zod schemas, calendar/date validation, source-date evidence, whole-word owner matching, summary length, clarification consistency, and errand/idea no-date rules.
- `src/intake.ts` — category inference/assessment, required-slot logic, answer parsing, and date/time parsing.
- `src/intentGate.ts` — narrow routing for small talk and capability/schedule questions before extraction.
- `src/taskRefs.ts` — resolves `cancel that`, `mark it done`, and `move it to Friday` against an explicit ID or the chat's last referenced task.
- `src/db.ts` — JSON store, tasks/notes/jobs/active intakes/last-referenced IDs, atomic writes, and migration of older records.
- `src/planning.ts` — 14/35-day windows, grouping, deadline colors, and formatting.
- `src/agent.ts` — background research orchestration, retries, and interruption recovery.
- `src/references.ts` — reference query generation, Wikipedia lookup with a short timeout, fixed-host URL parsing, and fallbacks.
- `prompts/01-classify.md`, `02-extract.md`, `03-reroute-fix.md`, `04-task-research.md` — versioned prompts. Classification and extraction share one request; only a guardrail failure triggers the correction request.
- `samples/` — three messy inputs and reference outputs.
- `tests/` — offline unit/integration tests, including the intake rules, intent gate, task actions, active intakes, last-referenced IDs, planning, references, and research.

The local guardrails check schema, real calendar dates, supported source-date evidence, two-sentence summaries, whole-word owner names, and the rule that errands/ideas do not need a date clarification. They cannot prove that a date or person belongs to a specific task, or that a mentioned person was explicitly assigned. The prompt rules and human review remain important.

## Testing and samples

Run the offline suite:

```bash
npm test
```

The 44 tests cover extraction guards, date parsing (including `02 Feb 2027`), explicit schedule/time/location/estimate fields, user-vs-agent estimates with confidence, 14/35-day views and deadline colors, single-call extraction, background research parsing and repair, durable job recovery, in-place updates, task cancellation, completion timestamps and the recent-done list, bare-number/acknowledgment intent, the small-talk/question gate, task actions (`cancel that`, `mark it done`, `move it to Friday`), four-category intake rules, persisted active intakes, and last-referenced IDs.

Run the three samples against the live model (uses API calls and may incur provider usage):

```bash
npm run test:samples
```

This requires a working OpenRouter key and model availability. It has been known to return an empty upstream response or be slow; `npm test` is the reliable offline check. The samples use `2026-12-23` as the reference date.

- `samples/01-meeting-notes.txt` — delegation, relative dates, and an unassigned task.
- `samples/02-voice-transcript.txt` — run-on transcript, mixed errands, and relative dates.
- `samples/03-brain-dump.txt` — rough ideas with no dates, to discourage invented deadlines.
- `samples/expected-outputs.md` — reference outputs.

## Design decisions

- One classify+extract model request, then deterministic validation. The model is not asked to guarantee schema compliance; code checks it.
- Never invent owners, dates, estimates, or locations. Use `null` or ask. Missing owners are optional; missing required date/time slots are asked once.
- Slot filling is category-specific and saved immediately. A task is never lost while waiting for an answer.
- Deadline urgency is separate from planned scheduling: colors come from the due date, while `planned_date`, `planned_time`, and `location` describe when the user intends to work.
- Estimates are marked `user` or `agent` with confidence; missing planning context is surfaced rather than silently invented.
- Completion is a timestamped status, not deletion. `/done` with no id shows the five most recent completions, and `/today` surfaces high-priority or due-today work. Priority is model-assigned and is not a guarantee of importance.
- The JSON store is deliberately simple for a single user. SQLite/Postgres/Supabase and per-user auth are later, if the bot is opened beyond one person.
- The intent gate is intentionally narrow. It catches greetings, acknowledgments, and direct “what can you do / what's due / what are my tasks” questions, but it does not swallow task requests such as “Can you send the pricing PDF?” or “help me plan my week.”

## How AI was used

The initial boilerplate and sample fixtures were drafted with AI assistance. The prompt constraints, validation behavior, owner/date edge cases, and final run checks were reviewed and exercised locally. The 44 offline tests cover the extraction guards, date parsing, explicit schedule fields, estimates with confidence, planning views, research parsing/recovery, task updates, cancellation, completion timestamps/recent-done, intent routing, task actions, and the four-category intake rules with persisted active intakes and last-referenced IDs.

## Where the AI got it wrong and how I fixed it

- `02 Feb 2027` was initially rejected because the source-date guardrail only knew ISO and relative formats. I added day–month-name parsing and a regression test; the Java note now keeps `2027-02-02`.
- The first intake idea treated a missing owner as a required clarification. That made the bot ask about owners on almost every note. I made owner optional, required only the category's real slots, and added a guardrail rule that errands/ideas must not be flagged for having no date.
- The multi-task default was too verbose. Single tasks now get a short card and multiple tasks get a compact list with the summary and owner, with `/refresh` as the full planning breakdown.
- Known limitation: the live model can still choose a category or date differently from what you meant. The guardrails and the one-shot follow-up reduce, but do not eliminate, that risk.

## What I would improve with more time (Phase 2 — not built yet)

These are deliberately documented for later, not implemented in this submission:

1. **Proactive 08:00 SAST nudge** — one message with overdue items, due-today items, and any task in `needs_info` for more than 24 hours. Use `node-cron`, a systemd timer, or a GitHub Actions ping; the bot must be running to send it.
2. **Q&A over past notes** — keyword/date filter over `notes` + `tasks`, then a grounded OpenRouter answer using only matching records. No vector database needed for one user.
3. **Voice-note transcription** — handle Telegram `message:voice`, transcribe with Whisper/Groq or a local model, and pipe the transcript into the same intent → intake → extraction flow.
4. **Calendar sync and storage upgrade** — Google Calendar OAuth or an `.ics` export for confirmed events/deliverables, then SQLite/Postgres/Supabase with the existing `src/db.ts` repository interface and per-user auth before groups or a public audience.

Conversational references are partially built now: explicit IDs, last-referenced resolution for `cancel that` / `mark it done` / `move it to Friday`, and a persisted last-task ID per chat. The later version would add ambiguity questions (“Do you mean #14?”), a pending reschedule when no date is included, and multi-turn update/delete context.

## Submission checklist

- [ ] `npm test` passes (44 tests).
- [ ] `npm start` starts and logs `AI Organiser Telegram bot running.`
- [ ] The smoke-test messages above behave as described in your own Telegram chat, including the `/done` recent-completions list and the compact summary/owner on multi-task notes.
- [ ] A restart does not drop an active intake; replying to it still updates the task.
- [ ] `data/store.json` is either clean/reset or contains only tasks you intend to demo.
- [ ] `.env.local` is ignored and contains no committed token/key.
- [ ] The public repo includes `README.md`, `samples/`, `prompts/`, `src/`, `tests/`, and `.env.example`.
- [ ] Two screenshots or a short screen recording show the intake question and the updated card. Live screenshots/messages still need to be captured by the person running the bot; this repo does not include them.
