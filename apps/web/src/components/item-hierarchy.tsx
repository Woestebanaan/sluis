/**
 * Where an item sits, in its details (components/item-details.tsx): its parent and children as
 * the drafts that wait would leave them, the "Parent and children" category that shows and
 * changes them, draft first and in place (PLAN.md, M14), and the path of its ancestors. Add a
 * child opens the New item dialog under it, as a graph card's + does; Add an existing child
 * searches for one to move under it. The parent has its agent as a field in Fields has (PLAN.md
 * M30, field-suggestion.tsx): its button, what a press gives, and the + or the balloon.
 */
import { compareItems, displayIdOf, isWaitingDraft, PARENT_RULES, SOURCE_LABELS, type DraftRow, type ItemDetail, type Kind, type WorkItem } from "@planner/core";
import { cn } from "cn";
import { Plus, Search, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { DRAFT_OUTLINE, shownId } from "@/components/draft-mark";
import { MemoryButton, ON_FIELD } from "@/components/field-agent";
import { FieldPressAnswer, FieldPressButton, useFieldPress } from "@/components/field-suggestion";
import { draftedBy, UndoDraftButton } from "@/components/item-fields";
import { ItemLink } from "@/components/item-link";
import { Section } from "@/components/item-section";
import { NewItemDialog } from "@/components/new-item-dialog";
import { ItemSearch } from "@/components/parent-search";
import { StateBadge } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { FocusLink, type HierarchyView } from "@/lib/details";
import type { ItemDrafts } from "@/lib/item-drafts";
import { childChoice } from "@/lib/new-item";
import { useMeta } from "@/lib/queries";

/** The parent each child's newest waiting draft gives it, for drafts that move a child here or out. */
function childMoves({ item, drafts }: ItemDetail): Map<string, { parentId: string | null; draft: DraftRow }> {
  const moves = new Map<string, { parentId: string | null; draft: DraftRow }>();
  const oldestFirst = drafts.filter(isWaitingDraft).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : 1));
  for (const draft of oldestFirst) {
    if (draft.op?.kind !== "update" || draft.op.itemId === item.id || draft.op.fields.parentId === undefined) continue;
    moves.set(draft.op.itemId, { parentId: draft.op.fields.parentId, draft });
  }
  return moves;
}

/**
 * The item's parent and children, from what the api sent along with it, as the drafts that wait
 * would leave them: a drafted parent is the parent, and a child a draft moves here is a child.
 * `drafts: false` is what the tool has.
 */
export function hierarchyOfDetail(detail: ItemDetail, { drafts = true } = {}): HierarchyView {
  const { item: stored, linked } = detail;
  const item = (drafts ? detail.drafted : undefined) ?? stored;
  const parent = item.parentId ? linked.find((other) => other.id === item.parentId) : undefined;
  const moves = drafts ? childMoves(detail) : new Map<string, never>();
  // A draft's parent counts even when it's none (null).
  const parentOf = (other: WorkItem) => (moves.has(other.id) ? moves.get(other.id)!.parentId : other.parentId);
  const here = (other: WorkItem) => other.status !== "removed" && parentOf(other) === stored.id;
  const children = linked.filter(here).sort(compareItems);
  const leaving = linked.filter((other) => other.parentId === stored.id && other.status !== "removed" && !here(other)).sort(compareItems);
  const childDrafts = new Map([...children.filter((child) => child.parentId !== stored.id), ...leaving].map((child) => [child.id, moves.get(child.id)!.draft]));
  const done = children.filter((child) => child.status === "done").length;
  return {
    path: parent ? [{ id: parent.id, label: shownId(parent), linked: true }] : [],
    ...(item.parentId ? { parentId: item.parentId } : {}),
    ...(parent ? { parent } : {}),
    children,
    leaving,
    childDrafts,
    rollup: children.length > 0 ? { done, total: children.length } : null,
  };
}

/** Changing where the item sits, in place and draft first. */
export interface HierarchyEdit {
  drafts: ItemDrafts;
  /** The kinds its parent can be, and its children; empty when it can have none. */
  parentKinds: readonly Kind[];
  childKinds: readonly Kind[];
}

/**
 * `edit`: the parent's Change and Remove (unless the graph brings its own), a child's Take out,
 * Add a child (a new item, in the New item dialog) and Add an existing child, each a draft. `parentDraft`: when a draft changes the parent, Keep and what
 * the tool has, on hover. A child a draft moves here or takes out is outlined, with Keep.
 */
export function Hierarchy({ item, hierarchy, edit, parentDraft }: { item: WorkItem; hierarchy: HierarchyView; edit?: HierarchyEdit; parentDraft?: { keep: ReactNode; title?: string } }) {
  const { parent, parentId, children, rollup } = hierarchy;
  const leaving = hierarchy.leaving ?? [];
  const rows = [...children, ...leaving].sort(compareItems);
  const tool = SOURCE_LABELS[item.source.system];
  const busy = edit?.drafts.busy ?? false;
  // A parent or a child is looked for where the tool takes one from: the item's own project, or any of the tool's.
  const search = { system: item.source.system, ...(PARENT_RULES[item.source.system].sameProject ? { project: item.source.project } : {}) };
  const { data: meta } = useMeta();
  const [creating, setCreating] = useState(false);
  // As a graph card's +: only where a type of its project can go under it.
  const canCreate = !!edit && edit.childKinds.length > 0 && childChoice(meta, item) !== undefined;
  const press = useFieldPress("parentId", edit?.drafts);

  const childAction = (child: WorkItem, draft: DraftRow | undefined) => {
    if (!edit) return undefined;
    return draft ? (
      <UndoDraftButton
        className="my-0 size-7"
        label={`Keep what ${tool} has for the parent of ${shownId(child)}`}
        title={`Keep what ${tool} has: take the parent of ${shownId(child)} out of the draft`}
        disabled={busy}
        onClick={() => void edit.drafts.keepOn(child, "parentId")}
      />
    ) : (
      <Button
        size="icon"
        variant="ghost"
        className="size-7 shrink-0"
        disabled={busy}
        aria-label={`Take ${shownId(child)} out from under ${shownId(item)}`}
        title="Draft taking it out: it has no parent once you apply the draft"
        onClick={() => void edit.drafts.setOn(child, { parentId: null })}
      >
        <X className="size-3.5" />
      </Button>
    );
  };

  return (
    <Section title="Parent and children">
      <div className="flex flex-col gap-3">
        <div className="group/field flex flex-col gap-1.5">
          <h4 className="flex items-center gap-1 px-2 text-xs font-medium text-muted-foreground">
            Parent
            {parentDraft?.keep}
            {/* Parent's agent, as a field in Fields has its own: its button once it has a memory, and the + or the balloon (PLAN.md M30). */}
            {edit && (
              <span className="-my-0.5 flex items-center">
                {press && <FieldPressButton press={press} className={ON_FIELD} />}
                <MemoryButton field="parentId" className={cn("text-foreground", ON_FIELD)} />
              </span>
            )}
          </h4>
          <div className={cn("rounded-sm", parentDraft && DRAFT_OUTLINE)} data-field="parentId" data-drafted={parentDraft ? "" : undefined} title={parentDraft?.title}>
            {parent ? (
              <ItemLink item={parent} detail={null} badge={<StateBadge item={parent} className="shrink-0" />} />
            ) : parentId ? (
              <p className="px-2 text-sm text-muted-foreground">{displayIdOf(parentId)}, which isn't in this view</p>
            ) : (
              <p className="px-2 text-sm text-muted-foreground">No parent</p>
            )}
          </div>
          {hierarchy.parentControls ? (
            <div className="px-2">{hierarchy.parentControls}</div>
          ) : (
            edit &&
            edit.parentKinds.length > 0 && (
              <div className="flex gap-2 px-2">
                <ItemSearch
                  {...search}
                  label="Search for a parent"
                  kinds={edit.parentKinds}
                  chosenId={parentId}
                  exclude={new Set([item.id, ...children.map((child) => child.id)])}
                  empty="No item here can be its parent."
                  onPick={(picked) => void edit.drafts.set({ parentId: picked.id })}
                  trigger={
                    <Button type="button" size="sm" variant="outline" className="h-7" disabled={busy} title="Draft another parent: it moves once you apply the draft">
                      {parentId ? "Change" : "Add parent"}
                    </Button>
                  }
                />
                {parentId && (
                  <Button type="button" size="sm" variant="ghost" className="h-7 text-muted-foreground" disabled={busy} title="Draft removing its parent" onClick={() => void edit.drafts.set({ parentId: null })}>
                    Remove
                  </Button>
                )}
              </div>
            )
          )}
          {press && <FieldPressAnswer press={press} className="mx-2" />}
        </div>
        <div className="flex flex-col gap-1.5">
          <h4 className="flex items-baseline gap-1.5 px-2 text-xs font-medium text-muted-foreground">
            Children
            {children.length > 0 && <span className="font-normal tabular-nums">{children.length}</span>}
          </h4>
          {rollup && (
            <span className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
              <Progress value={(rollup.done / rollup.total) * 100} className="h-1.5 w-24" />
              <span className="tabular-nums">
                {rollup.done} of {rollup.total} done
              </span>
            </span>
          )}
          {rows.length === 0 ? (
            <p className="px-2 text-sm text-muted-foreground">No children.</p>
          ) : (
            rows.map((child) => {
              const draft = hierarchy.childDrafts?.get(child.id);
              const out = leaving.includes(child);
              return (
                <div
                  key={child.id}
                  className={cn("rounded-md", draft && DRAFT_OUTLINE)}
                  data-child={child.id}
                  data-drafted={draft ? (out ? "removed" : "added") : undefined}
                  title={draft ? `${draft.summary} ${draftedBy(draft)}` : undefined}
                >
                  <ItemLink item={child} detail={null} struck={out} badge={<StateBadge item={child} className="shrink-0" />} action={childAction(child, draft)} />
                </div>
              );
            })
          )}
          {edit && edit.childKinds.length > 0 && (
            <div className="flex flex-wrap gap-2 px-2 pt-1">
              {canCreate && (
                <Button type="button" size="sm" variant="outline" disabled={busy} title="Draft a new item under this one: it's created once you apply the draft" onClick={() => setCreating(true)}>
                  <Plus />
                  Add a child
                </Button>
              )}
              <ItemSearch
                {...search}
                label="Search for a child"
                kinds={edit.childKinds}
                exclude={new Set([item.id, ...children.map((child) => child.id), ...(parentId ? [parentId] : [])])}
                empty="No item here can go under it."
                onPick={(picked) => void edit.drafts.setOn(picked, { parentId: item.id })}
                trigger={
                  <Button type="button" size="sm" variant="outline" disabled={busy} title="Draft moving an item that exists under this one: it moves once you apply the draft">
                    <Search />
                    Add an existing child
                  </Button>
                }
              />
            </div>
          )}
          {canCreate && <NewItemDialog open={creating} onOpenChange={setCreating} parent={item} />}
        </div>
      </div>
    </Section>
  );
}

/** "#100 / #140 /": the item's ancestors, top first. */
export function Path({ path }: { path: HierarchyView["path"] }) {
  return (
    <nav aria-label="Parents" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      {path.map((step) => (
        <span key={step.id} className="flex items-center gap-1">
          {step.linked ? (
            <FocusLink id={step.id} className="hover:text-foreground hover:underline">
              {step.label}
            </FocusLink>
          ) : (
            <span>{step.label}</span>
          )}
          <span aria-hidden>/</span>
        </span>
      ))}
    </nav>
  );
}
