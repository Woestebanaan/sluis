/**
 * "This is me", a connection's row on the Settings page (PLAN.md milestones 24 and 28): who I
 * am in a tool, for my own choice in the Assignee filter, the agent's "me" and what I'm
 * notified about. The sync asks the tool whose read token it is, so usually there's nothing to
 * do: that person counts while the setting has no line of its own. The list is for a token that isn't my own, and holds the
 * people the sync has seen in this tool, so it fills once the connection has been read. A
 * choice is saved as it's made, and "the read token's owner" takes the line out again. It
 * changes nothing in the tool.
 */
import { SOURCE_LABELS, type SettingId, type Source } from "@planner/core";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { SettingControlProps } from "@/components/setting-row";
import { useMeta, useSetting } from "@/lib/queries";

/** Each tool's "this is me" setting, and the tool it's about. */
const ME_TOOL = { "connections.jira.me": "jira", "connections.azureDevOps.me": "azure-devops", "connections.github.me": "github" } as const satisfies Partial<Record<SettingId, Source>>;
type MeSetting = keyof typeof ME_TOOL;
const isMeSetting = (id: string): id is MeSetting => Object.hasOwn(ME_TOOL, id);

/** In the list, "whoever the read token belongs to" rather than a person. */
const TOKEN_OWNER = "token-owner";

export function MeControl({ id, controlId, describedBy, invalid, pending, save, reset }: SettingControlProps) {
  const setting: MeSetting = isMeSetting(id) ? id : "connections.jira.me";
  const tool = ME_TOOL[setting];
  const state = useSetting(setting);
  const everyone = useMeta().data?.people ?? [];
  const people = everyone.filter((person) => person.tools.includes(tool)).sort((a, b) => a.name.localeCompare(b.name));
  const nameOf = (person: string | undefined) => (person ? (everyone.find((one) => one.id === person)?.name ?? person) : null);
  // Whom I chose is the file's line; whom sluis found is what counts without it.
  const chosen = state.from === "file" ? state.value : undefined;
  const owner = nameOf(state.withoutFile);
  const nothingYet = people.length === 0 && !owner && !chosen;
  const hint = nothingYet
    ? "Fills in once this connection has been read: the first sync finds whose read token it is, and the people to pick from."
    : chosen
      ? `You picked this yourself.${owner ? ` The read token belongs to ${owner}.` : ""} It decides which items are yours in the Assignee filter, who "me" is for the agent, and what you're notified about.`
      : owner
        ? `Found from the read token. It decides which items are yours in the Assignee filter, who "me" is for the agent, and what you're notified about. Pick someone else if the token isn't your own.`
        : `${SOURCE_LABELS[tool]} didn't say whose read token this is. Pick yourself, so the Assignee filter, the agent's "me" and your notifications know who you are.`;

  return (
    <div className="flex flex-col gap-1.5">
      <Select
        value={chosen ?? TOKEN_OWNER}
        disabled={nothingYet || pending !== undefined}
        onValueChange={(value) => {
          if (value === (chosen ?? TOKEN_OWNER)) return;
          if (value === TOKEN_OWNER) reset();
          else save(value);
        }}
      >
        <SelectTrigger id={controlId} aria-describedby={describedBy} aria-invalid={invalid ? true : undefined} className="w-full sm:w-80">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={TOKEN_OWNER}>{owner ? `${owner} (the read token's owner)` : "The read token's owner (not found yet)"}</SelectItem>
          {people.length > 0 && <SelectSeparator />}
          {people.map((person) => (
            <SelectItem key={person.id} value={person.id}>
              {person.name}
            </SelectItem>
          ))}
          {/* Whom I picked, when the sync no longer lists them in this tool: still shown, so the choice can be seen and changed. */}
          {chosen && !people.some((person) => person.id === chosen) && <SelectItem value={chosen}>{nameOf(chosen)}</SelectItem>}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
