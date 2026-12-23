export interface ReferenceResult {
  title: string;
  url: string;
  excerpt: string;
}

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const SEARCH_INTENT = /\b(study|learn|practice|research|understand|explore|reference|algorithm|test|exam|build|implement|debug|compare)\b/i;
const STOP_WORDS = new Set([
  "a", "an", "and", "about", "for", "from", "how", "i", "in", "into", "is", "it", "me",
  "of", "on", "or", "please", "study", "the", "to", "with", "test", "exam", "learn",
]);

export function buildReferenceQuery(note: string): string | null {
  if (!SEARCH_INTENT.test(note)) return null;
  const withoutDates = note
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?[, ]+\\d{4}\\b`, "gi"), " ")
    .replace(new RegExp(`\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`, "gi"), " ")
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g, " ")
    .replace(/\b\d{4}\b/g, " ");
  const terms = withoutDates.toLowerCase().match(/[a-z][a-z0-9+#.-]*/g) ?? [];
  const query = [...new Set(terms.filter((term) => term.length > 2 && !STOP_WORDS.has(term)))].slice(0, 8).join(" ");
  return query || null;
}

export function parseReferenceResponse(payload: unknown): ReferenceResult | null {
  if (!payload || typeof payload !== "object") return null;
  const pages = (payload as { pages?: unknown }).pages;
  if (!Array.isArray(pages)) return null;
  for (const page of pages) {
    if (!page || typeof page !== "object") continue;
    const item = page as { title?: unknown; key?: unknown; description?: unknown; excerpt?: unknown };
    if (typeof item.title !== "string" || !item.title.trim()) continue;
    const key = typeof item.key === "string" && item.key.trim()
      ? item.key.trim()
      : item.title.trim().replace(/\s+/g, "_");
    const safePath = encodeURIComponent(key).replace(/%2F/gi, "%252F");
    return {
      title: item.title.trim(),
      url: `https://en.wikipedia.org/wiki/${safePath}`,
      excerpt: typeof item.description === "string"
        ? item.description.replace(/<[^>]*>/g, "").trim()
        : typeof item.excerpt === "string" ? item.excerpt.replace(/<[^>]*>/g, "").trim() : "",
    };
  }
  return null;
}

function fallbackReference(query: string): ReferenceResult {
  if (/\bjava\b/i.test(query) && /\b(algorithm|problem|solving)\b/i.test(query)) {
    return {
      title: "Java algorithm practice exercises (GeeksforGeeks)",
      url: "https://www.geeksforgeeks.org/java/java-exercises/",
      excerpt: "Practice problems include searching, sorting, arrays, and other Java fundamentals.",
    };
  }
  return {
    title: `Web search: ${query}`,
    url: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
    excerpt: "The reference service was unavailable; this link opens web search results.",
  };
}

export async function findReference(
  note: string,
  fetcher: typeof fetch = fetch,
): Promise<ReferenceResult | null> {
  const query = buildReferenceQuery(note);
  if (!query) return null;
  const endpoint = new URL("https://en.wikipedia.org/w/rest.php/v1/search/page");
  endpoint.searchParams.set("q", query);
  endpoint.searchParams.set("limit", "1");
  try {
    const response = await fetcher(endpoint, {
      headers: {
        Accept: "application/json",
        "Api-User-Agent": "prompt-verse-organiser/1.0 (local reference lookup)",
      },
      signal: AbortSignal.timeout(1800),
    });
    if (!response.ok) return fallbackReference(query);
    return parseReferenceResponse(await response.json()) ?? fallbackReference(query);
  } catch {
    return fallbackReference(query);
  }
}
