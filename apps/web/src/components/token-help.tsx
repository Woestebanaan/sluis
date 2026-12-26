/**
 * How to get each tool's tokens, step by step, at their rows under Settings, Connections
 * (PLAN.md milestones 24 and 34): what the token is in one line, and behind "How to get it" the
 * tool's own page for it, what to tick there, and what else it needs. It takes the place of the
 * setting's description on the page alone. settings.jsonc keeps that: there the line names a
 * secret, and has to say that the token itself never goes in the file.
 *
 * The steps and the scopes are the README's (steps 3, 4, 11 and 21): change both together.
 */
import { linesOf, type Source } from "@planner/core";
import { ExternalLink } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { useSettings } from "@/lib/queries";
import { valuesOf } from "@/lib/setting-rows";

export interface TokenHelp {
  /** What the token is, in a line or two that always show. */
  what: string;
  /** The steps, for the connection the token is of, by its name: they link to that connection's own site. */
  Steps: ComponentType<{ connection: string }>;
}

/** Opens in my browser, also from the desktop app's window. */
function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-foreground underline underline-offset-2">
      {children}
      <ExternalLink className="size-3 shrink-0" aria-hidden />
    </a>
  );
}

/** What a button, a box or a page is called in the tool. */
const Named = ({ children }: { children: ReactNode }) => <span className="font-medium text-foreground">{children}</span>;

const Scope = ({ children }: { children: string }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">{children}</code>;

function Steps({ children }: { children: ReactNode }) {
  return <ol className="mt-2 mb-1.5 flex max-w-2xl list-decimal flex-col gap-1.5 pl-5">{children}</ol>;
}

const PASTE = "Copy it, since it's shown only once, and paste it in below with the day it runs out.";

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

function GithubSteps() {
  return (
    <Steps>
      <li>
        Open <Out href="https://github.com/settings/tokens/new?description=sluis-read&scopes=read:project">a new classic token</Out> on GitHub. It's under your picture, <Named>Settings</Named>, <Named>Developer settings</Named>,{" "}
        <Named>Personal access tokens</Named>, <Named>Tokens (classic)</Named>. A fine-grained token can't read a personal account's Project.
      </li>
      <li>
        Name it, such as sluis-read, and choose when it expires.
      </li>
      <li>
        Tick <Scope>read:project</Scope>. If an organization owns the Project, tick <Scope>read:org</Scope> too.
      </li>
      <li>
        If a repository in the Project is private, also tick <Scope>repo</Scope>. GitHub has nothing smaller for that: the token could then change your repositories too, though sluis only reads with it.
      </li>
      <li>
        Select <Named>Generate token</Named>. {PASTE}
      </li>
      <li>If the organization uses SAML single sign-on, authorize the token for it on GitHub.</li>
    </Steps>
  );
}

/** The token a change goes to GitHub with: it edits issues, which takes `repo`, and a Project's fields, which takes `project`. */
function GithubWriteSteps() {
  return (
    <Steps>
      <li>
        Open <Out href="https://github.com/settings/tokens/new?description=sluis-write&scopes=repo,project">a new classic token</Out> on GitHub, where the read token was made: <Named>Developer settings</Named>,{" "}
        <Named>Personal access tokens</Named>, <Named>Tokens (classic)</Named>.
      </li>
      <li>Name it, such as sluis-write, and choose when it expires.</li>
      <li>
        Tick <Scope>project</Scope>, which changes a Project's fields such as Status, and <Scope>repo</Scope>, which changes issues. If every repository in the Project is public, <Scope>public_repo</Scope> under it is enough. If an
        organization owns the Project, tick <Scope>read:org</Scope> too.
      </li>
      <li>
        GitHub has nothing smaller for a classic token: this one can change everything in those repositories, code included. sluis sends it only when you save, drag, create or apply.
      </li>
      <li>
        Select <Named>Generate token</Named>. {PASTE}
      </li>
      <li>If the organization uses SAML single sign-on, authorize the token for it on GitHub.</li>
    </Steps>
  );
}

// ---------------------------------------------------------------------------
// Jira
// ---------------------------------------------------------------------------

const JIRA_READ = ["read:jira-work", "read:jira-user", "read:board-scope:jira-software", "read:board-scope.admin:jira-software", "read:sprint:jira-software", "read:project:jira", "read:issue-details:jira"];
const JIRA_WRITE = ["read:jira-work", "read:jira-user", "write:jira-work", "write:issue:jira-software"];
const GATEWAY = "https://api.atlassian.com/ex/jira/";

/** Where a Jira site says its cloud id, when the address is the site's own. */
function cloudIdPage(address: string | undefined): string | undefined {
  if (!address || !URL.canParse(address)) return undefined;
  const { protocol, hostname, origin } = new URL(address);
  return protocol === "https:" && hostname.endsWith(".atlassian.net") ? `${origin}/_edge/tenant_info` : undefined;
}

function JiraSteps({ connection, name, scopes }: { connection: string; name: string; scopes: readonly string[] }) {
  const { address } = linesOf(valuesOf(useSettings().data), { name: connection, tool: "jira" });
  const cloudId = cloudIdPage(address);
  return (
    <Steps>
      <li>
        Open <Out href="https://id.atlassian.com/manage-profile/security/api-tokens">your API tokens</Out> at Atlassian, signed in as the account whose email is above.
      </li>
      <li>
        Select <Named>Create API token with scopes</Named>. The plain one can do everything your account can.
      </li>
      <li>
        Name it, such as {name}, choose when it expires, at most a year from now, and select the app <Named>Jira</Named>.
      </li>
      <li>
        Select these scopes:
        <span className="mt-1 flex flex-wrap gap-1">
          {scopes.map((scope) => (
            <Scope key={scope}>{scope}</Scope>
          ))}
        </span>
      </li>
      <li>
        Select <Named>Create</Named>. {PASTE}
      </li>
      {/* Done already when the address is the gateway's. */}
      {!address?.startsWith(GATEWAY) && (
        <li>
          Change Jira's address, above, to <Scope>{`${GATEWAY}<cloudId>`}</Scope>: a token with scopes only works there. Your cloud id is at{" "}
          {cloudId ? <Out href={cloudId}>{cloudId.replace("https://", "")}</Out> : <Scope>{"https://<your-site>.atlassian.net/_edge/tenant_info"}</Scope>}.
        </li>
      )}
    </Steps>
  );
}

// ---------------------------------------------------------------------------
// Azure DevOps
// ---------------------------------------------------------------------------

function AzureDevOpsSteps({ connection, name, children }: { connection: string; name: string; children: ReactNode }) {
  const { organization } = linesOf(valuesOf(useSettings().data), { name: connection, tool: "azure-devops" });
  return (
    <Steps>
      <li>
        Open {organization ? <Out href={`https://dev.azure.com/${encodeURIComponent(organization)}/_usersSettings/tokens`}>your personal access tokens</Out> : "your personal access tokens"} in Azure DevOps. They're under{" "}
        <Named>User settings</Named>, beside your picture, <Named>Personal access tokens</Named>.
      </li>
      <li>
        Select <Named>New Token</Named> and name it, such as {name}. Pick your one organization, not all accessible ones, and choose when it expires.
      </li>
      <li>{children}</li>
      <li>
        Select <Named>Create</Named>. {PASTE}
      </li>
    </Steps>
  );
}

// ---------------------------------------------------------------------------

/** Each tool's tokens, by the line of its connection that names one. */
export const TOKEN_HELP: Record<Source, Readonly<Record<string, TokenHelp>>> = {
  github: {
    readToken: { what: "A classic GitHub token that can read your Projects.", Steps: GithubSteps },
    writeToken: { what: "A second GitHub token, for the changes you make here. Without one, GitHub's items are read-only in sluis.", Steps: GithubWriteSteps },
  },
  jira: {
    readToken: { what: "A Jira API token with scopes that can only read.", Steps: ({ connection }) => <JiraSteps connection={connection} name="sluis-read" scopes={JIRA_READ} /> },
    writeToken: {
      what: "A second Jira API token, for the changes you make here. Without one, Jira's items are read-only in sluis.",
      Steps: ({ connection }) => <JiraSteps connection={connection} name="sluis-write" scopes={JIRA_WRITE} />,
    },
  },
  "azure-devops": {
    readToken: {
      what: "An Azure DevOps personal access token that can only read.",
      Steps: ({ connection }) => (
        <AzureDevOpsSteps connection={connection} name="sluis-read">
          Under <Named>Scopes</Named>, choose <Named>Custom defined</Named> and tick only <Named>Work Items: Read</Named> and <Named>Project and Team: Read</Named>. <Named>Show all scopes</Named> brings up the second.
        </AzureDevOpsSteps>
      ),
    },
    writeToken: {
      what: "A second Azure DevOps token, for the changes you make here. Without one, Azure DevOps's items are read-only in sluis.",
      Steps: ({ connection }) => (
        <AzureDevOpsSteps connection={connection} name="sluis-write">
          Under <Named>Scopes</Named>, choose <Named>Custom defined</Named> and tick only <Named>Work Items: Read &amp; write</Named>.
        </AzureDevOpsSteps>
      ),
    },
  },
};
