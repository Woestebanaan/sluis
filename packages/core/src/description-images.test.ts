import { describe, expect, it } from "vitest";
import { descriptionImageIds, isStoredFilePath, storedFilePath, storedImageMarkdown, withImageUrls } from "./description-images";

describe("images in a description", () => {
  const text = [
    "Steps:",
    "![image.png](/api/attachments/att_1)",
    "and a second ![screen 2](/api/attachments/att_2-b) in the text,",
    "the first again ![image.png](/api/attachments/att_1),",
    "a link [not an image](/api/attachments/att_3), and one from elsewhere ![x](https://example.com/x.png).",
  ].join("\n");

  it("finds the stored files a description shows as images, each once, and no links", () => {
    expect(descriptionImageIds(text)).toEqual(["att_1", "att_2-b"]);
    expect(descriptionImageIds(undefined)).toEqual([]);
    expect(descriptionImageIds("No images.")).toEqual([]);
  });

  it("points each stored image at its address in the tool, and leaves the rest", () => {
    const urls = new Map([
      ["att_1", "https://dev.azure.com/org/_apis/wit/attachments/g1?fileName=image.png"],
      ["att_2-b", "https://dev.azure.com/org/_apis/wit/attachments/g2?fileName=screen.png"],
    ]);
    const sent = withImageUrls(text, urls);
    expect(descriptionImageIds(sent)).toEqual([]);
    expect(sent).toContain("![image.png](https://dev.azure.com/org/_apis/wit/attachments/g1?fileName=image.png)");
    expect(sent.match(/g1\?/g)).toHaveLength(2);
    expect(sent).toContain("[not an image](/api/attachments/att_3)");
    expect(sent).toContain("![x](https://example.com/x.png)");
    // One it wasn't told about stays as it was.
    expect(withImageUrls("![a](/api/attachments/att_9)", urls)).toBe("![a](/api/attachments/att_9)");
  });

  it("writes an image's Markdown that reads back, whatever its name", () => {
    expect(storedImageMarkdown("att_1", "image.png")).toBe("![image.png](/api/attachments/att_1)");
    const odd = storedImageMarkdown("att_2", "a [weird]\nname.png");
    expect(descriptionImageIds(odd)).toEqual(["att_2"]);
    expect(storedImageMarkdown("att_3", "  ")).toBe("![image](/api/attachments/att_3)");
  });

  it("knows a stored file's address", () => {
    expect(storedFilePath("att_1")).toBe("/api/attachments/att_1");
    expect(isStoredFilePath("/api/attachments/att_1")).toBe(true);
    expect(isStoredFilePath("/api/attachments/att_1/../../meta")).toBe(false);
    expect(isStoredFilePath("https://example.com/api/attachments/att_1")).toBe(false);
  });
});
