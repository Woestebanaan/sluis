/**
 * What the graph adds to the details sidebar (lib/details.tsx). The path up comes from the
 * graph's loaded tree and the parent from it too, so a move shows there as soon as it shows on
 * the canvas; the children come from the item's details, all of them, since the graph only
 * loads the pages it shows. "Change" offers the parents a drag would accept, from the whole
 * project, not only the cards loaded; it and Remove draft the change, as a drag does, with the
 * picked parent passed along so the move is checked as the list was. A linked item opens on the graph.
 */
import {
  ancestorsOf,
  canHaveParent,
  checkMove,
  describeAllowedParents,
  displayId,
  isGroupId,
  type HierarchyOptions,
  type ItemDetail,
  type WorkItem,
  type WorkTree,
} from "@planner/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { draftOf, shownId } from "@/components/draft-mark";
import { hierarchyOfDetail } from "@/components/item-hierarchy";
import type { HierarchyView } from "@/lib/details";
import { Button } from "@/components/ui/button";
import { useDetailsSource, type DetailsSource } from "@/lib/details";
import { ParentList } from "@/components/parent-list";

interface GraphDetails {
  tree: WorkTree;
  hierarchy: HierarchyOptions;
  canEdit: (item: WorkItem) => boolean;
  /** Null removes the parent. The parent comes along, as it may not be loaded on the canvas. */
  onReparent: (id: string, parent: WorkItem | null) => void;
  /** Items whose parent change is being saved. */
  savingIds: ReadonlySet<string>;
  /** A linked item was clicked in the details: select it on the graph. */
  onOpen: (id: string) => void;
}

export function useGraphDetails({ tree, hierarchy, canEdit, onReparent, savingIds, onOpen }: GraphDetails): void {
  const source = useMemo<DetailsSource>(
    () => ({
      items: tree.items,
      open: onOpen,
      hierarchyOf: (detail) => hierarchyOnGraph(detail, { tree, hierarchy, canEdit, onReparent, saving: savingIds.has(detail.item.id) }),
    }),
    [tree, hierarchy, canEdit, onReparent, savingIds, onOpen],
  );
  useDetailsSource(source);
}

function hierarchyOnGraph(
  detail: ItemDetail,
  { tree, hierarchy, canEdit, onReparent, saving }: Pick<GraphDetails, "tree" | "hierarchy" | "canEdit" | "onReparent"> & { saving: boolean },
): HierarchyView {
  const treeItem = tree.items.get(detail.item.id);
  // Selected from a link but not in this view: what the item itself says.
  if (!treeItem) return hierarchyOfDetail(detail);
  const parentId = treeItem.parentId;
  const parent = parentId ? (tree.items.get(parentId) ?? detail.linked.find((other) => other.id === parentId)) : undefined;
  const { children, leaving, childDrafts, rollup } = hierarchyOfDetail(detail);
  return {
    path: ancestorsOf(tree, treeItem.id)
      .reverse()
      .map((id) => (isGroupId(id) ? { id, label: tree.groups.get(id)!.title, linked: false } : { id, label: shownId(tree.items.get(id)!), linked: true })),
    ...(parentId ? { parentId } : {}),
    ...(parent ? { parent } : {}),
    children,
    ...(leaving ? { leaving } : {}),
    ...(childDrafts ? { childDrafts } : {}),
    rollup,
    // A draft item's parent is part of its own draft: the details change it there (Hierarchy's own Change), not the graph's moves.
    ...(draftOf(treeItem)?.isNew ? {} : { parentControls: <ParentControls tree={tree} hierarchy={hierarchy} item={treeItem} canEdit={canEdit} onReparent={onReparent} saving={saving} /> }),
  };
}

/**
 * Why the graph won't draft another parent: drafts wait to change the item, which the graph
 * shows as it would be, so they go first.
 */
function cantEditReason(item: WorkItem): string {
  const waiting = draftOf(item)?.draftIds.length ?? 0;
  const drafts = waiting === 1 ? "A draft waits" : `${waiting} drafts wait`;
  return `${drafts} to change ${shownId(item)}. Apply or discard ${waiting === 1 ? "it" : "them"} in its details first, then change its parent here.`;
}

/**
 * "Move under…" for an item on the graph: the parents a drop on the canvas would accept, and
 * "Remove parent" when it may be without one.
 */
function ParentPicker({ tree, hierarchy, item, onSelect }: Pick<GraphDetails, "tree" | "hierarchy"> & { item: WorkItem; onSelect: (parent: WorkItem | null) => void }) {
  const parent = item.parentId ? tree.items.get(item.parentId) : undefined;
  // The same check as a drop on the canvas, with the candidates known to it.
  const accept = useCallback(
    (candidates: readonly WorkItem[]) => {
      const known: WorkTree = { ...tree, items: new Map([...tree.items, ...candidates.map((candidate): [string, WorkItem] => [candidate.id, candidate])]) };
      return candidates.filter((candidate) => checkMove(known, item.id, candidate.id, hierarchy).ok);
    },
    [tree, item.id, hierarchy],
  );
  return (
    <ParentList
      subject={item}
      hierarchy={hierarchy}
      heading={`Move ${displayId(item)} under…`}
      current={parent ? `Now under ${displayId(parent)} ${parent.title}` : item.parentId ? "Its parent isn't in this view" : "No parent yet"}
      accept={accept}
      none={checkMove(tree, item.id, null, hierarchy).ok ? "Remove parent" : undefined}
      onSelect={onSelect}
    />
  );
}

/** "Change" and "Remove" under the parent; Change opens the "Move under…" list. */
function ParentControls({
  tree,
  hierarchy,
  item,
  canEdit,
  onReparent,
  saving,
}: Pick<GraphDetails, "tree" | "hierarchy" | "canEdit" | "onReparent"> & { item: WorkItem; saving: boolean }) {
  const [picking, setPicking] = useState(false);
  useEffect(() => setPicking(false), [item.id, item.parentId]);

  if (!canHaveParent(item, hierarchy)) return <p className="text-xs text-muted-foreground">{describeAllowedParents(item, hierarchy)}.</p>;
  if (!canEdit(item)) return <p className="text-xs text-muted-foreground">{cantEditReason(item)}</p>;
  if (picking) {
    return (
      <div className="flex flex-col overflow-hidden rounded-md border bg-popover">
        <ParentPicker tree={tree} hierarchy={hierarchy} item={item} onSelect={(parent) => onReparent(item.id, parent)} />
        <Button type="button" size="sm" variant="ghost" className="m-1 h-7 self-start" onClick={() => setPicking(false)}>
          Cancel
        </Button>
      </div>
    );
  }
  return (
    <div className="flex gap-2">
      <Button type="button" size="sm" variant="outline" className="h-7" disabled={saving} onClick={() => setPicking(true)}>
        {item.parentId ? "Change" : "Add parent"}
      </Button>
      {item.parentId && (
        <Button type="button" size="sm" variant="ghost" className="h-7 text-muted-foreground" disabled={saving} onClick={() => onReparent(item.id, null)}>
          Remove
        </Button>
      )}
    </div>
  );
}
