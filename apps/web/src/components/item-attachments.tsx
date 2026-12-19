/**
 * An item's files in the details (PLAN.md section 15, "Attachments"): links to the files the item
 * has in its tool, and Add files, as a button or by dropping files on the category.
 *
 * Every file I add is stored in this app first (POST /api/attachments). Then:
 * - On an item in its tool, it's attached at once: an explicit action like Comment, an
 *   `add-attachment` draft applied in the same request (POST /api/edits). One the tool doesn't
 *   take waits here, outlined, with the tool's words, to try again or discard.
 * - On a draft item, it goes into the item's create draft and stays here until Apply creates the
 *   item; then each file is attached to it. Until then it opens from this app, and can be taken out.
 *
 * The agent can't add files. Removing a file from a tool isn't supported here.
 */
import { ATTACHMENT_SIZE_LIMIT, ATTACHMENTS_PER_DRAFT, isWaitingDraft, SOURCE_LABELS, type AttachmentFile, type ItemAttachment, type ItemDetail } from "@planner/core";
import { cn } from "cn";
import { FileText, Image as ImageIcon, Paperclip, X, type LucideIcon } from "lucide-react";
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { DRAFT_OUTLINE } from "@/components/draft-mark";
import { draftedBy } from "@/components/item-fields";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { api, attachmentFileUrl } from "@/lib/api";
import { useChanges } from "@/lib/changes";
import { canWrite, NOT_WRITABLE } from "@/lib/editing";
import { dateTime, errorMessage, fileSize, safeUrl } from "@/lib/format";
import type { ItemDraftRow, ItemDrafts } from "@/lib/item-drafts";
import { useMeta } from "@/lib/queries";

const LIMIT_MB = Math.round(ATTACHMENT_SIZE_LIMIT / (1024 * 1024));

function iconOf(name: string, type?: string): LucideIcon {
  if (type?.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic)$/i.test(name)) return ImageIcon;
  if (type?.startsWith("text/") || /\.(pdf|docx?|txt|md|rtf|odt)$/i.test(name)) return FileText;
  return Paperclip;
}

/** The add-attachment drafts that wait for this item: a file the tool didn't take, or that hasn't gone yet. */
function waitingFiles(detail: ItemDetail): (ItemDraftRow & { op: { kind: "add-attachment" } })[] {
  return detail.drafts.filter(
    (draft): draft is ItemDraftRow & { op: Extract<ItemDraftRow["op"], { kind: "add-attachment" }> } =>
      draft.op?.kind === "add-attachment" && draft.op.itemId === detail.item.id && isWaitingDraft(draft),
  );
}

/** A draft item's files: the ones its create draft carries. */
function draftItemFiles(detail: ItemDetail): AttachmentFile[] {
  const create = detail.drafts.find((draft) => draft.op?.kind === "create" && draft.op.tempId === detail.item.id && isWaitingDraft(draft));
  return create?.op?.kind === "create" ? (create.op.attachments ?? []) : [];
}

/** How many files the details show for an item, for the category's count. */
export function attachmentCount(detail: ItemDetail, draftItem: boolean): number {
  return draftItem ? draftItemFiles(detail).length : detail.attachments.length + waitingFiles(detail).length;
}

function FileRow({
  name,
  href,
  type,
  facts,
  className,
  title,
  action,
  children,
}: {
  name: string;
  href: string | undefined;
  type?: string | undefined;
  facts: (string | undefined)[];
  className?: string | undefined;
  title?: string | undefined;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const Icon = iconOf(name, type);
  const line = facts.filter(Boolean).join(" · ");
  return (
    <li className={cn("flex flex-col gap-1 rounded-md px-2 py-1.5", className)} title={title} data-attachment={name}>
      <div className="flex items-center gap-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col">
          {href ? (
            <a href={href} target="_blank" rel="noreferrer noopener" className="truncate text-sm underline-offset-2 hover:underline">
              {name}
            </a>
          ) : (
            <span className="truncate text-sm">{name}</span>
          )}
          {line && <span className="truncate text-xs text-muted-foreground">{line}</span>}
        </div>
        {action}
      </div>
      {children}
    </li>
  );
}

export function Attachments({ detail, drafts, draftItem }: { detail: ItemDetail; drafts: ItemDrafts; draftItem: boolean }) {
  const { item } = detail;
  const { data: meta } = useMeta();
  const { submit, applyDraft, discard, notice } = useChanges();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const tool = SOURCE_LABELS[item.source.system];
  const writable = canWrite(meta, item.source.system);
  const removed = item.status === "removed";
  const files = draftItem ? draftItemFiles(detail) : [];
  const waiting = draftItem ? [] : waitingFiles(detail);
  // A draft item keeps its files until it's created, so it needs no write token yet.
  const canAdd = !removed && (draftItem ? drafts.setFiles !== undefined : writable);
  const busy = uploading !== null || drafts.busy;

  const add = async (list: readonly File[]) => {
    if (!canAdd || list.length === 0) return;
    let room = ATTACHMENTS_PER_DRAFT - files.length;
    for (const file of list) {
      if (file.size > ATTACHMENT_SIZE_LIMIT) {
        notice(`${file.name} is larger than ${LIMIT_MB} MB, the most this app takes. Make it smaller, or attach it in ${tool} itself.`, "warning");
        continue;
      }
      if (file.size === 0) {
        notice(`${file.name} is empty, and neither tool takes an empty file.`, "warning");
        continue;
      }
      if (draftItem && room <= 0) {
        notice(`A new item can carry at most ${ATTACHMENTS_PER_DRAFT} files. Attach the rest once it's in ${tool}.`, "warning");
        break;
      }
      setUploading(file.name);
      let stored: AttachmentFile;
      try {
        stored = await api.uploadAttachment(file);
      } catch (error) {
        setUploading(null);
        toast.add({
          type: "error",
          title: `${file.name} wasn't added`,
          description: errorMessage(error),
          timeout: 0,
          priority: "high",
        });
        continue;
      }
      if (draftItem) {
        await drafts.setFiles?.((current) => [...current, stored]);
        room--;
      } else {
        // An explicit action, like Comment: the toast says how it went.
        await submit({ kind: "add-attachment", itemId: item.id, file: stored });
      }
      setUploading(null);
    }
  };

  const drop = {
    onDragOver: (event: DragEvent) => {
      if (!canAdd || !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setOver(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (event: DragEvent) => {
      if (!canAdd) return;
      event.preventDefault();
      setOver(false);
      void add([...event.dataTransfer.files]);
    },
  };

  const empty = detail.attachments.length === 0 && files.length === 0 && waiting.length === 0;

  return (
    <div {...drop} data-dropping={over || undefined} className={cn("-m-1 flex flex-col gap-3 rounded-md p-1", over && "bg-accent/40 outline-2 outline-primary/50 outline-dashed")}>
      {empty ? (
        <p className="text-sm text-muted-foreground">{draftItem ? `No files yet. They're attached once it's in ${tool}.` : "No files attached."}</p>
      ) : (
        <ul aria-label="Attachments" className="flex flex-col gap-1">
          {files.map((file) => (
            <FileRow
              key={file.id}
              name={file.name}
              href={attachmentFileUrl(file.id)}
              type={file.contentType}
              facts={[fileSize(file.size), `attached once it's in ${tool}`]}
              action={
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-7 shrink-0"
                  disabled={busy}
                  aria-label={`Take out ${file.name}`}
                  title="Take this file out of the draft"
                  onClick={() => void drafts.setFiles?.((current) => current.filter((other) => other.id !== file.id))}
                >
                  <X className="size-3.5" />
                </Button>
              }
            />
          ))}
          {waiting.map((draft) => (
            <FileRow
              key={draft.id}
              name={draft.op.file.name}
              href={attachmentFileUrl(draft.op.file.id)}
              type={draft.op.file.contentType}
              facts={[fileSize(draft.op.file.size), draft.state === "failed" ? `not in ${tool}` : `waits to go to ${tool}`]}
              className={DRAFT_OUTLINE}
              title={`A draft attaches this file. ${draftedBy(draft)}`}
            >
              {draft.error && <p className="text-xs text-destructive">{draft.error}</p>}
              <div className="flex gap-2">
                <Button type="button" size="xs" disabled={busy || !writable} onClick={() => void applyDraft(draft.id)}>
                  {draft.state === "failed" ? "Try again" : "Attach"}
                </Button>
                <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void discard(draft)}>
                  Discard
                </Button>
              </div>
            </FileRow>
          ))}
          {detail.attachments.map((file: ItemAttachment) => (
            <FileRow
              key={file.id}
              name={file.name}
              href={safeUrl(file.url)}
              type={file.mimeType}
              facts={[fileSize(file.size), file.author?.name, file.createdAt ? dateTime(file.createdAt) : undefined]}
              title={`Opens in ${tool}, where you need to be signed in.`}
            />
          ))}
        </ul>
      )}

      {!removed && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label="Files to attach"
            onChange={(event) => {
              const chosen = [...(event.target.files ?? [])];
              event.target.value = "";
              void add(chosen);
            }}
          />
          <Button type="button" size="sm" variant="outline" disabled={!canAdd || busy} onClick={() => input.current?.click()}>
            <Paperclip />
            {uploading ? `Adding ${uploading}…` : "Add files"}
          </Button>
          <p className="text-xs text-muted-foreground">
            {!canAdd ? NOT_WRITABLE(item.source.system) : draftItem ? `Or drop them here. They go to ${tool} when you apply this draft.` : `Or drop them here. They go to ${tool} at once.`}
          </p>
        </div>
      )}
    </div>
  );
}
