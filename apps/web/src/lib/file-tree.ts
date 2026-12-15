/**
 * A terminal's files as a tree, for Files (PLAN.md M31, "How the work comes home"): the folders
 * the paths under /workspace make, each file with its mark, and each removed one in its place.
 * Folders come before files, each by name. Pure: the panel draws what this returns.
 */
import type { TerminalFiles } from "@planner/core";

export type FileMark = TerminalFiles["files"][number]["mark"] | "removed";

export interface FileNode {
  kind: "file";
  name: string;
  /** Its path under /workspace. */
  path: string;
  mark: FileMark;
}

export interface FolderNode {
  kind: "folder";
  name: string;
  path: string;
  children: TreeNode[];
  /** Every file under it, at any depth. */
  files: FileNode[];
}

export type TreeNode = FileNode | FolderNode;

/** Which files the tree shows: what's new, changed or removed since the start, or all. */
export type FileView = "changed" | "all";

const byName = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The tree of the files a view shows. Its root has no name and holds /workspace's own files and folders. */
export function fileTree(listed: TerminalFiles, view: FileView): FolderNode {
  const root: FolderNode = { kind: "folder", name: "", path: "", children: [], files: [] };
  const folders = new Map<string, FolderNode>([["", root]]);
  const folderAt = (path: string): FolderNode => {
    const known = folders.get(path);
    if (known) return known;
    const slash = path.lastIndexOf("/");
    const parent = folderAt(slash < 0 ? "" : path.slice(0, slash));
    const folder: FolderNode = { kind: "folder", name: path.slice(slash + 1), path, children: [], files: [] };
    parent.children.push(folder);
    folders.set(path, folder);
    return folder;
  };
  const add = (path: string, mark: FileMark) => {
    if (view === "changed" && mark === "same") return;
    const slash = path.lastIndexOf("/");
    const file: FileNode = { kind: "file", name: path.slice(slash + 1), path, mark };
    folderAt(slash < 0 ? "" : path.slice(0, slash)).children.push(file);
    // Each folder on its way counts it.
    let at = slash < 0 ? "" : path.slice(0, slash);
    for (;;) {
      folderAt(at).files.push(file);
      if (at === "") break;
      const up = at.lastIndexOf("/");
      at = up < 0 ? "" : at.slice(0, up);
    }
  };
  for (const file of listed.files) add(file.path, file.mark);
  for (const path of listed.removed) add(path, "removed");
  const sort = (folder: FolderNode) => {
    folder.children.sort((a, b) => (a.kind !== b.kind ? (a.kind === "folder" ? -1 : 1) : byName.compare(a.name, b.name)));
    for (const child of folder.children) if (child.kind === "folder") sort(child);
  };
  sort(root);
  return root;
}

/** Whether a file can be ticked: one that's there. A removed one is only listed. */
export const tickable = (file: FileNode): boolean => file.mark !== "removed";

/** Whether a file changed since the start: new, changed or removed. */
export const touched = (file: FileNode): boolean => file.mark !== "same";
