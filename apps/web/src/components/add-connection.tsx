/**
 * Adding a connection (PLAN.md M40): New connection, the last row of Connections' list
 * (connection-settings.tsx), which is always there, in place of a button and a dialog
 * (2026-12-28). It asks one thing, which tool the connection is of, and picking one makes it:
 * its `tool` line is written, as any change on this page is, and it's in the list above this
 * row, unfolded to its rows to fill in. Nothing is read from it before that, and adding it
 * changes nothing in Jira, Azure DevOps or GitHub.
 *
 * Its name, which is fixed and goes into its items' ids, is made for it (core's
 * nameForConnection); what it's called in the app is its "shown as" row, which can change. Every
 * tool is offered, also one that has a connection already: several of a tool are read side by
 * side. The start page's "Connect …" makes one the same way (useAddConnection).
 */
import { nameForConnection, SOURCE_LABELS, type Source } from "@planner/core";
import { Plus } from "lucide-react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/format";
import { useChangeSettings, useSecrets, useSettings } from "@/lib/queries";
import { configuredConnections } from "@/lib/setting-rows";
import { TOOLS_IN_SETTINGS } from "@/lib/tools-in-settings";

/** Makes a connection of a tool, and says the name it gets at once. Not ready until the settings and the secrets' names are read: the name follows from both. */
export function useAddConnection() {
  const view = useSettings().data;
  const secrets = useSecrets().data?.secrets;
  const change = useChangeSettings();
  const add = (tool: Source, after?: { onSuccess: (name: string) => void; onError: () => void }): string | undefined => {
    if (!view || !secrets || change.isPending) return undefined;
    const name = nameForConnection(tool, configuredConnections(view), secrets.filter((secret) => secret.saved).map((secret) => secret.name));
    change.mutate({ set: { [`connections.${name}.tool`]: tool } }, after && { onSuccess: () => after.onSuccess(name), onError: after.onError });
    return name;
  };
  return { add, ready: view !== undefined && secrets !== undefined, change };
}

/** New connection, the list's last row. `onAdding` has the connection's name before it's there, so the list can keep its place for it. */
export function NewConnectionRow({ onAdding }: { onAdding: (name: string) => void }) {
  const { add, ready, change } = useAddConnection();
  const picked = change.isPending ? Object.values(change.variables.set ?? {})[0] : undefined;
  return (
    <li aria-label="New connection" className="flex flex-col gap-2 py-2.5 pr-4 pl-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-40 flex-1 items-center gap-2">
          <Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-medium">New connection</span>
            <span className="text-xs text-muted-foreground">Pick its tool to add it</span>
          </div>
        </div>
        <div role="group" aria-label="Add a connection of" className="flex flex-wrap items-center gap-1.5">
          {TOOLS_IN_SETTINGS.map((tool) => (
            <Button
              key={tool}
              type="button"
              size="sm"
              variant="outline"
              disabled={!ready || change.isPending}
              onClick={() => {
                const name = add(tool);
                if (name !== undefined) onAdding(name);
              }}
            >
              {picked === tool ? "Adding…" : SOURCE_LABELS[tool]}
            </Button>
          ))}
        </div>
      </div>
      <Problem text={change.isError ? errorMessage(change.error) : null} />
    </li>
  );
}
