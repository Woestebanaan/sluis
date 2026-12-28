/**
 * Everything about one work item, in the details sidebar beside every page: where it sits
 * (its parents and children, item-hierarchy.tsx), its fields, description, discussion, files,
 * links with its possible duplicates under them, and activity, a category at a time, and the
 * ways to change it.
 *
 * Editing is draft first and in place (PLAN.md, M14). The title and each field, the
 * description, the parent and children, and the links change where they show, a click away
 * (item-fields.tsx, item-links.tsx), and go into drafts that wait (lib/item-drafts.ts). Apply in
 * the header, where "Close as …" used to be, sends them to the tool (apply-drafts.tsx); closing it
 * is its Status or State, and Delete goes to the tool after a confirmation. The details show what the item
 * will be, with each drafted value outlined; the toggle beside the state shows what the tool has
 * instead. A draft item, which a create draft makes, edits in place the same way, into its own
 * create draft, with its tool, project and type a choice too; Apply creates it in the tool and
 * Discard drops it. Nothing goes under it or links to it until it's in the tool.
 */
import {
  allowedChildKinds,
  allowedParentKinds,
  displayId,
  hydrateCandidates,
  openBlockers,
  PRIORITY_LABELS,
  SOURCE_LABELS,
  STATUS_LABELS,
  type FieldName,
  type ItemDetail,
  type WorkItem,
} from "@planner/core";
import { cn } from "cn";
import { AlignLeft, ExternalLink, History, Info, ListTree, MessagesSquare, Paperclip, X, type LucideIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { ItemActions } from "@/components/item-actions";
import { Attachments, attachmentCount } from "@/components/item-attachments";
import { Discussion } from "@/components/item-discussion";
import { ActivityFeed } from "@/components/activity-feed";
import { ApplyDrafts, DraftsProblem, waitingDrafts } from "@/components/apply-drafts";
import { DraftItemActions } from "@/components/draft-buttons";
import { DraftBadge, draftOf, shownId } from "@/components/draft-mark";
import { CollapseButton } from "@/components/resizable-sidebar";
import { DecisionButtons, VerdictBadge } from "@/components/duplicate-pair";
import { ScanForDuplicates, useDuplicateScan } from "@/components/duplicate-scan";
import { DescriptionField, draftedTitle, FieldsInPlace, KeepButton, PlanningDates, TitleField } from "@/components/item-fields";
import { Hierarchy, hierarchyOfDetail, Path } from "@/components/item-hierarchy";
import { ItemLink } from "@/components/item-link";
import { Section } from "@/components/item-section";
import { Links, LinksIcon, linksOf } from "@/components/item-links";
import { Markdown } from "@/components/markdown";
import { ItemTypeIcon, StateBadge } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { itemActivity } from "@/lib/activity";
import { TagChips } from "@/components/tag-chips";
import type { HierarchyView } from "@/lib/details";
import { useAiOn, useMeta } from "@/lib/queries";
import { hierarchyOptions } from "@/lib/editing";
import { useItemDrafts, type ItemDrafts } from "@/lib/item-drafts";
import { dateTime, safeUrl, shortDate } from "@/lib/format";
import { labelsLabel, noSprintLabel, sprintLabel, stateLabel } from "@/lib/tools";
import { useConnectionTitle, useTellsToolsApart } from "@/lib/tools-in-use";

function Field({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

/** `drafted` for a draft item: it has no state until the tool gives it one, and was drafted rather than created. */
function Fields({ item, drafted = false, className }: { item: WorkItem; drafted?: boolean; className?: string }) {
  const { system } = item.source;
  const tool = SOURCE_LABELS[item.source.system];
  // Whose the item is goes unsaid while one tool is in use (PLAN.md M40, part 2).
  const tellsApart = useTellsToolsApart();
  // And which connection of its tool, while the tool has more than one: two sites each have a SHOP-14.
  const connection = useConnectionTitle(item);
  return (
    <dl className={cn("grid grid-cols-2 gap-3", className)}>
      {tellsApart && <Field label="Tool">{tool}</Field>}
      {connection && <Field label="Connection">{connection}</Field>}
      <Field label="Project">{item.source.project}</Field>
      <Field label="Type">
        <span className="flex items-center gap-1.5">
          <ItemTypeIcon item={item} />
          {item.source.type}
        </span>
      </Field>
      <Field label={stateLabel(system)}>
        {item.source.state ? <StateBadge item={item} className="w-fit" /> : <span className="text-muted-foreground">Set by {tool} when it's created</span>}
      </Field>
      <Field label="Assignee">{item.assignee?.name ?? "Unassigned"}</Field>
      <Field label="Priority">{item.priority ? PRIORITY_LABELS[item.priority] : "None"}</Field>
      <Field label={sprintLabel(system)}>{item.sprint?.name ?? noSprintLabel(system)}</Field>
      <Field label="Points">{item.estimate?.points ?? "None"}</Field>
      {item.estimate?.remainingHours !== undefined && <Field label="Hours left">{item.estimate.remainingHours}</Field>}
      <PlanningDates item={item} />
      {/* Laid out as the details' fields in place (item-fields.tsx), so the toggle between them doesn't move anything. */}
      <Field label={labelsLabel(system)} className="col-span-2">
        {item.labels.length > 0 ? <TagChips labels={item.labels} source={item.source.system} project={item.source.project} wrap /> : "None"}
      </Field>
      {drafted ? (
        <Field label="Drafted">{dateTime(item.createdAt)}</Field>
      ) : (
        <>
          <Field label="Created">{shortDate(item.createdAt)}</Field>
          <Field label="Updated">{dateTime(item.updatedAt)}</Field>
        </>
      )}
    </dl>
  );
}

/** The sidebar's categories, each behind an icon in its menu. Links holds the possible duplicates too. */
export type DetailsTab = "fields" | "description" | "discussion" | "attachments" | "hierarchy" | "links" | "activity";

const TABS: { key: DetailsTab; label: string; icon: LucideIcon }[] = [
  { key: "fields", label: "Fields", icon: Info },
  { key: "description", label: "Description", icon: AlignLeft },
  { key: "discussion", label: "Discussion", icon: MessagesSquare },
  { key: "attachments", label: "Attachments", icon: Paperclip },
  { key: "hierarchy", label: "Parent and children", icon: ListTree },
  { key: "links", label: "Links", icon: LinksIcon },
  { key: "activity", label: "Activity", icon: History },
];

/** The open category, and clearing the selection. */
export interface PanelControls {
  tab: DetailsTab;
  onTabChange: (tab: DetailsTab) => void;
  onClose: () => void;
}

/** A count on a category's icon. Amber asks for attention: duplicates to judge, drafts waiting. */
function TabBadge({ count, tone = "muted" }: { count: number; tone?: "muted" | "attention" }) {
  if (count === 0) return null;
  return (
    <span
      aria-hidden
      className={cn(
        "absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none font-semibold tabular-nums",
        tone === "attention" ? "bg-amber-500 text-white" : "bg-muted-foreground/15 text-foreground",
      )}
    >
      {count}
    </span>
  );
}

export function ItemDetails({ detail, hierarchy, panel }: { detail: ItemDetail; hierarchy: HierarchyView; panel: PanelControls }) {
  const ai = useAiOn();
  const { item, relations, linked } = detail;
  // With duplicate detection off (Settings, under AI) there's nothing to show or scan for, so Links has no Possible duplicates.
  const { data: meta } = useMeta();
  const detecting = meta?.duplicates === true;
  const { tab } = panel;
  const drafts = useItemDrafts(detail);
  const removed = item.status === "removed";
  const tool = SOURCE_LABELS[item.source.system];
  // A draft item: until its draft is applied, applying or discarding it is the only change.
  const mark = draftOf(item);
  const drafted = mark?.isNew === true;
  const created = drafted ? detail.drafts.find((draft) => draft.id === mark.draftIds[0]) : undefined;
  const changeable = !removed && !drafted;
  // The last scan of its duplicates, so the closest can show while the judge looks at them.
  const { scan, running: scanning } = useDuplicateScan(item.id, { enabled: detecting && changeable });
  // A draft item changes in its own draft until that's applied or discarded.
  const draftChangeable = drafted && drafts.newItem;
  const toApply = changeable ? waitingDrafts(detail.drafts) : [];
  // Drafted: the item as its drafts would leave it. The toggle in the header shows what the
  // tool has instead, read only; any change goes back to the drafted values.
  const [values, setValues] = useState<"drafted" | "tool">("drafted");
  const hasDrafted =
    changeable && (drafts.byField.size > 0 || (hierarchy.childDrafts?.size ?? 0) > 0 || drafts.waiting.some((row) => ["add-link", "local-link", "remove-link"].includes(row.op.kind)));
  const toolShown = hasDrafted && values === "tool";
  const editable = (changeable && !toolShown) || draftChangeable;
  // A change shows the drafted values again, as it makes one.
  const drafting =
    <A extends unknown[]>(run: (...args: A) => Promise<boolean>) =>
    (...args: A) => {
      setValues("drafted");
      return run(...args);
    };
  const draftsShown: ItemDrafts = { ...drafts, set: drafting(drafts.set), setOn: drafting(drafts.setOn), add: drafting(drafts.add) };
  /** Drafted and shown as drafted: outlined, with Keep. */
  const draftedShown = (field: FieldName) => editable && drafts.byField.has(field);
  const shown = editable ? drafts.drafted : item;
  const showEach = () => panel.onTabChange("activity");
  const items = useMemo(() => [item, ...linked], [item, linked]);
  const candidates = useMemo(() => hydrateCandidates(detail.candidates, items), [detail.candidates, items]);
  const links = linksOf(detail, editable && !drafted ? drafts.waiting : null);
  const blockers = useMemo(() => openBlockers(items, relations, item.id), [items, relations, item.id]);
  // While a scan runs, every pair the judge hasn't seen waits for it in one list, so a strong match doesn't move mid-scan.
  const verdicts = new Map(detail.candidates.map((ref) => [ref.id, ref.verdict]));
  const waitsForJudge = (c: (typeof candidates)[number]) => c.status !== "confirmed" && verdicts.get(c.id) === undefined;
  const suggested = candidates.filter((c) => c.status === "suggested" && !(scanning && waitsForJudge(c)));
  const unjudged = candidates.filter((c) => (scanning ? waitsForJudge(c) : c.status === "unjudged"));
  const compared = candidates.filter((c) => c.status === "compared");
  const toolUrl = safeUrl(item.source.url);
  const { waiting, timeline } = useMemo(() => itemActivity(detail), [detail]);
  // From the drafted type's kind: a story drafted to be a feature goes under an epic.
  const shownKind = shown.kind;
  const hierarchyKinds = useMemo(() => {
    const options = hierarchyOptions(meta);
    const levelOf = { kind: shownKind, source: item.source };
    return { parentKinds: allowedParentKinds(levelOf, options), childKinds: allowedChildKinds(levelOf, options) };
  }, [meta, item.source, shownKind]);

  const blocked = blockers.length > 0 && (
    <div role="status" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
      <p className="font-medium text-destructive">Blocked by {blockers.length === 1 ? "1 open item" : `${blockers.length} open items`}</p>
      <p className="text-muted-foreground">{blockers.map((b) => `${displayId(b)} (${STATUS_LABELS[b.status].toLowerCase()})`).join(", ")}</p>
    </div>
  );

  const description = (
    <Section title="Description" keep={draftedShown("description") && <KeepButton fields={drafts} field="description" label="Description" />}>
      {editable ? (
        <DescriptionField fields={draftsShown} />
      ) : item.description?.trim() ? (
        <Markdown>{item.description}</Markdown>
      ) : (
        <p className="text-sm text-muted-foreground">No description.</p>
      )}
    </Section>
  );

  const refs = new Map(detail.candidates.map((ref) => [ref.id, ref]));
  const pairEntry = (candidate: (typeof candidates)[number]) => {
    const other = candidate.a.id === item.id ? candidate.b : candidate.a;
    const ref = refs.get(candidate.id);
    return (
      <li key={candidate.id} className="flex flex-col gap-1.5 rounded-md border p-2" data-pair={candidate.id}>
        <ItemLink item={other} detail={null} />
        <div className="flex flex-col gap-1 px-2">
          <VerdictBadge verdict={ref?.verdict} confidence={ref?.confidence} score={candidate.score} scope={ref?.scope} />
          <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            {candidate.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          {changeable && <DecisionButtons pairId={candidate.id} label={`${displayId(item)} and ${displayId(other)}`} />}
        </div>
      </li>
    );
  };
  const nothingSuggested = scanning
    ? unjudged.length === 0 && "Looking for similar items…"
    : unjudged.length === 0 && (candidates.length > 0 || scan?.state === "done" ? "Nothing in your tools looks like the same work." : "Not scanned yet. Scan for duplicates compares it with every open item.");
  // Under the links, as they're links I may still make. A draft item isn't looked for until it's in the tool, nor a gone one.
  const duplicates = detecting && (
    <Section title="Possible duplicates" count={suggested.length}>
      {drafted ? (
        <p className="text-sm text-muted-foreground">Possible duplicates are looked for once it's in {tool}.</p>
      ) : removed && suggested.length === 0 ? (
        <p className="text-sm text-muted-foreground">Possible duplicates aren't looked for once an item is gone.</p>
      ) : suggested.length > 0 ? (
        <ul className="flex flex-col gap-2">{suggested.map(pairEntry)}</ul>
      ) : (
        nothingSuggested && <p className="text-sm text-muted-foreground">{nothingSuggested}</p>
      )}
      {/* What a scan found that the judge hasn't seen: the closest show at once, and the verdicts fill in. */}
      {unjudged.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">
            {/* While AI is off nobody judges, and nothing says a judge (CLAUDE.md, hard rule 10). */}
            {!ai ? "The closest, by how alike their words are." : scanning ? "The closest, while the AI judge looks at them…" : "Not judged: the AI judge didn't answer, or there's none here."}
          </p>
          <ul className="flex flex-col gap-2" aria-label={scanning ? "Being judged" : "Not judged"}>
            {unjudged.map(pairEntry)}
          </ul>
        </div>
      )}
      {/* What the search or the judge compared and didn't suggest: folded away, for when I still think one is the same work. */}
      {compared.length > 0 && (
        <details className="rounded-md border px-2 py-1.5 [&[open]>summary]:mb-2">
          <summary className="cursor-pointer text-xs text-muted-foreground">
            Compared, not suggested <span className="tabular-nums">{compared.length}</span>
          </summary>
          <ul className="flex flex-col gap-2" aria-label="Compared, not suggested">
            {compared.map(pairEntry)}
          </ul>
        </details>
      )}
      {changeable && <ScanForDuplicates itemId={item.id} done={item.status === "done"} verdicts={detail.candidates.filter((ref) => ref.status !== "confirmed").map((ref) => ref.verdict)} />}
    </Section>
  );

  const activity = (
    <Section title="Activity" count={timeline.length}>
      <ActivityFeed waiting={waiting} entries={timeline} tool={tool} heading="h4" empty={{ description: "Nothing has happened to this item yet." }} />
    </Section>
  );

  // What the tool has, when the toggle shows it: its parent, when a draft changes it, and its children.
  const hierarchyShown: HierarchyView = useMemo(() => {
    if (!toolShown) return hierarchy;
    const theTools = hierarchyOfDetail(detail, { drafts: false });
    return { ...theTools, ...(drafts.byField.has("parentId") ? {} : { path: hierarchy.path, parent: hierarchy.parent, parentId: hierarchy.parentId }) };
  }, [toolShown, drafts.byField, hierarchy, detail]);

  const files = attachmentCount(detail, drafted);
  const badges: Record<DetailsTab, ReactNode> = {
    fields: blockers.length > 0 && <span aria-hidden className="absolute top-0.5 right-0.5 size-2 rounded-full bg-destructive" />,
    description: null,
    discussion: <TabBadge count={detail.comments.length} />,
    attachments: <TabBadge count={files} />,
    hierarchy: <TabBadge count={hierarchyShown.children.length} />,
    // The links' count, and amber for possible duplicates to decide on.
    links: (
      <>
        <TabBadge count={links.count} />
        {suggested.length > 0 && <span aria-hidden className="absolute -top-0.5 -left-0.5 size-2 rounded-full bg-amber-500" />}
      </>
    ),
    activity: <TabBadge count={waiting.length} tone="attention" />,
  };
  const counts: Partial<Record<DetailsTab, number>> = { discussion: detail.comments.length, attachments: files, hierarchy: hierarchyShown.children.length, links: links.count, activity: timeline.length };
  const contents: Record<DetailsTab, ReactNode> = {
    fields: (
      <section aria-label="Fields" className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">Fields</h3>
        {blocked}
        {editable ? <FieldsInPlace fields={draftsShown} /> : <Fields item={item} drafted={drafted} className="gap-x-3 gap-y-2.5" />}
      </section>
    ),
    description,
    discussion: (
      <Section title="Discussion" count={detail.comments.length}>
        <Discussion item={item} comments={detail.comments} draftItem={drafted} />
      </Section>
    ),
    attachments: (
      <Section title="Attachments" count={files}>
        <Attachments detail={detail} drafts={drafts} draftItem={drafted} />
      </Section>
    ),
    hierarchy: (
      <Hierarchy
        item={item}
        hierarchy={hierarchyShown}
        edit={editable ? { drafts: draftsShown, ...hierarchyKinds, ...(drafted ? { childKinds: [] } : {}) } : undefined}
        parentDraft={draftedShown("parentId") ? { keep: <KeepButton fields={drafts} field="parentId" label="Parent" />, title: draftedTitle(drafts, "parentId") } : undefined}
      />
    ),
    links: (
      <div className="flex flex-col gap-6">
        <Section title="Links" count={links.count}>
          <Links links={links} drafts={editable && !drafted ? draftsShown : null} />
        </Section>
        {duplicates}
      </div>
    ),
    activity,
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex flex-col gap-2 border-b px-3 pt-2 pb-3">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CollapseButton />
          <ItemTypeIcon item={shown} />
          <span className="font-medium text-foreground tabular-nums">{shownId(item)}</span>
          <span className="truncate">
            {tool} · {item.source.project}
          </span>
          <span className="ml-auto flex shrink-0 items-center">
            {toolUrl && (
              <Button asChild variant="ghost" size="icon" className="size-7">
                <a href={toolUrl} target="_blank" rel="noreferrer noopener" aria-label={`Open in ${tool}`} title={`Open in ${tool}`}>
                  <ExternalLink />
                </a>
              </Button>
            )}
            <Button type="button" variant="ghost" size="icon" className="size-7" aria-label="Clear selection" title="Clear selection" onClick={panel.onClose}>
              <X />
            </Button>
          </span>
        </div>
        {hierarchyShown.path.length > 0 && <Path path={hierarchyShown.path} />}
        {editable ? <TitleField fields={draftsShown} /> : <h2 className="text-base leading-snug font-semibold text-balance">{item.title}</h2>}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {/* The toggle says an item has drafted values; the badge stays for a draft item and a drafted delete. */}
          {(drafted || draftOf(shown)?.pendingDelete) && <DraftBadge mark={draftOf(shown)} />}
          {shown.source.state && <StateBadge item={shown} />}
          <span>{shown.source.type}</span>
          <span aria-hidden>·</span>
          <span>{shown.assignee?.name ?? "Unassigned"}</span>
          {hasDrafted && <ValuesToggle tool={tool} value={values} onChange={setValues} />}
        </div>
        {removed && <p className="text-xs text-muted-foreground">This item is gone from {tool}. It stays here so its history can still be read.</p>}
        {drafted ? (
          created && <DraftItemActions draft={created} tool={tool} />
        ) : (
          <>
            <ItemActions
              item={item}
              type={shown.source.type}
              apply={toApply.length > 0 ? <ApplyDrafts item={item} drafts={toApply} /> : undefined}
            />
            {toApply.length > 0 && <DraftsProblem item={item} drafts={toApply} onShowEach={showEach} />}
          </>
        )}
      </header>

      <Tabs orientation="vertical" value={tab} onValueChange={(value) => panel.onTabChange(value as DetailsTab)} className="min-h-0 flex-1 gap-0">
        <TabsList variant="line" aria-label="Details" className="h-auto! w-11 shrink-0 justify-start gap-1 self-stretch rounded-none border-r px-1 py-2">
          {/* The open one is marked by aria-selected: the tooltip's trigger puts its own data-state on the button, over the tab's. */}
          {TABS.map(({ key, label, icon: Icon }) => (
            <Tooltip key={key}>
              <TooltipTrigger asChild>
                <TabsTrigger value={key} aria-label={label} className="relative size-9 flex-none justify-center! border p-0 aria-selected:border-border! aria-selected:bg-background! aria-selected:text-foreground! aria-selected:shadow-xs!">
                  <Icon className="size-4" />
                  {badges[key]}
                </TabsTrigger>
              </TooltipTrigger>
              <TooltipContent side="left">
                {label}
                {counts[key] ? ` (${counts[key]})` : ""}
                {key === "links" && suggested.length > 0 && `, ${suggested.length} possible ${suggested.length === 1 ? "duplicate" : "duplicates"}`}
              </TooltipContent>
            </Tooltip>
          ))}
        </TabsList>
        {TABS.map(({ key }) => (
          <TabsContent key={key} value={key} className="min-h-0 min-w-0 overflow-y-auto p-3">
            {contents[key]}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

/** Drafted or the tool's: which values the details show, while drafts change some. */
function ValuesToggle({ tool, value, onChange }: { tool: string; value: "drafted" | "tool"; onChange: (value: "drafted" | "tool") => void }) {
  const item = "h-6 min-w-0 px-2 text-xs font-normal";
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label="Values shown"
      className="ml-auto"
      value={value}
      // Clicking the one that's on would turn both off; it stays on instead.
      onValueChange={(next) => next && onChange(next as "drafted" | "tool")}
    >
      <ToggleGroupItem
        value="drafted"
        title="Show the item as its drafts would leave it"
        className={cn(item, "data-[state=on]:bg-amber-50 data-[state=on]:text-amber-900 dark:data-[state=on]:bg-amber-950 dark:data-[state=on]:text-amber-200")}
      >
        Drafted
      </ToggleGroupItem>
      <ToggleGroupItem value="tool" title={`Show what ${tool} has now`} className={item}>
        {tool}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
