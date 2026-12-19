/**
 * Where drafts would put cards on the boards, for the board's drafts overlay (PLAN.md
 * section 15): a faded card in the column a draft moves an item to, and draft items in
 * the column their state belongs in. The card itself stays where the tool has it until
 * the draft is applied.
 */
import type { Placement } from "../board";
import type { StatusCategory, WorkItem } from "../schemas";
import type { BoardSnapshot } from "../sync";
import type { DraftMark, OverlaidPlacement } from "./overlay";

export type GhostPlacement = Placement & { draftId: string };

type Column = BoardSnapshot["config"]["columns"][number];

/** Whether a board shows items of this project and type. */
function boardHolds(board: BoardSnapshot, item: WorkItem): boolean {
  if (board.source !== item.source.system) return false;
  const { config } = board;
  switch (config.tool) {
    case "jira":
      return config.projects.includes(item.source.project);
    case "azure-devops":
      return config.project === item.source.project && config.columns.some((column) => column.stateMappings[item.source.type] !== undefined);
    case "github":
      return config.project === item.source.project;
  }
}

/**
 * The column an item in a state sits in. Azure DevOps boards map each type's states to
 * columns. Jira's columns hold status ids, which drafts don't have, so a column named
 * like the status wins, then the first column of the status's category. A GitHub Project's
 * columns are its Status options, and an item's state is the option's name.
 */
export function columnForState(board: BoardSnapshot, item: Pick<WorkItem, "source">, category: StatusCategory | undefined): Column | undefined {
  const { config } = board;
  const state = item.source.state;
  switch (config.tool) {
    case "azure-devops": {
      const mapped = config.columns.find((column) => column.stateMappings[item.source.type] === state);
      if (mapped) return mapped;
      break;
    }
    case "jira": {
      const named = config.columns.find((column) => column.name.toLowerCase() === state.toLowerCase());
      if (named) return named;
      break;
    }
    case "github": {
      const option = config.columns.find((column) => column.name === state);
      if (option) return option;
      break;
    }
    default:
      config satisfies never;
  }
  return category ? config.columns.find((column) => column.category === category) : undefined;
}

const lastDraft = (mark: DraftMark) => mark.draftIds.at(-1) ?? "";

/**
 * Ghost placements for drafted items, one per item, as the board shows each card once (on its
 * card's board; all boards share one set of columns): a draft item on the first board that
 * holds its project and type, an item a move draft takes to another column on the move's
 * board, and an item whose drafted state belongs in another column on its card's board.
 *
 * `boards` come in board order, the order a card picks its board by. `items` are overlaid;
 * `placements` are the tool's own. `cardBoards` says each item's card's board; without it,
 * its first placement in board order is.
 */
export function ghostPlacements(
  items: readonly (WorkItem & { draft?: DraftMark })[],
  boards: readonly BoardSnapshot[],
  placements: readonly Placement[],
  overlaid: readonly OverlaidPlacement[] = [],
  cardBoards?: ReadonlyMap<string, string>,
): GhostPlacement[] {
  const order = new Map(boards.map((board, index) => [board.id, index]));
  const rank = (boardId: string) => order.get(boardId) ?? boards.length;
  const ghosts: GhostPlacement[] = [];
  for (const item of items) {
    const mark = item.draft;
    if (!mark || mark.pendingDelete) continue;
    const category = item.status === "removed" ? undefined : item.status;
    if (mark.isNew) {
      // A new item's area isn't known here, so not which team's board it lands on: the first that holds it.
      for (const board of boards) {
        const column = boardHolds(board, item) ? columnForState(board, item, category ?? "todo") : undefined;
        if (!column) continue;
        ghosts.push({ itemId: item.id, boardId: board.id, column: column.name, draftId: lastDraft(mark) });
        break;
      }
      continue;
    }
    const own = placements.filter((p) => p.itemId === item.id).sort((a, b) => rank(a.boardId) - rank(b.boardId));

    // A move draft is for one board, and shows there.
    const movedOn = new Set<string>();
    if (mark.changed.includes("column")) {
      for (const placement of own) {
        const moved = overlaid.find((p) => p.itemId === item.id && p.boardId === placement.boardId && p.draftId);
        if (!moved) continue;
        movedOn.add(placement.boardId);
        if (moved.column !== placement.column) ghosts.push({ ...placement, column: moved.column, draftId: moved.draftId ?? lastDraft(mark) });
      }
    }

    // A drafted state shows on the card's board only.
    if (!mark.changed.includes("state")) continue;
    const cardBoard = cardBoards?.get(item.id);
    const card = (cardBoard ? own.find((p) => p.boardId === cardBoard) : undefined) ?? own[0];
    if (!card || movedOn.has(card.boardId)) continue;
    const board = boards.find((b) => b.id === card.boardId);
    const column = board ? columnForState(board, item, category) : undefined;
    if (column && column.name !== card.column) ghosts.push({ ...card, column: column.name, draftId: lastDraft(mark) });
  }
  return ghosts;
}
