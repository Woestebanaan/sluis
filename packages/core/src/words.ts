/**
 * A few things said in one sentence, wherever a message of sluis lists them: what a connection
 * still needs (PLAN.md milestone 28), the fields a draft changes (section 11), the kinds an item
 * may sit under; and what anything thrown says. Pure.
 */

/** "a", "a and b", "a, b and c"; with "or": "a, b or c". Nothing for none. */
export const listWords = (words: readonly string[], joiner: "and" | "or" = "and"): string =>
  words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} ${joiner} ${words.at(-1)}`;

/** A word with its article, where the word is one this app says: "a sprint", "an iteration", "an Issue", and "a User Story", which starts with a u that isn't said as one. */
export const withArticle = (word: string): string => `${/^[aeio]/i.test(word) ? "an" : "a"} ${word}`;

/** A long list cut short: the first twelve, "and 5 more". */
export const listUpTo = (values: readonly string[], most = 12): string =>
  values.length > most ? `${values.slice(0, most).join(", ")} and ${values.length - most} more` : values.join(", ");

/** What anything thrown says: an error's message, and anything else as text. */
export const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
