import { describe, expect, it } from "vitest";
import { fileTree, type FolderNode, type TreeNode } from "./file-tree";

const listed = {
  files: [
    { path: "shop/readme.md", size: 1, mtime: 1, mark: "changed" as const },
    { path: "shop/src/cart.ts", size: 1, mtime: 1, mark: "changed" as const },
    { path: "shop/src/app.ts", size: 1, mtime: 1, mark: "same" as const },
    { path: "shop/src/delivery-date.ts", size: 1, mtime: 1, mark: "new" as const },
    { path: "notes.txt", size: 1, mtime: 1, mark: "new" as const },
    { path: "shop/docs/delivery.md", size: 1, mtime: 1, mark: "same" as const },
  ],
  removed: ["shop/old.md"],
  more: false,
};

/** The tree as lines: a folder's name with a slash, a file's with its mark, two spaces a level. */
const lines = (folder: FolderNode, depth = 0): string[] =>
  folder.children.flatMap((child: TreeNode) => (child.kind === "folder" ? [`${"  ".repeat(depth)}${child.name}/ (${child.files.length})`, ...lines(child, depth + 1)] : [`${"  ".repeat(depth)}${child.name} ${child.mark}`]));

describe("fileTree", () => {
  it("shows every file in its folder, folders first, with what was removed in its place", () => {
    expect(lines(fileTree(listed, "all"))).toEqual([
      "shop/ (6)",
      "  docs/ (1)",
      "    delivery.md same",
      "  src/ (3)",
      "    app.ts same",
      "    cart.ts changed",
      "    delivery-date.ts new",
      "  old.md removed",
      "  readme.md changed",
      "notes.txt new",
    ]);
  });

  it("leaves out what's as it went in, and the folders that hold nothing else", () => {
    expect(lines(fileTree(listed, "changed"))).toEqual(["shop/ (4)", "  src/ (2)", "    cart.ts changed", "    delivery-date.ts new", "  old.md removed", "  readme.md changed", "notes.txt new"]);
  });

  it("is empty for a /workspace with nothing in it", () => {
    expect(fileTree({ files: [], removed: [], more: false }, "all").children).toEqual([]);
  });
});
