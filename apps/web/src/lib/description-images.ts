/**
 * Images pasted or dropped into a description (PLAN.md section 15, "Attachments"). Each is
 * stored here first (POST /api/attachments), as a file I add is, and goes into the text at the
 * cursor as Markdown, `![image.png](/api/attachments/att_…)`, which the description shows. Nothing
 * reaches the tool until Apply, which sends the images to Azure DevOps' attachment store and
 * points the description there (core's description-images.ts). Jira has no such store, so its
 * descriptions say to add the image as a file instead.
 *
 * While an image uploads, a placeholder holds its place in the text, and saving waits.
 */
import { ATTACHMENT_SIZE_LIMIT, storedImageMarkdown, type Source } from "@planner/core";
import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { api } from "./api";
import { errorMessage } from "./format";

const LIMIT_MB = Math.round(ATTACHMENT_SIZE_LIMIT / (1024 * 1024));

/** Why each tool's descriptions take no images from here; undefined for a tool whose descriptions do. */
const IMAGES_REFUSED: Record<Source, string | undefined> = {
  jira: "Images can't go into a Jira description from here yet. Add the image as a file under Attachments instead.",
  "azure-devops": undefined,
  // PLAN.md M34, choice 6.
  github: "Images can't go into a GitHub description from here: GitHub's API takes no file. Add the image on GitHub itself.",
};

/** Why a tool's descriptions take no images from here, or undefined when they do. */
export function imagesRefusal(system: Source | "" | undefined): string | undefined {
  return system ? IMAGES_REFUSED[system] : undefined;
}

export const STILL_ADDING = "An image is still being added to the description. Save once it's in.";

/** The images among pasted or dropped files. */
export const imagesOf = (files: FileList | readonly File[] | null | undefined): File[] => [...(files ?? [])].filter((file) => file.type.startsWith("image/"));

/** Whether what's dragged is files: what's in them only shows once they're dropped. */
export const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

export interface DescriptionImages {
  /** An image is still being stored: Save waits for it. */
  uploading: boolean;
  /** What went wrong with the last image, in words. */
  problem: string | null;
  /** Puts files in at the text area's cursor, as a drop does: for an editor that opens for them. */
  add: (area: HTMLTextAreaElement, files: readonly File[]) => void;
  /** For the description's text area. */
  handlers: {
    onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
    onDragOver: (event: DragEvent<HTMLTextAreaElement>) => void;
    onDrop: (event: DragEvent<HTMLTextAreaElement>) => void;
  };
}

/**
 * `update` changes the text from what it is now. `refusal`: the tool takes no images (Jira).
 * `onOtherFiles`: files dropped that aren't images, for a place that keeps files (New item).
 */
export function useDescriptionImages({
  update,
  refusal,
  onOtherFiles,
}: {
  update: (change: (text: string) => string) => void;
  refusal?: string | undefined;
  onOtherFiles?: (files: File[]) => void;
}): DescriptionImages {
  const [pending, setPending] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const counter = useRef(0);

  const insert = async (area: HTMLTextAreaElement, images: File[]) => {
    setProblem(null);
    if (refusal) {
      setProblem(refusal);
      return;
    }
    const usable = images.filter((image) => {
      if (image.size > ATTACHMENT_SIZE_LIMIT) setProblem(`${image.name || "The image"} is larger than ${LIMIT_MB} MB, the most this app takes. Make it smaller first.`);
      return image.size > 0 && image.size <= ATTACHMENT_SIZE_LIMIT;
    });
    if (usable.length === 0) return;

    // A placeholder for each, where the cursor is, until it's stored.
    const placeholders = usable.map((image) => `![Adding ${image.name || "image"}…](#adding-${++counter.current})`);
    const start = area.selectionStart;
    const end = area.selectionEnd;
    const inserted = placeholders.join("\n");
    update((text) => text.slice(0, start) + inserted + text.slice(end));
    requestAnimationFrame(() => area.setSelectionRange(start + inserted.length, start + inserted.length));

    setPending((count) => count + usable.length);
    await Promise.all(
      usable.map(async (image, index) => {
        const placeholder = placeholders[index]!;
        try {
          const file = await api.uploadAttachment(image);
          replace(area, placeholder, storedImageMarkdown(file.id, file.name));
        } catch (error) {
          replace(area, placeholder, "");
          setProblem(`${image.name || "The image"} wasn't added: ${errorMessage(error, "something went wrong. Try again.")}`);
        } finally {
          setPending((count) => count - 1);
        }
      }),
    );
  };

  /** Swaps a placeholder for what it became, keeping the cursor where it was in the text around it. */
  const replace = (area: HTMLTextAreaElement, placeholder: string, markdown: string) => {
    const focused = document.activeElement === area;
    const caret = area.selectionStart;
    let at = -1;
    update((text) => {
      at = text.indexOf(placeholder);
      return at < 0 ? text : text.slice(0, at) + markdown + text.slice(at + placeholder.length);
    });
    if (!focused) return;
    requestAnimationFrame(() => {
      if (at < 0) return;
      const moved = caret > at ? caret + markdown.length - placeholder.length : caret;
      area.setSelectionRange(moved, moved);
    });
  };

  const add = (area: HTMLTextAreaElement, files: readonly File[]) => {
    const images = imagesOf(files);
    const others = files.filter((file) => !images.includes(file));
    if (others.length > 0) {
      if (onOtherFiles) onOtherFiles(others);
      else setProblem("Only images go into a description. Add other files under Attachments.");
    }
    if (images.length > 0) void insert(area, images);
  };

  return {
    uploading: pending > 0,
    problem,
    add,
    handlers: {
      onPaste: (event) => {
        const images = imagesOf(event.clipboardData.files);
        if (images.length === 0) return;
        // An image as text would be its name at most: it goes in as itself instead.
        event.preventDefault();
        void insert(event.currentTarget, images);
      },
      onDragOver: (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      },
      onDrop: (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        add(event.currentTarget, [...event.dataTransfer.files]);
      },
    },
  };
}
