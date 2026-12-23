export function parseTaskId(text: string): number | null {
  const trimmed = text.trim().replace(/^#/, "");
  if (!/^\d+$/.test(trimmed)) return null;
  const id = Number(trimmed);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function isAcknowledgment(text: string): boolean {
  return /^(hi|hey|hello|yo|thanks|thank you|ty|ok|okay|cool|nice|great|sounds good|got it|cheers|bye)[.!]*$/i.test(text.trim());
}
