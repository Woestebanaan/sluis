/**
 * New terminal (PLAN.md M31): what a terminal is started with, shown whole before it starts.
 * The task, what starts in it, where it runs, the files that are copied in, the secrets that go
 * in (the ones I added, and no other: listed is added) and the network; Start is my click.
 *
 * A PROTOTYPE, to look at: the choices are written out here, and Start only closes the dialog.
 */
import { FileText, X } from "lucide-react";
import { useState } from "react";
import { SAMPLE_CLUSTERS } from "@/components/terminals/sample";
import { TypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** What starts in a terminal, as Settings would name them: an image, a command, the name its program looks for a secret under, and the network. */
const PROFILES = [
  {
    name: "Claude Code",
    image: "registry.example.com/dev/node:22",
    command: 'claude "Read /sluis/task.md and start on it"',
    secret: "CLAUDE_CODE_OAUTH_TOKEN",
    network: "DNS and 160.79.104.0/23 on 443",
  },
  { name: "Qwen Code", image: "registry.example.com/dev/node:22", command: 'qwen "Read /sluis/task.md and start on it"', secret: "OPENAI_API_KEY", network: "DNS and 10.0.4.12 on 9931" },
  { name: "Shell", image: "docker.io/library/debian:13", command: "bash", secret: "none", network: "none" },
];
/** A secret that goes in: the name the program looks for it under, its name in Settings, and the tool it can change, if it can. */
interface AddedSecret {
  as: string;
  from: string;
  changes?: string;
}
/** What Add a secret adds here, to show a secret that changes a tool. */
const ANOTHER: AddedSecret = { as: "AZURE_DEVOPS_EXT_PAT", from: "ado.write", changes: "Azure DevOps" };
/** The folders I allowed under Settings, and none. */
const FOLDERS = ["~/repos/shop", "~/repos/payments", "None"];

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[5rem_1fr] items-start gap-x-3 gap-y-1">
      <Label htmlFor={htmlFor} className="pt-2 text-muted-foreground">
        {label}
      </Label>
      <div className="flex min-w-0 flex-col gap-1">{children}</div>
    </div>
  );
}

export function NewTerminalDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const profile = PROFILES[0]!;
  const cluster = SAMPLE_CLUSTERS[0]!;
  // The profile's own secrets to begin with; one I leave out is out for this start alone.
  const [secrets, setSecrets] = useState<AddedSecret[]>([{ as: profile.secret, from: "claude.subscription" }]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New terminal</DialogTitle>
          <DialogDescription>A short-lived container. It gets what&apos;s below, and nothing else of sluis.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Row label="Task">
            <div className="flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm">
              <TypeIcon system="jira" type="Bug" kind="bug" className="shrink-0" />
              <span className="shrink-0 font-mono text-xs text-muted-foreground">SHOP-18</span>
              <span className="min-w-0 flex-1 truncate">Coupon field accepts expired codes</span>
              <Button variant="ghost" size="xs" className="shrink-0 text-muted-foreground">
                <FileText />
                Show
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">As /sluis/task.md: the item, its parent, 2 links and 4 comments.</p>
          </Row>
          <Row label="Start" htmlFor="terminal-profile">
            <Select defaultValue={profile.name}>
              <SelectTrigger id="terminal-profile" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PROFILES.map((one) => (
                  <SelectItem key={one.name} value={one.name}>
                    {one.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="truncate font-mono text-xs text-muted-foreground">{profile.command}</p>
            <p className="truncate text-xs text-muted-foreground">in {profile.image}</p>
          </Row>
          <Row label="Where" htmlFor="terminal-cluster">
            <Select defaultValue={cluster.name}>
              <SelectTrigger id="terminal-cluster" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SAMPLE_CLUSTERS.map((one) => (
                  <SelectItem key={one.name} value={one.name}>
                    {one.name} <span className="text-muted-foreground">{one.namespace}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row label="Files" htmlFor="terminal-folder">
            <Select defaultValue={FOLDERS[0]!}>
              <SelectTrigger id="terminal-folder" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FOLDERS.map((folder) => (
                  <SelectItem key={folder} value={folder}>
                    {folder}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">214 files, 3.1 MB, copied to /workspace. Yours stay as they are.</p>
          </Row>
          <Row label="Secrets">
            {/* Listed is added, with no switch beside it: what isn't here isn't in the container. */}
            {secrets.length === 0 && <p className="pt-2 text-sm text-muted-foreground">None</p>}
            {secrets.map((secret) => (
              <div key={secret.as} className="flex items-center gap-2 text-sm first:pt-1">
                <span className="font-mono text-xs">{secret.as}</span>
                <span className="text-xs text-muted-foreground">from {secret.from}</span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="ml-auto text-muted-foreground"
                  aria-label={`Leave ${secret.as} out of this terminal`}
                  onClick={() => setSecrets((before) => before.filter((one) => one.as !== secret.as))}
                >
                  <X />
                </Button>
              </div>
            ))}
            {secrets
              .filter((secret) => secret.changes !== undefined)
              .map((secret) => (
                <p key={secret.as} className="text-xs text-amber-700">
                  {secret.from} changes {secret.changes}. A program in the terminal could use it without asking you.
                </p>
              ))}
            <Button
              variant="ghost"
              size="xs"
              className="self-start text-muted-foreground"
              disabled={secrets.some((secret) => secret.as === ANOTHER.as)}
              onClick={() => setSecrets((before) => [...before, ANOTHER])}
            >
              Add a secret…
            </Button>
          </Row>
          <Row label="Network">
            <p className="pt-2 text-sm">{profile.network}</p>
          </Row>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => onOpenChange(false)}>Start</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
