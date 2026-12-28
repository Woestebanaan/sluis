import type { UseQueryResult } from "@tanstack/react-query";
import { Check, NotebookPen } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import { Decided, ProposalBlock, ProposalButtons, ProposalCard, ProposalFrame } from "./proposal-card";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("a proposal's card", () => {
  it("is a section by its name, with what's proposed, the agent's reason, what went wrong and the buttons, in that order", () => {
    const html = renderToStaticMarkup(
      <ProposalFrame
        label="Add to Title's memory"
        icon={NotebookPen}
        heading="Add to Title's memory"
        reason="You said so."
        failed={new Error("Couldn't save it. Try again.")}
        footer={
          <ProposalButtons says="Nothing changes until you save it.">
            <button type="button">Save</button>
          </ProposalButtons>
        }
      >
        <ProposalBlock label="New" text="Titles are in Dutch." className="max-h-48" />
      </ProposalFrame>,
    );
    expect(html).toMatch(/^<section aria-label="Add to Title&#x27;s memory"/);
    expect(html).toContain('<p role="alert"');
    expect(text(html)).toBe("Add to Title's memory New Titles are in Dutch. The agent's reason: You said so. Couldn't save it. Try again. Save Nothing changes until you save it.");
  });

  it("leaves out a reason the agent didn't give, strikes through what goes, and says how it was decided", () => {
    const html = renderToStaticMarkup(
      <ProposalFrame label="x" icon={NotebookPen} heading="x" reason={null} failed={null} footer={<Decided icon={Check} at={undefined}>Saved</Decided>}>
        <ProposalBlock label="It has now" text="Old." gone className="max-h-48" />
      </ProposalFrame>,
    );
    expect(html).not.toContain("The agent's reason");
    expect(html).not.toContain('role="alert"');
    expect(html).toContain("line-through");
    expect(html).toMatch(/<p role="status"[^>]*>.*Saved<\/p>/);
  });
});

describe("a proposal read by its id", () => {
  const read = (query: Partial<UseQueryResult<string>>) =>
    renderToStaticMarkup(
      <ProposalCard query={query as UseQueryResult<string>} gone="It isn't kept anymore." unread="Couldn't read it.">
        {(proposal) => <b>{proposal}</b>}
      </ProposalCard>,
    );

  it("shows nothing while it loads, and the proposal once it's read", () => {
    expect(read({ isPending: true })).toBe("");
    expect(read({ isPending: false, isError: false, data: "proposed" })).toBe("<b>proposed</b>");
  });

  it("says it isn't kept anymore when the api has none, and otherwise what went wrong", () => {
    expect(text(read({ isPending: false, isError: true, error: new ApiError("Not found", 404) }))).toBe("It isn't kept anymore.");
    expect(text(read({ isPending: false, isError: true, error: new ApiError("The api didn't answer. Try again.", 0) }))).toBe("The api didn't answer. Try again.");
  });
});
