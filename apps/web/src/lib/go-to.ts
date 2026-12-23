/**
 * "Go to the selected item" in the views that load a page at a time, the board and the list
 * (PLAN.md section 15): how many pages one click may ask for, and how long a page it asks for.
 */

/** Pages one "Go to" may ask for before it says the item is too far: each is as long as it takes, so a few are plenty. */
export const GOAL_PAGES = 20;

/**
 * How long a page reaches the item at `index` of its lane, cell or group, with `loaded` of them
 * there already: as far as the item and a page past it, never less than a `page` nor more than the api's `limit`.
 */
export const pageToReach = (index: number, loaded: number, page: number, limit: number) => Math.min(limit, Math.max(page, index + 1 - loaded + page));
