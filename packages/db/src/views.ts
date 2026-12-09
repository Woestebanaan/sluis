/**
 * POST /api/views/resolve: a view's items in one piece, for the command menu's search and the
 * parent picker. Filtering happens here. The graph (graph.ts), the board (board.ts) and the list
 * (list.ts) read a page at a time instead.
 */
import { type ResolvedView, type ViewSpec,
} from "@planner/core";
import type { Db } from "./client";
import { withoutDescription } from "./mapping";
import { StaleRequestError } from "./cursor";
import { runQuery } from "./query";

/**
 * How many items resolveView reads unless its query says otherwise. Only the command menu and
 * the parent pickers read a view in one piece; the graph, the board and the
 * list page through graph.ts, board.ts and list.ts.
 */
export const VIEW_LIMITS = { graph: 500, list: 10_000, plan: 500 } as const;

/** The board isn't read in one piece any more. The route answers 400. */
export class BoardViewError extends StaleRequestError {
  constructor() {
    super("The board loads a cell at a time from POST /api/board now. Reload the page to get the new version of the app.");
  }
}

/** Throws a ZodError when the spec's query isn't valid. */
export async function resolveView(db: Db, spec: ViewSpec): Promise<ResolvedView> {
  if (spec.view === "board") throw new BoardViewError();
  const limit = spec.query.limit ?? VIEW_LIMITS[spec.view];
  const result = await runQuery(db, { ...spec.query, limit }, { omitDescription: true });
  const items = result.items.map(withoutDescription);
  const common = { items, truncated: result.truncated, limit };

  switch (spec.view) {
    case "graph":
      // A tree of parents: each item carries its own. Links and possible duplicates are in the item's details.
      return { view: "graph", ...common };
    case "list":
      return { view: "list", ...common };
    case "plan":
      // The Planning view pages through the tree (graph.ts); in one piece its items are a list.
      return { view: "list", ...common };
  }
}
