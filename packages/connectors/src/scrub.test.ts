import { describe, expect, it } from "vitest";
import { createScrubber, type ScrubOptions } from "./scrub";

const SECRET = "ATATT3xFfGF0-real-looking-token";
const options: ScrubOptions = {
  secrets: [{ label: "Jira's read token", value: SECRET }],
  replacements: [
    { from: "ACME", to: "SHOP" },
    { from: "Contoso Web", to: "Phoenix" },
    { from: "Team Rocket", to: "Team 1" },
    { from: "contoso", to: "example" },
  ],
};

/** A response as Jira would really send it, with everything sensitive in it. */
const jiraIssue = {
  id: "10001",
  key: "ACME-14",
  self: "https://acme-corp.atlassian.net/rest/api/3/issue/10001",
  fields: {
    summary: "Fix invoice for Globex Corporation",
    description: {
      type: "doc",
      version: 1,
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Secret plan" }] },
        {
          type: "paragraph",
          content: [
            { type: "mention", attrs: { id: "abc123", text: "@Jan Jansen" } },
            { type: "text", text: "see portal", marks: [{ type: "link", attrs: { href: "https://intranet.acme.com/x" } }] },
          ],
        },
      ],
    },
    status: { id: "3", name: "In Progress", statusCategory: { key: "indeterminate" }, description: "Being worked on by Jan" },
    issuetype: { name: "Story", hierarchyLevel: 0 },
    project: { key: "ACME", name: "Acme Web Shop", projectTypeKey: "software", avatarUrls: { "48x48": "https://x" } },
    assignee: {
      accountId: "5b10a2844c20165700ede21g",
      displayName: "Jan Jansen",
      emailAddress: "jan.jansen@acme-corp.com",
      avatarUrls: { "48x48": "https://secure.gravatar.com/jan" },
      active: true,
      timeZone: "Europe/Amsterdam",
    },
    labels: ["globex", "urgent"],
    created: "2026-09-01T09:00:00.000+0200",
    customfield_10020: [{ id: 37, name: "Rocket Sprint 12", state: "active", boardId: 42, goal: "Ship to Globex" }],
    customfield_10016: 5,
    issuelinks: [{ id: "20001", type: { name: "Blocks" }, outwardIssue: { key: "ACME-15", fields: { summary: "Globex follow-up", status: { name: "Open" } } } }],
  },
};

const adoItem = {
  id: 1207,
  rev: 7,
  url: "https://dev.azure.com/contoso/Contoso%20Web/_apis/wit/workItems/1207",
  fields: {
    "System.TeamProject": "Contoso Web",
    "System.WorkItemType": "User Story",
    "System.Title": "Fix invoice for Globex Corporation",
    "System.State": "Active",
    "System.Description": '<div>Call <a href="https://intranet.contoso.com" data-vss-mention="version:2.0,abc">@Jan Jansen</a> about Globex</div><img src="https://dev.azure.com/contoso/secret.png" alt="invoice">',
    "System.AssignedTo": { displayName: "Jan Jansen", uniqueName: "jan.jansen@contoso.com", id: "guid", descriptor: "aad.abc", imageUrl: "https://x", _links: { avatar: { href: "https://x" } } },
    "System.CreatedBy": { displayName: "Piet Pietersen", uniqueName: "piet@contoso.com" },
    "System.AreaPath": "Contoso Web\\Payments\\Globex",
    "System.Tags": "globex; urgent",
    "System.IterationPath": "Contoso Web\\Sprint 12",
    "Custom.CustomerName": "Globex Corporation",
    "WEF_ABC_Kanban.Column": "Dev",
    "Microsoft.VSTS.Scheduling.StoryPoints": 5,
  },
  relations: [{ rel: "System.LinkTypes.Related", url: "https://dev.azure.com/contoso/_apis/wit/workItems/1208", attributes: { comment: "Globex thing" } }],
};

describe("scrubbing a Jira response", () => {
  const scrubber = createScrubber(options);
  const out = scrubber.scrub(jiraIssue);
  const text = JSON.stringify(out);

  it("removes emails, names and account ids", () => {
    expect(text).not.toContain("jan.jansen");
    expect(text).not.toContain("Jan Jansen");
    expect(text).not.toContain("5b10a2844c20165700ede21g");
    expect(out.fields.assignee).toEqual({ displayName: "Person 1", accountId: "account-1", emailAddress: "person1@example.com" });
  });

  it("removes free text in titles, descriptions, labels and sprint goals", () => {
    expect(text).not.toContain("Globex");
    expect(text).not.toContain("Secret plan");
    expect(text).not.toContain("intranet");
    expect(text).not.toContain("Being worked on");
    expect(out.fields.summary).toBe("Scrubbed text.");
    expect(out.fields.labels).toEqual(["label-1", "label-2"]);
  });

  it("keeps the ADF structure, so converting it is still tested", () => {
    expect(out.fields.description.content[0]).toEqual({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Scrubbed text." }] });
    expect(out.fields.description.content[1]?.content?.[1]).toEqual({
      type: "text",
      text: "Scrubbed text.",
      marks: [{ type: "link", attrs: { href: "https://example.com/scrubbed" } }],
    });
  });

  it("replaces project names and site addresses, keeping keys readable", () => {
    expect(out.key).toBe("SHOP-14");
    expect(out.fields.issuelinks[0]?.outwardIssue.key).toBe("SHOP-15");
    expect(out.self).toBe("https://example.atlassian.net/rest/api/3/issue/10001");
    expect(out.fields.project).toEqual({ key: "SHOP", name: "Project", projectTypeKey: "software" });
    expect(text).not.toContain("Acme Web Shop");
    expect(text).not.toContain("acme-corp");
  });

  it("recognizes a project by where it sits, even without the usual fields", () => {
    const scrubbed = createScrubber(options).scrub({ fields: { project: { id: "1", key: "ACME", name: "Acme Web Shop" } }, location: { key: "ACME", name: "Acme (ACME)" } });
    expect(scrubbed.fields.project).toEqual({ id: "1", key: "SHOP", name: "Project" });
    expect(scrubbed.location.name).toBe("Project");
  });

  it("names sprints by id", () => {
    expect(out.fields.customfield_10020[0]?.name).toBe("Sprint 37");
    expect(text).not.toContain("Rocket");
  });

  it("keeps what the mapping needs", () => {
    expect(out.fields.status).toMatchObject({ id: "3", name: "In Progress", statusCategory: { key: "indeterminate" } });
    expect(out.fields.issuetype).toEqual({ name: "Story", hierarchyLevel: 0 });
    expect(out.fields.customfield_10016).toBe(5);
    expect(out.fields.created).toBe("2026-09-01T09:00:00.000+0200");
  });

  it("passes the leak check", () => {
    expect(scrubber.findLeaks(text)).toEqual([]);
  });
});

describe("scrubbing an Azure DevOps response", () => {
  const scrubber = createScrubber(options);
  const out = scrubber.scrub(adoItem);
  const text = JSON.stringify(out);

  it("drops every field that isn't on the allowlist, because custom fields can hold anything", () => {
    expect(out.fields).not.toHaveProperty(["Custom.CustomerName"]);
    expect(out.fields).not.toHaveProperty(["System.CreatedBy"]);
    expect(out.fields).not.toHaveProperty(["System.AreaPath"]);
    expect(text).not.toContain("Piet");
    expect(text).not.toContain("Payments");
  });

  it("keeps the fields the mapping and placements read", () => {
    expect(out.fields).toMatchObject({
      "System.TeamProject": "Phoenix",
      "System.WorkItemType": "User Story",
      "System.State": "Active",
      "System.IterationPath": "Phoenix\\Sprint 12",
      "WEF_ABC_Kanban.Column": "Dev",
      "Microsoft.VSTS.Scheduling.StoryPoints": 5,
    });
  });

  it("removes people from identities", () => {
    expect(out.fields["System.AssignedTo"]).toEqual({ displayName: "Person 1", uniqueName: "person1@example.com" });
    expect(text).not.toContain("jan.jansen");
  });

  it("keeps HTML structure and removes its words, links and mentions", () => {
    const description = out.fields["System.Description"];
    expect(description).toContain("<div>");
    expect(description).toContain('href="https://example.com/scrubbed"');
    expect(description).toContain('src="https://example.com/scrubbed"');
    expect(description).toContain('data-vss-mention=""');
    expect(description).not.toContain("invoice");
    expect(description).not.toContain("Globex");
    expect(description).not.toContain("Jan");
  });

  it("leaves no text outside the tags either, and no attribute it doesn't need", () => {
    const scrubbed = createScrubber(options).scrub({
      "System.Description": 'Before any tag <span style="color: red" class="Globex" data-owner="Jan">inside</span> after the last tag',
    });
    expect(scrubbed["System.Description"]).toBe("Scrubbed text.<span>Scrubbed text.</span>Scrubbed text.");
  });

  it("scrubs a description saved as Markdown, which may have no tags at all", () => {
    const scrubbed = createScrubber(options).scrub({ "System.Description": "## Call Globex\n\nAbout **the invoice**" });
    expect(scrubbed["System.Description"]).toBe("Scrubbed text.");
  });

  it("replaces where a hyperlink or attachment points, and keeps work item links", () => {
    const scrubbed = createScrubber(options).scrub({
      relations: [
        { rel: "Hyperlink", url: "https://intranet.contoso.com/globex", attributes: { comment: "Globex wiki" } },
        { rel: "AttachedFile", url: "https://dev.azure.com/contoso/_apis/wit/attachments/1", attributes: { name: "globex-invoice.pdf", resourceSize: 12 } },
        { rel: "ArtifactLink", url: "vstfs:///Git/Commit/abc", attributes: { name: "Fixed in Commit" } },
        { rel: "System.LinkTypes.Related", url: "https://dev.azure.com/contoso/_apis/wit/workItems/5", attributes: { isLocked: false, name: "Related" } },
      ],
    });
    expect(scrubbed.relations).toEqual([
      { rel: "Hyperlink", url: "https://example.com/scrubbed", attributes: { comment: "Scrubbed text." } },
      { rel: "AttachedFile", url: "https://example.com/scrubbed" },
      { rel: "ArtifactLink", url: "https://example.com/scrubbed" },
      { rel: "System.LinkTypes.Related", url: "https://dev.azure.com/example/_apis/wit/workItems/5", attributes: { isLocked: false, name: "Related" } },
    ]);
  });

  it("replaces tags, comments, project and organization names, including URL-encoded ones", () => {
    expect(out.fields["System.Tags"]).toBe("label-1; label-2");
    expect(out.relations[0]?.attributes.comment).toBe("Scrubbed text.");
    expect(out.url).toBe("https://dev.azure.com/example/Phoenix/_apis/wit/workItems/1207");
    expect(out.relations[0]?.url).toBe("https://dev.azure.com/example/_apis/wit/workItems/1208");
  });

  it("passes the leak check", () => {
    expect(scrubber.findLeaks(text)).toEqual([]);
  });
});

describe("the whole recording", () => {
  it("replaces a name in an early string even if the person only shows up later", () => {
    const scrubber = createScrubber(options);
    const out = scrubber.scrub([{ note: "Assigned by Jan Jansen" }, { assignee: { accountId: "x", displayName: "Jan Jansen" } }]);
    expect(JSON.stringify(out)).not.toContain("Jan Jansen");
  });

  it("gives the same person the same alias everywhere", () => {
    const scrubber = createScrubber(options);
    const person = { accountId: "x", displayName: "Jan Jansen", emailAddress: "jan@acme-corp.com" };
    const [a, b] = scrubber.scrub([{ assignee: person }, { assignee: person }]);
    expect(a).toEqual(b);
  });

  it("scrubs emails in any string, and request bodies too", () => {
    const scrubber = createScrubber(options);
    const out = scrubber.scrub({ body: { jql: 'project = "ACME" AND reporter = "jan@acme-corp.com"' } });
    expect(out.body.jql).toMatch(/^project = "SHOP" AND reporter = "person\d+@example\.com"$/);
  });

  it("removes a token wherever it appears", () => {
    const scrubber = createScrubber(options);
    const out = scrubber.scrub({ echoed: `Bearer ${SECRET}` });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out.echoed).toBe("Bearer scrubbed-secret");
  });

  it("doesn't replace part of a word", () => {
    const scrubber = createScrubber(options);
    expect(scrubber.scrub({ name: "ACMEX and ACME-1" }).name).toBe("ACMEX and SHOP-1");
  });

  it("replaces the cloud id in a gateway address", () => {
    const scrubber = createScrubber(options);
    const out = scrubber.scrub({ self: "https://api.atlassian.com/ex/jira/a436116f-02ce-4520-8fbb-7301462a1674/rest/api/3/issue/1" });
    expect(out.self).toBe("https://api.atlassian.com/ex/jira/00000000-0000-0000-0000-000000000000/rest/api/3/issue/1");
  });
});

describe("scrubbing a project's own fields", () => {
  const createScreen = {
    fields: [
      {
        fieldId: "customfield_10050",
        key: "customfield_10050",
        name: "Team Acme Bank",
        required: false,
        schema: { type: "option", custom: "com.atlassian.jira.plugin.system.customfieldtypes:select", customId: 10050 },
        operations: ["set"],
        allowedValues: [{ self: "https://acme-corp.atlassian.net/rest/api/3/customFieldOption/10300", id: "10300", value: "Acme Bank" }, { id: "10301", value: "Globex" }],
        defaultValue: { id: "10300", value: "Acme Bank" },
        autoCompleteUrl: "https://acme-corp.atlassian.net/rest/api/3/customFieldOption/search",
      },
      { fieldId: "components", key: "components", name: "Components", schema: { type: "array", items: "component", system: "components" }, allowedValues: [{ id: "10100", name: "Acme portal" }] },
    ],
  };

  it("keeps a Jira field's id, its shape and what may be done with it, and puts stand-ins for a custom field's name and every value offered", () => {
    const out = createScrubber(options).scrub(createScreen);
    expect(out.fields[0]).toEqual({
      fieldId: "customfield_10050",
      key: "customfield_10050",
      name: "Field 1",
      required: false,
      schema: { type: "option", custom: "com.atlassian.jira.plugin.system.customfieldtypes:select", customId: 10050 },
      operations: ["set"],
      allowedValues: [{ id: "10300", value: "Option 1" }, { id: "10301", value: "Option 2" }],
    });
    // Jira's own field keeps its name; what it offers was named by people.
    expect(out.fields[1]).toMatchObject({ name: "Components", allowedValues: [{ id: "10100", name: "Option 1" }] });
  });

  it("gives an organization's Azure DevOps field the same stand-in in every list, so they still join, and drops its help text", () => {
    const scrubber = createScrubber(options);
    const out = scrubber.scrub({
      org: { value: [{ referenceName: "Custom.AcmeBankTeam", name: "Acme Bank team", type: "picklistString", readOnly: false, isIdentity: false, url: "https://dev.azure.com/contoso/_apis/wit/fields/Custom.AcmeBankTeam" }] },
      type: {
        value: [
          { referenceName: "Custom.AcmeBankTeam", name: "Acme Bank team", alwaysRequired: true, helpText: "Ask Jan which team", allowedValues: ["Payments", "Cards"] },
          { referenceName: "Microsoft.VSTS.Common.Severity", name: "Severity", alwaysRequired: false, allowedValues: ["1 - Critical"] },
          { referenceName: "Custom.Reviewer", name: "Reviewer", alwaysRequired: false, allowedValues: [{ displayName: "Jan Jansen", uniqueName: "jan@contoso.com", id: "c3b1" }] },
        ],
      },
    });
    expect(out.org.value[0]).toEqual({ referenceName: "Custom.Field1", name: "Field 1", type: "picklistString", readOnly: false, isIdentity: false });
    expect(out.type.value[0]).toEqual({ referenceName: "Custom.Field1", name: "Field 1", alwaysRequired: true, allowedValues: ["Option 1", "Option 2"] });
    expect(out.type.value[1]).toMatchObject({ referenceName: "Microsoft.VSTS.Common.Severity", name: "Severity", allowedValues: ["Option 1"] });
    expect(out.type.value[2]?.allowedValues).toEqual([{ displayName: "Person 1", uniqueName: "person1@example.com" }]);
    expect(JSON.stringify(out)).not.toMatch(/Acme|Jan|Payments|contoso/);
    expect(scrubber.findLeaks(JSON.stringify(out))).toEqual([]);
  });

  it("catches an organization's field name left behind", () => {
    const scrubber = createScrubber(options);
    scrubber.scrub({ value: [{ referenceName: "Custom.AcmeBankTeam", name: "x", usage: "workItem" }] });
    expect(scrubber.findLeaks('{"x":"Custom.AcmeBankTeam"}')).toEqual(["a field's own name"]);
  });
});

describe("the leak check", () => {
  const scrubber = createScrubber(options);
  scrubber.scrub({ assignee: { accountId: "x", displayName: "Jan Jansen" } });

  it.each([
    ["a token", `{"x":"${SECRET}"}`, "Jira's read token"],
    ["an email", '{"x":"someone@real-company.com"}', "an email address"],
    ["a person's name", '{"x":"by Jan Jansen today"}', "a person's name"],
    ["a project name", '{"x":"ACME-12"}', "a project, team or organization name"],
    ["a URL-encoded project name", '{"x":"/Contoso%20Web/_apis"}', "a project, team or organization name"],
    ["a site address", '{"x":"https://acme-corp.atlassian.net"}', "the Jira site address"],
  ])("catches %s", (_, text, label) => {
    expect(scrubber.findLeaks(text)).toEqual([label]);
  });

  it("never reports the value itself", () => {
    const leaks = scrubber.findLeaks(`{"x":"${SECRET}","y":"someone@real-company.com"}`).join(" ");
    expect(leaks).not.toContain(SECRET);
    expect(leaks).not.toContain("someone@");
  });

  it("allows what scrubbing leaves behind", () => {
    expect(scrubber.findLeaks('{"a":"person1@example.com","b":"https://example.atlassian.net/x","c":"Person 1"}')).toEqual([]);
  });
});
