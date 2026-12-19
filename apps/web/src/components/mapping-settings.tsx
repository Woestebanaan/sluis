/**
 * The mapping on the settings page (PLAN.md milestone 25's "after it", and milestone 28; core's
 * mapping.ts): for each connected tool, which of its fields hold story points, the sprint and
 * the dates, which type names count as which kind, and which boards are read. Each is a
 * setting, a row that saves on its own change (setting-row.tsx), most with a control of their
 * own (mapping-controls.tsx).
 *
 * The worker looks in a tool before its first read and again at each full sync, so most rows
 * are filled in by what it found, and the page has what the tool offers to pick from. What I
 * set here is what counts; Reset goes back to what was found. A change changes nothing in Jira
 * or Azure DevOps; it starts a full sync, since every item is read differently with another
 * mapping.
 */
import { connectedTools, mappingOf, SOURCE_LABELS, SOURCE_SLOT, type Source } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Problem } from "@/components/item-actions";
import { Setting } from "@/components/setting";
import { SettingsPart } from "@/components/settings-part";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { dateTime, errorMessage } from "@/lib/format";
import { queryKeys, useSettings } from "@/lib/queries";
import { mappingSettings, valuesOf } from "@/lib/setting-rows";

function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border bg-muted/50 p-3 text-sm">{children}</p>;
}

/** When the worker last looked in the tool, what it couldn't read then, and a way to have it look now. */
function Looked({ tool, at, problems, missing }: { tool: Source; at: string | undefined; problems: string[]; missing: boolean }) {
  const client = useQueryClient();
  const name = SOURCE_LABELS[tool];
  const look = useMutation({
    mutationFn: () => api.runJob("full"),
    onSettled: () => void client.invalidateQueries({ queryKey: queryKeys.jobs }),
  });
  return (
    <div className="flex flex-col gap-2">
      {missing && (
        <Note>
          {!at
            ? `sluis hasn't looked in ${name} yet. It does before the first read, which starts by itself once ${name} has a read token; then these are filled in.`
            : problems.length > 0
              ? `sluis looked in ${name} and couldn't read what it needs, so nothing is read from it yet. Fix what's below and select Look again, or fill these in yourself.`
              : `sluis looked in ${name} and couldn't settle these by itself, so nothing is read from it yet. Fill them in below.`}
        </Note>
      )}
      {problems.map((problem) => (
        <Problem key={problem} text={problem} />
      ))}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>{at ? `What ${name} offers here is as sluis found it on ${dateTime(at)}.` : `Nothing was found in ${name} yet.`}</span>
        <Button type="button" variant="outline" size="sm" className="h-7" disabled={look.isPending} title={"Starts the full sync, which looks in the tools first"} onClick={() => look.mutate()}>
          <RefreshCw />
          Look again
        </Button>
        {look.isSuccess && <span role="status">The full sync was started. This page follows when it has looked.</span>}
      </div>
      {look.isError && <Problem text={errorMessage(look.error)} />}
    </div>
  );
}

/** A tool's part of the section: its settings' ids name it as they name the tool. */
const PART = SOURCE_SLOT;

/** A tool's rows in its box, as the connections have theirs. */
function ToolBox({ tool, inUse, children }: { tool: Source; inUse: boolean; children: ReactNode }) {
  return (
    <SettingsPart section="mapping" part={PART[tool]} name={`${SOURCE_LABELS[tool]} mapping`} badge={<Badge variant={inUse ? "secondary" : "outline"}>{inUse ? "In use" : "Not filled in"}</Badge>}>
      {children}
    </SettingsPart>
  );
}

const JIRA = mappingSettings("jira");
const AZURE_DEVOPS = mappingSettings("azureDevOps");
const GITHUB = mappingSettings("github");

export function MappingSettings() {
  const settings = useSettings();
  const view = settings.data;
  if (!view) {
    if (settings.isError) return <Problem text={errorMessage(settings.error, "Couldn't read the mapping.")} />;
    return <Skeleton className="h-72" aria-label="Loading the mapping" />;
  }
  const values = valuesOf(view);
  const connected = connectedTools(values);
  // A tool's part is in use once the fields it can't do without are known, found or set.
  const mapping = mappingOf(values);
  const found = view.mappingFound;
  return (
    <div className="flex flex-col gap-6">
      {view.sampleData && <Note>This sluis runs on sample data, which has a mapping of its own. What you set here is kept, and used once it runs on your own tools.</Note>}
      {!connected.jira && !connected.azureDevOps && !connected.github && <Note>Nothing is connected yet. Connect Jira, Azure DevOps or GitHub under Connections first: sluis then looks in it for these fields and fills them in.</Note>}
      {connected.azureDevOps && (
        <ToolBox tool="azure-devops" inUse={mapping.azureDevOps !== undefined}>
          <Looked tool="azure-devops" at={found.azureDevOps?.at} problems={found.azureDevOps?.problems ?? []} missing={!mapping.azureDevOps} />
          {AZURE_DEVOPS.map((id) => (
            <Setting key={id} id={id} />
          ))}
        </ToolBox>
      )}
      {connected.github && (
        <ToolBox tool="github" inUse={mapping.github !== undefined}>
          <Looked tool="github" at={found.github?.at} problems={found.github?.problems ?? []} missing={false} />
          {GITHUB.map((id) => (
            <Setting key={id} id={id} />
          ))}
        </ToolBox>
      )}
      {connected.jira && (
        <ToolBox tool="jira" inUse={mapping.jira !== undefined}>
          <Looked tool="jira" at={found.jira?.at} problems={found.jira?.problems ?? []} missing={!mapping.jira} />
          {JIRA.map((id) => (
            <Setting key={id} id={id} />
          ))}
        </ToolBox>
      )}
    </div>
  );
}
