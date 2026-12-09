# Dragging on the board: @dnd-kit/react

Checked 2026-11-11 for milestone 11, against `@dnd-kit/react` 0.5.3 (MIT, published 2026-10-31),
its type definitions and its source on `main`. The board moved from `@dnd-kit/core` 6.3.1 and
`@dnd-kit/sortable` 10, whose last release was in December 2024.

## Why it moved

- **No re-render on every pointer move.** In 6.x, drag state lived in React context: every
  card's `useSortable` re-rendered whenever the card under the pointer changed, and at a drag's
  start each card rendered four times (8,059 renders for 2,014 cards in our measurement). In 0.5,
  drag state lives in signals (`@dnd-kit/state` on `@preact/signals-core`); `useSortable` returns a
  proxy that re-renders only when a property the component read changes, such as `isDragSource`.
  <https://github.com/clauderic/dnd-kit/blob/main/packages/react/src/hooks/useDeepSignal.ts>
- **Only mounted cards are measured.** At a drag's start, every registered drop target that
  accepts the source gets a position observer. With the board virtualized, that's the few dozen
  cards on screen, not thousands.
  <https://github.com/clauderic/dnd-kit/blob/main/packages/dom/src/core/entities/droppable/droppable.ts>

## How the board uses it (`apps/web/src/components/board/`)

- **Optimistic sorting is off.** The default `OptimisticSortingPlugin` moves DOM nodes during a drag
  and renumbers the indexes of the *mounted* sortables of a group, which breaks a virtualized list.
  Every card's `plugins` is `[SortableKeyboardPlugin]` (a plugin listed on any sortable registers
  on the shared manager, so it has to be left out everywhere). Instead the board reorders the
  cell in `onDragOver`, the pattern the maintainer recommends for virtualized lists.
  <https://dndkit.com/concepts/sortable>, <https://github.com/clauderic/dnd-kit/issues/1928>,
  <https://github.com/clauderic/dnd-kit/issues/1951>
- **Drop targeting** stays as it was in 6.x: there's no global collision detector any more, so
  each card has `collisionDetector: cardCollision`, which answers only while the pointer is inside
  the card's own cell, then defers to `closestCorners`. Cells are drop targets at
  `CollisionPriority.Low`, so an empty cell takes the drop. A droppable's `collisionPriority`
  overrides what the detector returns.
  <https://dndkit.com/react/guides/collision-detection>
- **The handle** is the keyboard's, and what a screen reader hears as draggable: the
  accessibility plugin sets `role`, `tabindex` and `aria-*` on `handle ?? element`, and the
  sensors listen there too. `PointerSensor`'s `activatorElements: (source) => [source.element]`
  makes the whole card draggable with the mouse and touch again, and `preventActivation: () =>
  false` lets a drag start on the card's links (a press that doesn't move is still a click).
  Without a handle, the whole card became a second "button" named like the handle.
- **Sensors:** distance 6 for a mouse, a 200 ms delay with 6 px tolerance for touch
  (`PointerActivationConstraints`). The keyboard sensor uses the plugin's defaults; arrow keys go
  to the nearest drop target in that direction, cells included, so an empty column is reachable.
- **Announcements** are the board's own plain words (`Accessibility.configure`): "Picked up
  SHOP-18.", "SHOP-18 is over Done, All cards.", "Dropped SHOP-18 on Done, All cards." The default
  `dragover` announcement says nothing when source and target are the same item, which is the
  state after a reorder.
  <https://dndkit.com/extend/plugins/accessibility>
- **The overlay** is `DragOverlay` with `dropAnimation={null}`, under the default `Feedback` mode,
  which positions it. The dragged card stays mounted while it's dragged, even scrolled away
  (TanStack Virtual's `rangeExtractor`).
- **A keyboard drag** can report a moment with no target while the board scrolls to the next
  one; the board keeps the cell it was over, and a drop uses the target the library reports.

## Things to watch

- 0.x: breaking changes between minor versions (0.4 moved `feedback` into
  `Feedback.configure` and split `DragDropEvents`). Changelog:
  <https://github.com/clauderic/dnd-kit/blob/main/packages/react/CHANGELOG.md>
- React 19 StrictMode, dev only: the provider can keep a destroyed manager
  (<https://github.com/clauderic/dnd-kit/issues/2116>). Checked under `vite dev` with StrictMode:
  a drag works and the console stays clean.
- Open issues about cross-list sorting with variable heights (#2168) and `removeChild` errors with
  cross-column optimistic moves (#1747, #1940) don't apply: the board never moves a card between
  cells during a drag.
