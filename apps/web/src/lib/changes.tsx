/**
 * Every change from the UI goes through here: a direct edit (POST /api/edits), applying a
 * draft, a revert or a discard. When the tool has changed since I opened the item, the api
 * answers with a conflict instead of writing, and this shows the conflict dialog: apply
 * mine anyway, or discard it (PLAN.md section 15).
 *
 * Each change shows a toast: "Saving to Jira…" while it goes, then what happened, in the
 * activity's words. A click on the message opens the item in the details (the new one, for
 * a create), or when the change deleted it, the change's entry on the activity page.
 */
import { itemToFocus, SOURCE_LABELS, systemOfOp, type ApplyResult, type DraftOpInput, type DuplicateDecisionResponse, type Source } from "@planner/core";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { ConflictDialog } from "@/components/conflict-dialog";
import { toast } from "@/components/ui/toast";
import { api } from "./api";
import { queryKeys } from "./queries";
import { FocusLink } from "./details";
import { errorMessage } from "./format";

/** The change in words, the tool it went to, and the item its toast opens, when the api said. */
interface About {
  summary?: string | undefined;
  system?: Source | "app" | undefined;
  focusId?: string | undefined;
}

/** What became of a change, once any conflict is settled. */
export type ChangeOutcome =
  | Extract<ApplyResult, { status: "applied" | "failed" | "skipped" }>
  | ({ status: "discarded"; draftId: string } & About)
  /** The request itself didn't work: offline, signed out, or the api refused it. */
  | { status: "error"; error: string };

type Conflict = Extract<ApplyResult, { status: "conflict" }>;

interface SubmitOptions {
  baseRevision?: string;
  reason?: string;
  /** Puts it back the way it was. Offered on the toast once the change is applied. */
  undo?: () => void;
}

interface DraftOptions extends Omit<SubmitOptions, "undo"> {
  /** Offers Apply on the "Saved as a draft" toast, for a draft that's mine to confirm at once, such as a move on the graph. */
  offerApply?: boolean;
  /** After Apply on that toast, with how it went. */
  onApplied?: (outcome: ChangeOutcome) => void;
}

interface DraftSaved {
  status: "drafted";
  batchId: string;
  draftIds: string[];
}

interface Changes {
  /** Drafts and applies one change, the way a Save, a drop or Create does. */
  submit(op: DraftOpInput, options?: SubmitOptions): Promise<ChangeOutcome>;
  /** Keeps a change as a draft, to look at and apply later. Nothing reaches the tool. */
  saveDraft(op: DraftOpInput, options?: DraftOptions): Promise<DraftSaved | Extract<ChangeOutcome, { status: "error" }>>;
  /**
   * "Same work" or "not the same" on a possible duplicate, stored in this app. For a pair in one
   * tool, "same" also drafts the tool's Duplicate link, which its toast offers to apply.
   */
  decide(pairId: string, decision: "same" | "different", label: string): Promise<DuplicateDecisionResponse | Extract<ChangeOutcome, { status: "error" }>>;
  /** Applies a draft that already exists. */
  applyDraft(draftId: string): Promise<ChangeOutcome>;
  /** Drafts the change that undoes an applied one, and applies it: clicking Revert is the decision. */
  revert(changeId: string): Promise<ChangeOutcome>;
  /** Discards a draft that waits, so it's never applied. */
  discard(draft: { id: string; summary: string }): Promise<ChangeOutcome>;
  /**
   * A short toast for something that stopped a change before it started, such as a move the board doesn't allow,
   * or for something the view did on its own, with `action` to take it back.
   */
  notice(message: string, type?: "warning" | "info", action?: { label: string; onClick: () => void }): void;
  /** Refreshes everything that shows items, after a change landed or failed. */
  refresh(): Promise<void>;
}

const ChangesContext = createContext<Changes | null>(null);

export function useChanges(): Changes {
  const changes = useContext(ChangesContext);
  if (!changes) throw new Error("useChanges needs a ChangesProvider above it.");
  return changes;
}

const errorOutcome = (error: unknown): ChangeOutcome => ({
  status: "error",
  error: errorMessage(error),
});

/** "Jira", "Azure DevOps", or "this app" for a link stored here. */
const place = (system: Source | "app" | undefined) => (system === "app" ? "this app" : system ? SOURCE_LABELS[system] : undefined);

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

type ToastOptions = Parameters<typeof toast.add>[0];

/** The entry on the activity page that an outcome is about. */
function activityAnchor(outcome: ChangeOutcome): string | undefined {
  switch (outcome.status) {
    case "applied":
      return `change-${outcome.changeId}`;
    case "failed":
    case "skipped":
    case "discarded":
      return `draft-${outcome.draftId}`;
    case "error":
      return undefined;
  }
}

/** Where a toast's message goes: the item, in the details beside the page, or else the change on the activity page. */
type ToastTarget = { focusId: string } | { anchor: string };

function targetOf(outcome: ChangeOutcome): ToastTarget | undefined {
  if ("focusId" in outcome && outcome.focusId) return { focusId: outcome.focusId };
  const anchor = activityAnchor(outcome);
  return anchor ? { anchor } : undefined;
}

/**
 * The message is a link stretched over the whole toast, so a click anywhere on it opens
 * what it's about. Undo and the close button sit above it (index.css).
 */
const MESSAGE_LINK =
  "block outline-none hover:text-foreground hover:underline underline-offset-2 after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50";

function Description({ summary, detail, tone, target, toastId }: { summary?: string | undefined; detail?: string | undefined; tone?: "error"; target?: ToastTarget | undefined; toastId: string }) {
  const close = () => toast.close(toastId);
  const message = !target ? (
    summary && <span className="block">{summary}</span>
  ) : "focusId" in target ? (
    <FocusLink id={target.focusId} className={MESSAGE_LINK} title="Open it in the details" onClick={close}>
      {summary ?? "Open the item"}
    </FocusLink>
  ) : (
    <Link to="/activity" hash={target.anchor} className={MESSAGE_LINK} title="Open it in the activity" onClick={close}>
      {summary ?? "Open it in the activity"}
    </Link>
  );
  return (
    <>
      {message}
      {detail && <span className={tone === "error" ? "mt-1 block text-destructive" : "mt-1 block"}>{detail}</span>}
    </>
  );
}

/** What a toast says once a change has an outcome. */
function outcomeToast(outcome: ChangeOutcome, toastId: string, undo: (() => void) | undefined): ToastOptions {
  const target = targetOf(outcome);
  const where = "system" in outcome ? place(outcome.system) : undefined;
  const summary = "summary" in outcome ? outcome.summary : undefined;
  const describe = (detail?: string, tone?: "error") => <Description summary={summary} detail={detail} tone={tone} target={target} toastId={toastId} />;

  switch (outcome.status) {
    case "applied":
      return {
        type: outcome.note ? "warning" : "success",
        title: where ? `Changed in ${where}` : "Changed",
        description: describe(outcome.note),
        timeout: outcome.note ? 10_000 : 6_000,
        priority: "low",
        ...(undo
          ? {
              actionProps: {
                children: "Undo",
                onClick: () => {
                  toast.close(toastId);
                  undo();
                },
              },
            }
          : {}),
      };
    case "failed":
      return { type: "error", title: where ? `${where} didn't take this change` : "This change didn't go through", description: describe(outcome.error, "error"), timeout: 0, priority: "high" };
    case "skipped":
      return { type: "warning", title: "Nothing was changed", description: describe(outcome.reason), timeout: 10_000, priority: "high" };
    case "discarded":
      return { type: "info", title: where ? `Kept what ${where} has` : "Discarded", description: describe(), timeout: 6_000, priority: "low" };
    case "error":
      return { type: "error", title: "That didn't go through", description: outcome.error, timeout: 0, priority: "high" };
  }
}

/**
 * One toast per change: it says "Saving…" while the change goes, then what happened. A
 * conflict closes it while the dialog asks, and the decision gets a toast of its own.
 */
class ChangeToast {
  private id: string | null;

  constructor(title: string) {
    this.id = toast.add({ type: "loading", title, timeout: 0 });
  }

  pause() {
    if (this.id) toast.close(this.id);
    this.id = null;
  }

  finish(outcome: ChangeOutcome, undo?: () => void) {
    if (this.id) toast.update(this.id, outcomeToast(outcome, this.id, undo));
    else showOutcome(outcome, undo);
  }
}

/** A toast for an outcome, with no "Saving…" toast before it. */
function showOutcome(outcome: ChangeOutcome, undo?: () => void) {
  // The id has to exist before the toast's link can close it, so it's added first and filled in.
  const id = toast.add({ type: outcome.status === "error" || outcome.status === "failed" ? "error" : "info", title: "", timeout: 0 });
  toast.update(id, outcomeToast(outcome, id, undo));
}

const savingTitle = (system: Source | "app") => `Saving to ${place(system)}…`;

// ---------------------------------------------------------------------------
// The provider
// ---------------------------------------------------------------------------

export function ChangesProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<((outcome: ChangeOutcome) => void) | null>(null);

  const refresh = useCallback(async () => {
    await Promise.all(
      [queryKeys.views, queryKeys.items, queryKeys.activity, queryKeys.drafts].map((queryKey) => client.invalidateQueries({ queryKey })),
    );
  }, [client]);

  /** Shows a conflict and waits for my decision. A second conflict on "apply anyway" shows again. */
  const settle = useCallback(
    async (result: ApplyResult, shown: ChangeToast): Promise<ChangeOutcome> => {
      if (result.status !== "conflict") {
        await refresh();
        return result;
      }
      shown.pause();
      return new Promise<ChangeOutcome>((resolve) => {
        pending.current = resolve;
        setConflict(result);
      });
    },
    [refresh],
  );

  const finish = useCallback(
    async (outcome: ChangeOutcome | ApplyResult) => {
      if (outcome.status === "conflict") {
        setConflict(outcome);
        return;
      }
      setConflict(null);
      await refresh();
      pending.current?.(outcome);
      pending.current = null;
    },
    [refresh],
  );

  const applyAnyway = useCallback(async () => {
    if (!conflict) return;
    setBusy(true);
    try {
      const [result] = await api.applyDrafts({ draftIds: [conflict.draftId], applyAnyway: [conflict.draftId] });
      await finish(result ?? { status: "error", error: "The api didn't say what happened. Reload the item to see." });
    } catch (error) {
      await finish(errorOutcome(error));
    } finally {
      setBusy(false);
    }
  }, [conflict, finish]);

  const discardConflict = useCallback(async () => {
    if (!conflict) return;
    setBusy(true);
    try {
      await api.discardDraft(conflict.draftId);
      await finish({ status: "discarded", draftId: conflict.draftId, summary: conflict.summary, system: conflict.system, focusId: conflict.focusId });
    } catch (error) {
      await finish(errorOutcome(error));
    } finally {
      setBusy(false);
    }
  }, [conflict, finish]);

  const value = useMemo<Changes>(() => {
    /** Applies a draft that exists, behind a toast that's already showing. */
    const apply = async (draftId: string, shown: ChangeToast): Promise<ChangeOutcome> => {
      try {
        const [result] = await api.applyDrafts({ draftIds: [draftId] });
        return result ? await settle(result, shown) : { status: "error", error: "The api didn't say what happened. Reload to see." };
      } catch (error) {
        return errorOutcome(error);
      }
    };
    const applyDraft = async (draftId: string): Promise<ChangeOutcome> => {
      const shown = new ChangeToast("Applying the draft…");
      const outcome = await apply(draftId, shown);
      shown.finish(outcome);
      return outcome;
    };

    return {
      async submit(op, { undo, ...options } = {}) {
        const shown = new ChangeToast(savingTitle(systemOfOp(op)));
        let outcome: ChangeOutcome;
        try {
          outcome = await settle(await api.edit({ op, ...options }), shown);
        } catch (error) {
          outcome = errorOutcome(error);
        }
        shown.finish(outcome, undo);
        return outcome;
      },
      async saveDraft(op, { offerApply = false, onApplied, ...options } = {}) {
        try {
          const saved = await api.createDrafts({ drafts: [{ op, ...options }] });
          await refresh();
          const [draft] = saved.drafts;
          // Like a change's toast, a click opens what it's about: the item, or the new draft item by its tempId.
          const focusId = draft ? (draft.op.kind === "create" ? draft.op.tempId : itemToFocus(draft.op, { status: "skipped" })) : undefined;
          const id = toast.add({ type: "success", title: "Saved as a draft", timeout: offerApply ? 10_000 : 6_000, priority: "low" });
          toast.update(id, {
            description: <Description summary={draft?.summary} target={focusId ? { focusId } : undefined} toastId={id} />,
            // Clicking Apply is the decision, as it is in the item's details.
            ...(offerApply && draft
              ? {
                  actionProps: {
                    children: "Apply",
                    onClick: () => {
                      toast.close(id);
                      void applyDraft(draft.id).then((outcome) => onApplied?.(outcome));
                    },
                  },
                }
              : {}),
          });
          return { status: "drafted", batchId: saved.batchId, draftIds: saved.drafts.map((d) => d.id) };
        } catch (error) {
          const outcome = errorOutcome(error) as Extract<ChangeOutcome, { status: "error" }>;
          toast.add({ type: "error", title: "The draft wasn't saved", description: outcome.error, timeout: 0, priority: "high" });
          return outcome;
        }
      },
      async decide(pairId, decision, label) {
        try {
          const response = await api.decide(pairId, decision);
          await refresh();
          const failed = response.results.find((result) => result.status === "failed");
          const { drafted } = response;
          if (failed && failed.status === "failed") toast.add({ type: "error", title: "The decision wasn't stored", description: failed.error, timeout: 0, priority: "high" });
          else if (drafted) {
            // The tool's own link waits as a draft: clicking Apply is the decision, as it is in the details.
            const tool = drafted.system && drafted.system !== "app" ? SOURCE_LABELS[drafted.system] : "the tool";
            const id = toast.add({ type: "success", title: "Marked as the same work", timeout: 10_000, priority: "low" });
            toast.update(id, {
              description: <Description summary={drafted.summary} detail={`Drafted for ${tool}: it links them there once you apply it.`} target={drafted.focusId ? { focusId: drafted.focusId } : undefined} toastId={id} />,
              actionProps: {
                children: "Apply",
                onClick: () => {
                  toast.close(id);
                  void applyDraft(drafted.draftId);
                },
              },
            });
          } else toast.add({ type: "success", title: decision === "same" ? "Marked as the same work" : "Marked as not the same work", description: label, timeout: 5_000, priority: "low" });
          return response;
        } catch (error) {
          const outcome = errorOutcome(error) as Extract<ChangeOutcome, { status: "error" }>;
          toast.add({ type: "error", title: "The decision wasn't stored", description: outcome.error, timeout: 0, priority: "high" });
          return outcome;
        }
      },
      applyDraft,
      async revert(changeId) {
        const shown = new ChangeToast("Reverting…");
        let outcome: ChangeOutcome;
        try {
          const { draft } = await api.revertChange(changeId);
          outcome = await apply(draft.id, shown);
        } catch (error) {
          outcome = errorOutcome(error);
        }
        shown.finish(outcome);
        return outcome;
      },
      async discard(draft) {
        try {
          await api.discardDraft(draft.id);
          await refresh();
          toast.add({ type: "info", title: "Discarded the draft", description: draft.summary, timeout: 6_000 });
          return { status: "discarded", draftId: draft.id, summary: draft.summary };
        } catch (error) {
          const outcome = errorOutcome(error);
          showOutcome(outcome);
          return outcome;
        }
      },
      notice(message, type = "warning", action) {
        const id = toast.add({ type, title: message, timeout: action ? 10_000 : 8_000, priority: type === "warning" ? "high" : "low" });
        if (!action) return;
        toast.update(id, {
          actionProps: {
            children: action.label,
            onClick: () => {
              toast.close(id);
              action.onClick();
            },
          },
        });
      },
      refresh,
    };
  }, [settle, refresh]);

  return (
    <ChangesContext.Provider value={value}>
      {children}
      <ConflictDialog conflict={conflict} busy={busy} onApplyAnyway={applyAnyway} onDiscard={discardConflict} />
    </ChangesContext.Provider>
  );
}

