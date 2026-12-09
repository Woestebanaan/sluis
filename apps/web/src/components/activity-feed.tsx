/**
 * Activity, the same in an item's details and on the activity page:
 * drafts that wait for me first, with Apply and Discard, then everything else newest
 * first and grouped by day: changes made from here (each with its draft's reason, the
 * fields it changed and Revert), versions from the tool, and drafts that went nowhere.
 * On the activity page each entry names its item, with a link to it. A version from the
 * tool shows the icon of the job that found it (job-icon.tsx: the sync of changes, or the
 * nightly full sync with its moon) and who made the change there, when the tool says; a
 * draft the drafts check found out of date shows that job's icon.
 */
import { isRevertReason, SOURCE_LABELS, type ActivityItem, type FieldChange } from "@planner/core";
import { FocusLink } from "@/lib/details";
import { Ban, Check, CircleDashed, History, TriangleAlert, Undo2 } from "lucide-react";
import { createContext, Fragment, useContext, useId, useMemo, type ReactNode } from "react";
import { DraftButtons } from "@/components/draft-buttons";
import { DRAFT_OUTLINE } from "@/components/draft-mark";
import { JobIcon, VersionJobIcon } from "@/components/job-icon";
import { useChange } from "@/components/item-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemSeparator, ItemTitle } from "@/components/ui/item";
import { byDay, type ActivityEntry, type DraftRow } from "@/lib/activity";
import { useChanges } from "@/lib/changes";
import { dateTime, timeOfDay } from "@/lib/format";
import { JOB_WORDS, VERSION_JOB_WORDS } from "@/lib/jobs";
import { SOURCE_DOT } from "@/lib/tools";
import { cn } from "@/lib/utils";

const DROPPED_LABELS: Record<string, string> = {
  discarded: "Discarded",
  out_of_date: "Out of date",
  failed: "Failed",
  open: "Not applied",
};

const author = (draft: DraftRow | undefined) => (draft?.author === "agent" ? "Made from here, drafted by the agent" : "Made from here");

/** The reason a draft was made. A revert's reason only says what it does, which the entry already shows. */
const why = (draft: DraftRow | undefined) => (draft?.reason && !isRevertReason(draft.reason) ? `Why: ${draft.reason}` : undefined);

/** How an entry says when it happened: under a day's heading, the time is enough. */
type When = (iso: string) => string;

function Time({ at, when }: { at: string; when: When }) {
  return (
    <time dateTime={at} title={dateTime(at)}>
      {when(at)}
    </time>
  );
}

/** On the activity page, the item an entry is about, as a link to its details. In the details there's none to show. */
function Subject({ item, children }: { item: ActivityItem | undefined; children: ReactNode }) {
  if (!item) return children;
  return (
    <>
      <span aria-hidden className={cn("mt-1.5 size-1.5 shrink-0 self-start rounded-full", SOURCE_DOT[item.system])} />
      <FocusLink id={item.id} className="rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">
        {children}
      </FocusLink>
    </>
  );
}

function FieldChanges({ fields }: { fields: FieldChange[] }) {
  if (fields.length === 0) return null;
  return (
    <ul className="flex flex-col gap-0.5">
      {fields.map((field) => (
        <li key={field.label}>
          <span className="font-medium">{field.label}</span>
          {field.from !== undefined || field.to !== undefined ? (
            <>
              : {field.from ?? "none"} → {field.to ?? "none"}
            </>
          ) : (
            " changed"
          )}
        </li>
      ))}
    </ul>
  );
}

function Note({ children, tone = "muted" }: { children: string | undefined; tone?: "muted" | "destructive" }) {
  if (!children) return null;
  return <p className={tone === "destructive" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{children}</p>;
}

/** The entry a toast linked to, from the activity page's address (#change-…, #draft-…). */
const HighlightContext = createContext<string | undefined>(undefined);
function useHighlighted(anchor: string | undefined): boolean {
  const highlight = useContext(HighlightContext);
  return anchor !== undefined && highlight === anchor;
}
const highlightClass = (highlighted: boolean) => highlighted && "rounded-md bg-accent px-2 ring-2 ring-ring/50";

// ---------------------------------------------------------------------------
// Waiting for me
// ---------------------------------------------------------------------------

/**
 * A draft that waits for me: a change, a revert, or one that failed and can be tried again.
 * `actions`: Apply, Discard and Edit, which only an item's details show; in a list of them
 * (the activity page) the line opens the item instead.
 */
function WaitingDraft({ draft, when = dateTime, actions = false }: { draft: DraftRow & { item?: ActivityItem }; when?: When; actions?: boolean }) {
  const failed = draft.state === "failed";
  const anchor = `draft-${draft.id}`;
  const highlighted = useHighlighted(anchor);
  return (
    // Outlined like a draft on the board and the graph.
    <Item role="listitem" variant="outline" size="sm" id={anchor} data-draft className={cn("items-start", DRAFT_OUTLINE, highlightClass(highlighted))}>
      <ItemMedia variant="icon">{failed ? <TriangleAlert className="text-destructive" /> : <CircleDashed />}</ItemMedia>
      <ItemContent className="min-w-48">
        <ItemTitle>
          <Subject item={draft.item}>{draft.summary}</Subject>
          {failed && <Badge variant="destructive">Failed</Badge>}
        </ItemTitle>
        <ItemDescription className="text-xs">
          {draft.author === "agent" ? "Drafted by the agent" : "Drafted here"}, <Time at={draft.createdAt} when={when} />
        </ItemDescription>
        <Note>{why(draft)}</Note>
        <Note tone="destructive">{draft.error}</Note>
      </ItemContent>
      {actions && (
        <ItemActions>
          <DraftButtons draft={draft} />
        </ItemActions>
      )}
    </Item>
  );
}

// ---------------------------------------------------------------------------
// The timeline
// ---------------------------------------------------------------------------

/**
 * Revert is my explicit action, like Save: it drafts the change that undoes this one and
 * applies it straight away, and a toast says how it went. If the tool refuses, the revert
 * waits under "Waiting for you" with its reason, to try again or discard.
 */
function AppliedEntry({ entry, when }: { entry: Extract<ActivityEntry, { kind: "applied" }>; when: When }) {
  const { revert } = useChanges();
  const reverting = useChange();
  const { change, draft } = entry;
  const anchor = change ? `change-${change.id}` : draft ? `draft-${draft.id}` : undefined;
  const highlighted = useHighlighted(anchor);

  return (
    <Item role="listitem" size="sm" id={anchor} className={cn("items-start px-0", highlightClass(highlighted))}>
      <ItemMedia variant="icon">
        <Check />
      </ItemMedia>
      <ItemContent className="min-w-48">
        <ItemTitle>
          <Subject item={entry.item}>{change?.summary ?? draft?.summary}</Subject>
        </ItemTitle>
        <ItemDescription className="text-xs">
          {author(draft)}, <Time at={entry.at} when={when} />
        </ItemDescription>
        <Note>{why(draft)}</Note>
        <FieldChanges fields={entry.fields} />
        {/* On an applied draft, the error is a note about how it landed. */}
        <Note>{draft?.error}</Note>
        <Note>{change && !change.revertible ? change.revertNote : undefined}</Note>
      </ItemContent>
      {change?.revertible && (
        <ItemActions>
          <Button size="sm" variant="outline" disabled={reverting.off} onClick={() => void reverting.run(() => revert(change.id))}>
            <Undo2 />
            {reverting.busy ? "Reverting…" : "Revert"}
          </Button>
        </ItemActions>
      )}
    </Item>
  );
}

/**
 * A version from the tool. The icon is the job that found it, and its name is the icon's tooltip;
 * "by" is who made the change in the tool. Versions stored before the app kept either say neither.
 */
function SyncedEntry({ entry, tool, when }: { entry: Extract<ActivityEntry, { kind: "synced" }>; tool: string; when: When }) {
  const by = entry.by ? ` by ${entry.by.name}` : "";
  const what = entry.first ? "First seen by the sync" : `Changed in ${tool}${by}`;
  const found = entry.job ? VERSION_JOB_WORDS[entry.job] : "Found by the sync";
  return (
    <Item role="listitem" size="sm" className="items-start px-0" data-job={entry.job}>
      <ItemMedia variant="icon" title={found} aria-label={found} role="img">
        <VersionJobIcon job={entry.job} />
      </ItemMedia>
      <ItemContent className="min-w-48">
        <ItemTitle>
          {entry.item ? (
            <Subject item={entry.item}>
              <span className="font-mono text-xs font-normal text-muted-foreground">{entry.item.displayId}</span> {entry.item.title}
            </Subject>
          ) : (
            what
          )}
        </ItemTitle>
        <ItemDescription className="text-xs">
          {entry.item && `${what}, `}
          <Time at={entry.at} when={when} />
        </ItemDescription>
        <FieldChanges fields={entry.fields} />
        {!entry.first && entry.fields.length === 0 && <Note>Changed something this app doesn't track.</Note>}
      </ItemContent>
    </Item>
  );
}

function DroppedEntry({ entry, when }: { entry: Extract<ActivityEntry, { kind: "dropped" }>; when: When }) {
  const { draft } = entry;
  const anchor = `draft-${draft.id}`;
  const highlighted = useHighlighted(anchor);
  return (
    <Item role="listitem" size="sm" id={anchor} className={cn("items-start px-0", highlighted ? highlightClass(true) : "opacity-60")}>
      {/* Only the drafts check marks a draft out of date, after a sync found the item changed or gone. */}
      {draft.state === "out_of_date" ? (
        <ItemMedia variant="icon" title={`Found out of date by the ${JOB_WORDS.reconcile.name.toLowerCase()} after a sync`} aria-label={`Found out of date by the ${JOB_WORDS.reconcile.name.toLowerCase()}`} role="img">
          <JobIcon job="reconcile" />
        </ItemMedia>
      ) : (
        <ItemMedia variant="icon">
          <Ban />
        </ItemMedia>
      )}
      <ItemContent className="min-w-48">
        <ItemTitle>
          <Subject item={entry.item}>{draft.summary}</Subject>
          <Badge variant="outline">{DROPPED_LABELS[draft.state] ?? draft.state}</Badge>
        </ItemTitle>
        <ItemDescription className="text-xs">
          {draft.author === "agent" ? "Drafted by the agent" : "Drafted here"}, <Time at={draft.createdAt} when={when} />
        </ItemDescription>
        <Note>{why(draft)}</Note>
        <Note tone="destructive">{draft.error}</Note>
      </ItemContent>
    </Item>
  );
}

/**
 * Entries newest first, with a line between them. `tool` names the tool a version came
 * from; without it, each entry's own item says.
 */
function Timeline({ entries, tool, when }: { entries: ActivityEntry[]; tool?: string | undefined; when: When }) {
  return (
    <ItemGroup>
      {entries.map((entry, index) => (
        <Fragment key={entry.key}>
          {index > 0 && <ItemSeparator />}
          {entry.kind === "applied" ? (
            <AppliedEntry entry={entry} when={when} />
          ) : entry.kind === "synced" ? (
            <SyncedEntry entry={entry} tool={tool ?? (entry.item ? SOURCE_LABELS[entry.item.system] : "the tool")} when={when} />
          ) : (
            <DroppedEntry entry={entry} when={when} />
          )}
        </Fragment>
      ))}
    </ItemGroup>
  );
}

// ---------------------------------------------------------------------------
// The feed
// ---------------------------------------------------------------------------

type Heading = "h2" | "h3" | "h4";

export interface ActivityFeedProps {
  /** Drafts that wait for me, newest first. On the activity page each names its item. */
  waiting: (DraftRow & { item?: ActivityItem })[];
  /** Everything else, newest first. */
  entries: ActivityEntry[];
  /** The tool, when every entry is about one item. Otherwise each entry's item says. */
  tool?: string;
  /** The level of the feed's own headings, one below where it sits. */
  heading: Heading;
  /** Day headings that stay in view while their day scrolls past, on a page of their own. */
  stickyDays?: boolean;
  empty: { title?: string; description: string };
  /** Under the entries, such as "Show older activity". */
  footer?: ReactNode;
  /** The entry to pick out, such as the one a toast linked to: "change-…" or "draft-…". */
  highlight?: string | undefined;
  /** Apply, Discard and Edit on the drafts that wait: in an item's details, not on the activity page. */
  draftActions?: boolean;
}

export function ActivityFeed({ waiting, entries, tool, heading: H, stickyDays = false, empty, footer, highlight, draftActions = false }: ActivityFeedProps) {
  const id = useId();
  // Day names are worked out when the entries change; a page left open past midnight catches up on the next refresh.
  const days = useMemo(() => byDay(entries, Date.now()), [entries]);

  return (
    <HighlightContext.Provider value={highlight}>
      <div className="flex min-w-0 flex-col gap-4">
        {waiting.length > 0 && (
          <section aria-labelledby={`${id}-waiting`} className="flex flex-col gap-2">
            <H id={`${id}-waiting`} className="flex items-baseline gap-1.5 text-xs font-medium text-muted-foreground">
              Waiting for you
              <span className="font-normal tabular-nums">{waiting.length}</span>
            </H>
            {/* Room for each card's dashed outline, which sits outside it. */}
            <ItemGroup className="gap-3 p-1">
              {waiting.map((draft) => (
                <WaitingDraft key={draft.id} draft={draft} actions={draftActions} />
              ))}
            </ItemGroup>
          </section>
        )}

        {days.length === 0 ? (
          <Empty className="border p-6 md:p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <History />
              </EmptyMedia>
              {empty.title && <EmptyTitle>{empty.title}</EmptyTitle>}
              <EmptyDescription>{empty.description}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          days.map((day) => (
            <section key={day.key} aria-labelledby={`${id}-${day.key}`} className="flex flex-col gap-1">
              <H
                id={`${id}-${day.key}`}
                className={cn("text-xs font-medium text-muted-foreground", stickyDays && "sticky top-0 z-10 bg-card py-1 text-sm text-foreground")}
              >
                {day.label}
              </H>
              <Timeline entries={day.entries} tool={tool} when={timeOfDay} />
            </section>
          ))
        )}

        {footer}
      </div>
    </HighlightContext.Provider>
  );
}
