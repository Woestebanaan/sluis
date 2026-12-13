/**
 * New terminal (PLAN.md M31): what a terminal is started with, shown whole before it starts.
 * The task, what starts in it, where it runs, the files that are copied in, the secrets I share
 * with it (each a switch that's off until I turn it on) and the network; Start is my click.
 *
 * A PROTOTYPE, to look at: the choices are written out here, and Start only closes the dialog.
 */
import { FileText } from "lucide-react";
import { SAMPLE_CLUSTERS } from "@/components/terminals/sample";
import { TypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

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
            {/* Off until I switch it on, at every start: sluis remembers which secret, never the yes. */}
            <label className="flex items-center gap-2 pt-1.5 text-sm">
              <Switch aria-label={`Share claude.subscription as ${profile.secret}`} />
              <span className="font-mono text-xs">{profile.secret}</span>
              <span className="text-xs text-muted-foreground">from claude.subscription</span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Switch aria-label="Share ado.write as AZURE_DEVOPS_EXT_PAT" />
              <span className="font-mono text-xs">AZURE_DEVOPS_EXT_PAT</span>
              <span className="text-xs text-muted-foreground">from ado.write</span>
            </label>
            <p className="text-xs text-amber-700">ado.write changes Azure DevOps. A program in the terminal could use it without asking you.</p>
            <Button variant="ghost" size="xs" className="self-start text-muted-foreground">
              Share another…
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
