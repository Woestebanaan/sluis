/**
 * Finding a setting (PLAN.md milestone 28): the Settings page's search, over each setting's
 * title, its id and what it does. Every word typed has to be in a setting somewhere; one found
 * in the title counts most, then the id, then the description, and the list's own order decides
 * between equals. An id can be typed whole (`sync.full.at`) or by its parts ("full sync").
 */
import type { Setting, SettingList } from "./settings-list";

const lower = (text: string): string => text.toLowerCase();

/** An id as words too: `sync.changes.everyMinutes` is also "sync changes every minutes". */
const idWords = (id: string): string => lower(`${id} ${id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/\./g, " ")}`);

/** The words of a search, each once. */
const wordsOf = (query: string): string[] => [...new Set(lower(query).split(/\s+/).filter(Boolean))];

/** The ids of the settings a search finds, best first. None for an empty search. */
export function searchSettings<List extends SettingList>(list: List, query: string): (keyof List & string)[] {
  const words = wordsOf(query);
  if (words.length === 0) return [];
  const found: { id: keyof List & string; score: number }[] = [];
  for (const [id, setting] of Object.entries<Setting>(list)) {
    const [title, name, rest] = [lower(setting.title), idWords(id), lower(`${setting.description} ${Object.values(setting.choices ?? {}).join(" ")}`)];
    let score = 0;
    for (const word of words) {
      const points = title.includes(word) ? 4 : name.includes(word) ? 2 : rest.includes(word) ? 1 : 0;
      if (points === 0) {
        score = 0;
        break;
      }
      score += points;
    }
    if (score > 0) found.push({ id: id as keyof List & string, score });
  }
  // Array.sort is stable: equals stay in the list's order.
  return found.sort((a, b) => b.score - a.score).map(({ id }) => id);
}

/** Whether every word of a search is in a text, for what's found besides settings: a section's own name. */
export function matchesSearch(text: string, query: string): boolean {
  const words = wordsOf(query);
  return words.length > 0 && words.every((word) => lower(text).includes(word));
}
