/**
 * Images in a description (PLAN.md section 15, "Attachments"). An image pasted or dropped into a
 * description is stored here first, like a file I add, and the description shows it from here
 * as Markdown: `![name](/api/attachments/att_…)`. Nothing reaches the tool until Apply: then
 * each one goes to the tool's own attachment store, and the description the tool gets points
 * there instead (apps/api's applier).
 */

/** Where a file stored here opens, and how a description names it until Apply sends it. */
export const storedFilePath = (id: string): string => `/api/attachments/${encodeURIComponent(id)}`;

/** Ids the api gives stored files (att_…): letters, digits, - and _. */
const STORED_IMAGE = /!\[([^\]\n]*)\]\(\/api\/attachments\/([A-Za-z0-9_-]+)\)/g;

/** Whether a link or image address is a file stored here. */
export const isStoredFilePath = (url: string): boolean => /^\/api\/attachments\/[A-Za-z0-9_-]+$/.test(url);

/** The stored files a description shows as images, in order, each once. */
export function descriptionImageIds(markdown: string | null | undefined): string[] {
  if (!markdown) return [];
  return [...new Set([...markdown.matchAll(STORED_IMAGE)].map((match) => match[2]!))];
}

/** The description with each stored image pointing where `urls` says; any other stays as it is. */
export function withImageUrls(markdown: string, urls: ReadonlyMap<string, string>): string {
  return markdown.replace(STORED_IMAGE, (whole, alt: string, id: string) => {
    const url = urls.get(id);
    return url ? `![${alt}](${url})` : whole;
  });
}

/** The Markdown for an image stored here, at its name. Brackets in the name would end the text early. */
export const storedImageMarkdown = (id: string, name: string): string => `![${name.replace(/[[\]\n]/g, " ").trim() || "image"}](${storedFilePath(id)})`;
