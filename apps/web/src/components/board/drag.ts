/**
 * How dragging on the board works, on @dnd-kit/react (docs/notes/dnd-kit.md). Drag state lives
 * in signals outside React, so a pointer move re-renders nothing; only the cards on screen are
 * drop targets, since the board is virtualized.
 */
import { CollisionPriority, type CollisionDetector, type Draggable, type Droppable } from "@dnd-kit/abstract";
import { closestCorners } from "@dnd-kit/collision";
import { Accessibility, KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";

/** What a card's drag source and drop target carry. */
export interface CardData {
  [key: string]: unknown;
  kind: "card";
  /** The cell it's in. */
  cell: string;
  /** "SHOP-14", for what a screen reader hears. */
  name: string;
}

/** What a cell's drop target carries. */
export interface CellData {
  [key: string]: unknown;
  kind: "cell";
  /** "Done", or "Done, Expedite" with lanes. */
  name: string;
}

export const cardData = (source: Draggable | Droppable | null | undefined) => (source?.data as CardData | CellData | undefined);

/** The cell a drag is over: the card's cell, or the cell itself. */
export const cellOf = (target: Droppable | null | undefined): string | undefined => {
  const data = cardData(target);
  if (!data) return undefined;
  return data.kind === "card" ? data.cell : String(target!.id);
};

/**
 * A card is a drop target only while the pointer is inside its own cell, and then the nearest
 * card there wins (closestCorners). The cells themselves are targets at a lower priority, so an
 * empty cell takes the drop. Without the cell check, the nearest card could be in the next column
 * over: a drop into an empty column beside a long one reordered that other column instead.
 */
export const cardCollision: CollisionDetector = (input) => {
  const { droppable, dragOperation } = input;
  const cell = (droppable.data as CardData | undefined)?.cell;
  const shape = cell ? droppable.manager?.registry.droppables.get(cell)?.shape : undefined;
  if (!shape || !shape.containsPoint(dragOperation.position.current)) return null;
  return closestCorners(input);
};

export const CELL_PRIORITY = CollisionPriority.Low;

/**
 * Every card's plugins: keyboard moves between cards and cells, and nothing else. The
 * library's optimistic sorting moves DOM nodes and renumbers the mounted cards, which a
 * virtualized cell can't have: the board orders the cell itself while dragging (board-view.tsx).
 */
export const SORTABLE_PLUGINS = [SortableKeyboardPlugin];

/** Plain words for a screen reader, with the card's key and the column's name. */
const announcements = {
  dragstart: ({ operation }: { operation: { source: Draggable | null } }) => {
    const data = cardData(operation.source);
    return data ? `Picked up ${data.name}.` : undefined;
  },
  dragover: ({ operation }: { operation: { source: Draggable | null; target: Droppable | null } }) => {
    const source = cardData(operation.source);
    const target = cardData(operation.target);
    if (!source || !target) return undefined;
    return target.kind === "cell" ? `${source.name} is over ${target.name}.` : target.name === source.name ? undefined : `${source.name} is over ${target.name}.`;
  },
  dragend: ({ operation, canceled }: { operation: { source: Draggable | null; target: Droppable | null }; canceled: boolean }) => {
    const source = cardData(operation.source);
    if (!source) return undefined;
    if (canceled) return `Put ${source.name} back.`;
    const target = cardData(operation.target);
    return target ? `Dropped ${source.name} on ${target.name}.` : `Dropped ${source.name}.`;
  },
};

/** The board's plugins: the defaults, with the board's own words for screen readers. */
export const boardPlugins = <T,>(defaults: T[]): T[] => [
  ...defaults.filter((plugin) => plugin !== (Accessibility as unknown)),
  Accessibility.configure({
    announcements,
    screenReaderInstructions: { draggable: "Press Space on a card's handle to pick it up, the arrow keys to move it, Space to drop it and Escape to put it back." },
  }) as unknown as T,
];

/**
 * The mouse starts a drag after 6 pixels, anywhere on the card, links included: a press that
 * doesn't move is still a click. A finger has to rest 200 ms first, so it can still scroll.
 * The keyboard only starts from the card's handle, so Enter on the title still opens the item.
 */
export const boardSensors = [
  PointerSensor.configure({
    activationConstraints: (event) =>
      event.pointerType === "touch" ? [new PointerActivationConstraints.Delay({ value: 200, tolerance: 6 })] : [new PointerActivationConstraints.Distance({ value: 6 })],
    preventActivation: () => false,
    // The whole card, not only its handle, which is the keyboard's (and what a screen reader hears as draggable).
    activatorElements: (source) => [source.element],
  }),
  KeyboardSensor.configure({
    preventActivation: (event) => !(event.target instanceof Element && event.target.closest("[data-drag-handle]")),
  }),
];
