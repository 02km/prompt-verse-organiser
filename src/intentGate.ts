export type IncomingIntent = "task_or_note" | "question" | "small_talk";

const SMALL_TALK = /^(hi|hey|hello|yo|how are you|how's it going|thanks|thank you|thx|ok|okay|yes|no|yep|nope|cool|nice|got it|sounds good|cheers)[!.\s]*$/i;
const QUESTION = /^(what can you do|what do you do|what can i do|who are you|what'?s? due(?:\s+today)?|what(?:'s| is) (?:on|in) (?:my )?(?:plate|todo|schedule)|what are my tasks|help(?: me)?(?:\s+(?:with|for))?$|commands?|how do i use this|what can i ask you)$/i;

export function classifyIncoming(raw: string): IncomingIntent {
  const text = raw.trim();
  if (!text) return "small_talk";
  if (/^#?\d+$/.test(text)) return "task_or_note";
  const cleaned = text.replace(/[?!.,]+$/, "").trim();
  if (SMALL_TALK.test(cleaned)) return "small_talk";
  if (QUESTION.test(cleaned)) return "question";
  return "task_or_note";
}
