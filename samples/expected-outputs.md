# Expected outputs (reference date: 2026-12-23)

Reference fixtures for prompt tests and review. The model may phrase tasks and summaries differently; owners and dates must follow the source. For compactness, the JSON below omits nullable planning fields (`planned_date`, `planned_time`, `location`, `estimated_minutes`, and estimate metadata), which the runtime schema defaults to null.

## 01 — meeting notes

```json
{
  "note_type": "meeting",
  "project": "Holiday Banner Promo",
  "summary": "Confirmed a 15% discount on 100-micron monomeric vinyl orders through month-end. Pricing, social graphics, and ink stock checks remain.",
  "follow_up_question": null,
  "action_items": [
    { "task": "Send the updated pricing PDF to Sam", "owner": "Muhammed", "due_date": "2026-12-25", "priority": "high", "status": "todo", "needs_clarification": false, "clarification_reason": null },
    { "task": "Update the quote sheet with revised pricing", "owner": "Sam", "due_date": null, "priority": "medium", "status": "todo", "needs_clarification": true, "clarification_reason": "No due date mentioned." },
    { "task": "Finalize the Instagram carousel graphic", "owner": "Aaliyah", "due_date": "2026-12-24", "priority": "high", "status": "todo", "needs_clarification": false, "clarification_reason": null },
    { "task": "Confirm TE2 black ink stock before the print run", "owner": null, "due_date": "2026-12-28", "priority": "high", "status": "todo", "needs_clarification": true, "clarification_reason": "No owner assigned." }
  ]
}
```

## 02 — voice transcript

```json
{
  "note_type": "voice_memo",
  "project": "Personal & Dev Tasks",
  "summary": "Reminders cover emailing the landlord, hardware-store items, and pushing and testing a guardrail fix.",
  "follow_up_question": null,
  "action_items": [
    { "task": "Email the landlord about the garage door lock", "owner": null, "due_date": "2026-12-24", "priority": "high", "status": "todo", "needs_clarification": true, "clarification_reason": "No owner explicitly named." },
    { "task": "Pick up cable ties and a replacement halogen bulb for the dehydrator", "owner": null, "due_date": null, "priority": "low", "status": "todo", "needs_clarification": true, "clarification_reason": "No owner or due date mentioned." },
    { "task": "Push the guardrail fix to GitHub and test the sample notes", "owner": null, "due_date": "2026-12-23", "priority": "high", "status": "todo", "needs_clarification": true, "clarification_reason": "No owner explicitly named." }
  ]
}
```

## 03 — brain dump

```json
{
  "note_type": "brain_dump",
  "project": "Innoverse AI Organiser",
  "summary": "A backlog of organiser improvements includes calendar sync, a quick-win command, README polish, voice transcription, and a storage comparison.",
  "follow_up_question": "Which improvement should be prioritized first?",
  "action_items": [
    { "task": "Explore Google Calendar sync for dated tasks", "owner": null, "due_date": null, "priority": "low", "status": "todo", "needs_clarification": true, "clarification_reason": "No owner or due date mentioned." },
    { "task": "Consider a /whatnow command for 15-minute quick wins", "owner": null, "due_date": null, "priority": "low", "status": "todo", "needs_clarification": true, "clarification_reason": "No owner or due date mentioned." },
    { "task": "Clean up the README and add a Telegram button screenshot", "owner": null, "due_date": null, "priority": "medium", "status": "todo", "needs_clarification": true, "clarification_reason": "No owner or due date mentioned." },
    { "task": "Explore Whisper voice-note transcription support", "owner": null, "due_date": null, "priority": "low", "status": "todo", "needs_clarification": true, "clarification_reason": "No owner or due date mentioned." },
    { "task": "Compare SQLite with a JSON file for local testers", "owner": null, "due_date": null, "priority": "medium", "status": "todo", "needs_clarification": true, "clarification_reason": "No owner or due date mentioned." }
  ]
}
```
