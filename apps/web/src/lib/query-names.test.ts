/** The connections the query line reads `connection = …` with (query-names.ts; PLAN.md M40). */
import type { Meta } from "@planner/core";
import { describe, expect, it } from "vitest";
import { connectionNames } from "./query-names";

const project = (source: "jira" | "azure-devops", connection: string, key: string) => ({ source, connection, key, types: [], lastPollAt: null, lastFullAt: null, lastError: null }) as Meta["projects"][number];
const connection = (name: string, tool: "jira" | "azure-devops", title: string) => ({ name, tool, title, writable: true, tokenExpiry: null });

describe("the connections the query line knows", () => {
  it("are the ones that have projects, in the order those are read in, then the ones nothing was read through yet, each with what it's called", () => {
    const meta = {
      projects: [project("azure-devops", "azureDevOps", "Phoenix"), project("jira", "work", "SHOP"), project("jira", "work", "OPS")],
      connections: [connection("jira", "jira", "Jira"), connection("work", "jira", "Work"), connection("azureDevOps", "azure-devops", "Azure DevOps")],
    };
    expect(connectionNames(meta)).toEqual([
      { name: "azureDevOps", tool: "azure-devops", title: "Azure DevOps" },
      { name: "work", tool: "jira", title: "Work" },
      { name: "jira", tool: "jira", title: "Jira" },
    ]);
  });

  it("keep one the settings no longer have, by its name alone", () => {
    expect(connectionNames({ projects: [project("jira", "old", "SHOP")], connections: [] })).toEqual([{ name: "old", tool: "jira", title: undefined }]);
  });
});
