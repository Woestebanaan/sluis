/**
 * The Links category of the full site's details, draft first (PLAN.md, M14). Adding a link and
 * removing one each make a draft of their own, which Apply in the header sends to the tool with
 * the item's other drafts. A link a draft adds has the dashed outline drafts have, one a draft
 * removes is struck through, and Keep beside either discards that draft, so the tool keeps what
 * it has. A link to an item in another tool, or in another connection of its own tool (PLAN.md
 * M40: two sites), is kept in this app (neither can link to the other's items), and is drafted
 * the same way. A link this app keeps between two items of one
 * tool, as "Same work" made them before it drafted the tool's own link, says so, and a button
 * beside it drafts it into the tool; once applied, the copy here goes.
 *
 * A linked item shows as a child does in Parent and children: its state the way its tool shows it,
 * and under the title whether the link is kept in this app and its comment. Add a link picks the
 * other item by searching every tool, the way a parent or a child is picked (parent-search.tsx),
 * without the item itself and the items it already has that link with.
 */
import {
  acrossConnections,
  ANY_TOOL,
  connectionsOf,
  overlayDrafts,
  relationKey,
  SOURCE_LABELS,
  type ConnectionGroup,
  type Draft,
  type DraftOpInput,
  type ItemDetail,
  type OverlaidRelation,
  type Relation,
  type RelationType,
  type WorkItem,
} from "@planner/core";
import { cn } from "cn";
import { Link2, Upload, X, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import { DRAFT_OUTLINE, shownId } from "@/components/draft-mark";
import { Problem } from "@/components/item-actions";
import { draftedBy, UndoDraftButton } from "@/components/item-fields";
import { ItemLink } from "@/components/item-link";
import { ItemSearch, PickedItem, PICKER_BUTTON } from "@/components/parent-search";
import { StateBadge } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { safeUrl } from "@/lib/format";
import type { ItemDraftRow, ItemDrafts } from "@/lib/item-drafts";

/** The icon for links wherever they show: the details' Links category, Add a link, the graph's toolbar. */
export const LinksIcon: LucideIcon = Link2;

const LINK_DRAFTS: ReadonlySet<string> = new Set(["add-link", "local-link", "remove-link"]);

export interface LinksShown {
  /** Links to other items, by kind, as connectionsOf groups them. */
  groups: ConnectionGroup<OverlaidRelation>[];
  /** Web links. */
  web: OverlaidRelation[];
  count: number;
}

/**
 * The item's links, without parent and children (they have their own category) and possible
 * duplicates (theirs too). With `waiting`, as those drafts would leave them, each changed link
 * marked; without, as the tool has them.
 */
export function linksOf(detail: ItemDetail, waiting: readonly ItemDraftRow[] | null): LinksShown {
  const { item, linked } = detail;
  const drafts: Draft[] = (waiting ?? [])
    .filter((row) => LINK_DRAFTS.has(row.op.kind))
    .map((row) => ({ id: row.id, batchId: "", author: row.author === "agent" ? "agent" : "me", createdAt: row.createdAt, reason: row.reason, op: row.op, state: "open" }));
  const relations: OverlaidRelation[] = drafts.length > 0 ? overlayDrafts({ items: [], relations: detail.relations }, drafts).relations : detail.relations;
  const groups = connectionsOf(item, linked, relations);
  const web = relations.filter((relation) => relation.type === "link");
  return { groups, web, count: groups.reduce((total, group) => total + group.items.length, 0) + web.length };
}

/** The relation as the tool has it, without the mark a draft gave it. */
function plain({ draft: _draft, ...relation }: OverlaidRelation): Relation {
  return relation;
}

/** The Links category's contents. `drafts` null: read only, as the tool has them. */
export function Links({ links, drafts }: { links: LinksShown; drafts: ItemDrafts | null }) {
  const [adding, setAdding] = useState(false);
  const { groups, web } = links;
  const item = drafts?.item;

  /** Remove for a link as the tool has it, Keep for one a draft adds or removes. */
  const action = (relation: OverlaidRelation | undefined, label: string) => {
    if (!drafts || !relation) return undefined;
    const tool = SOURCE_LABELS[drafts.item.source.system];
    const mark = relation.draft;
    if (mark) {
      const where = relation.source.system === "app" ? "this app" : tool;
      return (
        <UndoDraftButton
          className="my-0 size-7"
          label={`Keep what ${where} has: ${label}`}
          title={mark.change === "added" ? `Keep what ${where} has: don't add this link` : `Keep what ${where} has: don't remove this link`}
          disabled={drafts.busy}
          onClick={() => void drafts.discard(mark.draftId)}
        />
      );
    }
    return (
      <Button
        size="icon"
        variant="ghost"
        className="size-7 shrink-0"
        disabled={drafts.busy}
        aria-label={`Remove the link: ${label}`}
        title="Draft removing this link: it goes once you apply the draft"
        onClick={() => void drafts.add({ kind: "remove-link", relation: plain(relation) })}
      >
        <X className="size-3.5" />
      </Button>
    );
  };
  /**
   * For a link this app keeps between two items of one tool: what to say under it, and beside it
   * the button that drafts it into the tool, or Keep for that draft once it waits.
   */
  const keptHere = (relation: OverlaidRelation | undefined, other: WorkItem, crossTool: boolean, label: string) => {
    if (!relation || relation.draft || relation.source.system !== "app" || crossTool) return null;
    const system = other.source.system;
    const tool = SOURCE_LABELS[system];
    const key = relationKey(relation);
    const waiting = drafts?.waiting.find((row) => row.op.kind === "add-link" && row.op.relation.source.system === system && relationKey(row.op.relation) === key);
    if (drafts && waiting) {
      return {
        detail: `Kept in this app, drafted for ${tool}`,
        action: (
          <UndoDraftButton
            className="my-0 size-7"
            label={`Keep it in this app only: ${label}`}
            title={`Keep it in this app only: don't add this link to ${tool}`}
            disabled={drafts.busy}
            onClick={() => void drafts.discard(waiting.id)}
          />
        ),
      };
    }
    const toTool: Relation = { from: relation.from, to: relation.to, type: relation.type, ...(relation.comment ? { comment: relation.comment } : {}), source: { system, rawType: relation.type } };
    return {
      detail: `Kept in this app, not in ${tool}`,
      action: drafts && (
        <>
          <Button
            size="icon"
            variant="ghost"
            className="size-7 shrink-0"
            disabled={drafts.busy}
            aria-label={`Add the link to ${tool}: ${label}`}
            title={`Draft this link into ${tool}: it's added there once you apply the draft`}
            onClick={() => void drafts.add({ kind: "add-link", relation: toTool })}
          >
            <Upload className="size-3.5" />
          </Button>
          {action(relation, label)}
        </>
      ),
    };
  };
  /** The dashed outline, and who drafted it on hover, around a link a draft changes. */
  const marked = (relation: OverlaidRelation | undefined) => {
    const row = relation?.draft && drafts?.waiting.find((draft) => draft.id === relation.draft?.draftId);
    return {
      className: cn("rounded-md", relation?.draft && DRAFT_OUTLINE),
      "data-drafted": relation?.draft ? relation.draft.change : undefined,
      title: row ? `${relation?.draft?.change === "added" ? "A draft adds this link" : "A draft removes this link"}. ${draftedBy(row)}` : undefined,
    };
  };

  return (
    <>
      {groups.length === 0 && web.length === 0 ? (
        <p className="text-sm text-muted-foreground">Not linked to anything.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {groups.map((group) => (
            <section key={group.label} className="flex flex-col gap-1">
              <h4 className="px-2 text-xs font-medium text-muted-foreground">{group.label}</h4>
              {group.items.map(({ item: other, relation, crossTool }) => {
                const label = `${group.label} ${shownId(other)}`;
                const kept = keptHere(relation, other, crossTool, label);
                return (
                  <div key={other.id} {...marked(relation)}>
                    {/* As the children are shown: the state the way its tool shows it, and under the title what's said about the link. */}
                    <ItemLink
                      item={other}
                      struck={relation.draft?.change === "removed"}
                      detail={[crossTool ? (acrossConnections(relation.from, relation.to) ? "Between two connections, kept in this app" : "Cross-tool, kept in this app") : (kept?.detail ?? ""), relation.comment ?? ""].filter(Boolean).join(" · ") || null}
                      badge={<StateBadge item={other} className="shrink-0" />}
                      action={kept ? kept.action : action(relation, label)}
                    />
                  </div>
                );
              })}
            </section>
          ))}
          {web.length > 0 && (
            <section className="flex flex-col gap-1">
              <h4 className="px-2 text-xs font-medium text-muted-foreground">Web links</h4>
              {web.map((relation) => {
                const href = safeUrl(relation.to);
                const text = relation.comment || relation.to;
                return (
                  <div key={relation.to} {...marked(relation)}>
                    <div className="flex items-center gap-1 px-2 py-1 text-sm">
                      <p className={cn("min-w-0 flex-1 truncate", relation.draft?.change === "removed" && "text-muted-foreground line-through")}>
                        {href ? (
                          <a href={href} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
                            {text}
                          </a>
                        ) : (
                          <span title="Not a web address, so it isn't a link here.">{text}</span>
                        )}
                      </p>
                      {relation.from === item?.id && action(relation, text)}
                    </div>
                  </div>
                );
              })}
            </section>
          )}
        </div>
      )}
      {drafts && (
        <div className="mt-3">
          {adding ? (
            <LinkForm drafts={drafts} links={links} onDone={() => setAdding(false)} />
          ) : (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <LinksIcon />
              Add a link
            </Button>
          )}
        </div>
      )}
    </>
  );
}

interface LinkKind {
  label: string;
  type: RelationType;
  /** This item is the link's `to` end, as in "is blocked by". */
  reversed?: boolean;
  /** Only one tool has it. */
  only?: "azure-devops";
}

const LINK_KINDS: Record<string, LinkKind> = {
  blocks: { label: "blocks", type: "blocks" },
  "blocked-by": { label: "is blocked by", type: "blocks", reversed: true },
  relates: { label: "relates to", type: "relates" },
  duplicates: { label: "duplicates", type: "duplicates" },
  "duplicated-by": { label: "is duplicated by", type: "duplicates", reversed: true },
  tests: { label: "tests", type: "tests", only: "azure-devops" },
  "tested-by": { label: "is tested by", type: "tests", reversed: true, only: "azure-devops" },
  link: { label: "web link to", type: "link" },
};

/** The items `itemId` already has a `kind` link with, drafted ones too, so the search leaves them out. */
function linkedWith(links: LinksShown, itemId: string, kind: LinkKind): Set<string> {
  const ids = new Set<string>();
  for (const group of links.groups) {
    for (const { item: other, relation } of group.items) {
      const [from, to] = kind.reversed ? [other.id, itemId] : [itemId, other.id];
      if (relationKey(relation) === relationKey({ ...relation, from, to, type: kind.type })) ids.add(other.id);
    }
  }
  return ids;
}

/** A new link's inputs, at the bottom of the category. Save draft drafts it; Apply in the header adds it. */
function LinkForm({ drafts, links, onDone }: { drafts: ItemDrafts; links: LinksShown; onDone: () => void }) {
  const { item } = drafts;
  const system = item.source.system;
  const formId = useId();
  const [kind, setKind] = useState("relates");
  const [other, setOther] = useState<WorkItem | null>(null);
  const [address, setAddress] = useState("");
  const [comment, setComment] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const kinds = Object.entries(LINK_KINDS).filter(([, k]) => !k.only || k.only === system);
  const chosen = LINK_KINDS[kind]!;
  const web = chosen.type === "link";
  const linked = linkedWith(links, item.id, chosen);
  // The other item, unless it already has this link (after the kind changed).
  const target = other && !linked.has(other.id) ? other : null;
  // Another tool's item, or one of another connection of this tool: two sites either way.
  const otherSite = target !== null && target.source.system === system && acrossConnections(item.id, target.id);
  const crossTool = target !== null && (target.source.system !== system || otherSite);

  /** The link as a draft, or null after saying what's wrong with it. */
  const linkOp = (): DraftOpInput | null => {
    if (web) {
      if (!/^https?:\/\//i.test(address.trim())) {
        setProblem("A web link needs an address that starts with https://.");
        return null;
      }
      return { kind: "add-link", relation: { from: item.id, to: address.trim(), type: "link", ...(comment ? { comment } : {}), source: { system, rawType: "Hyperlink" } } };
    }
    if (!target) {
      setProblem(`Pick the item that ${shownId(item)} ${chosen.label}: search by id or by the words in its title.`);
      return null;
    }
    const [from, to] = chosen.reversed ? [target.id, item.id] : [item.id, target.id];
    const relation: Relation = { from, to, type: chosen.type, ...(comment ? { comment } : {}), source: { system: crossTool ? "app" : system, rawType: chosen.type } };
    // The tools can't link to each other's items, so a link between them lives in this app.
    return crossTool ? { kind: "local-link", relation } : { kind: "add-link", relation };
  };

  const save = async () => {
    setProblem(null);
    const op = linkOp();
    if (!op) return;
    setSaving(true);
    const saved = await drafts.add(op);
    setSaving(false);
    if (saved) onDone();
  };

  return (
    <form
      id={formId}
      aria-label="Add a link"
      className="flex flex-col gap-3 rounded-md border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Problem text={problem} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${formId}-kind`}>This item</Label>
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger id={`${formId}-kind`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {kinds.map(([key, k]) => (
              <SelectItem key={key} value={key}>
                {k.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {web ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-address`}>Address</Label>
          <Input id={`${formId}-address`} type="url" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://" autoFocus />
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${formId}-item`}>Item</Label>
          <ItemSearch
            label="Search for an item to link"
            chosenId={target?.id}
            exclude={new Set([item.id, ...linked])}
            empty={`No other item matches, or it ${chosen.label} this one already.`}
            tag={(candidate) => (candidate.source.system !== system ? SOURCE_LABELS[candidate.source.system] : undefined)}
            onPick={(picked) => {
              setOther(picked);
              setProblem(null);
            }}
            trigger={
              <Button id={`${formId}-item`} type="button" variant="outline" role="combobox" className={PICKER_BUTTON} autoFocus>
                <PickedItem item={target} placeholder={`Find an item in ${ANY_TOOL}`} />
              </Button>
            }
          />
          {crossTool && (
            <p className="text-xs text-muted-foreground">
              {otherSite
                ? `${shownId(target)} is in another connection of ${SOURCE_LABELS[system]}, so the link is kept in this app: two connections can't link to each other's items.`
                : `${shownId(target)} is in ${SOURCE_LABELS[target.source.system]}, so the link is kept in this app: ${SOURCE_LABELS[system]} and ${SOURCE_LABELS[target.source.system]} can't link to each other's items.`}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${formId}-comment`}>Comment, optional</Label>
        <Input id={`${formId}-comment`} value={comment} onChange={(e) => setComment(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="xs" disabled={saving || drafts.busy}>
          {saving ? "Saving the draft…" : "Save draft"}
        </Button>
        <Button type="button" size="xs" variant="outline" disabled={saving} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
