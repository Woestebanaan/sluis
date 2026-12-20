/**
 * Things worth interrupting for: nothing connected yet, a token about to expire, a project that stopped syncing.
 * Each can be closed for now. That's only remembered until the page reloads, so a problem
 * that's still there shows again, and so does one whose message changes in the meantime.
 */
import { connectedTools, expiringTokens, SOURCE_LABELS, type ExpiringToken } from "@planner/core";
import { useLocation } from "@tanstack/react-router";
import { AlertTriangle, X } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useMeta, useSettings } from "@/lib/queries";
import { valuesOf } from "@/lib/setting-rows";

function tokenMessage({ tool, date, daysLeft }: ExpiringToken): string {
  const name = SOURCE_LABELS[tool];
  if (daysLeft < 0) return `The ${name} token expired on ${date}. Syncing from ${name} has stopped: create a new token, and save it in Settings.`;
  if (daysLeft === 0) return `The ${name} token expires today. Create a new one and save it in Settings to keep syncing from ${name}.`;
  return `The ${name} token expires in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}, on ${date}. Create a new one before then, and save it in Settings.`;
}

interface Banner {
  message: string;
  destructive: boolean;
}

export function StatusBanners() {
  const { data: meta } = useMeta();
  const { data: settings } = useSettings();
  // Messages closed since the page loaded. Keyed by the words, so a changed message shows again.
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  // The start page says how to connect by itself.
  const onStart = useLocation().pathname === "/";
  if (!meta) return null;

  // A new installation: nothing to show until a tool is connected, which is done on the settings page (PLAN.md milestone 24).
  const connected = connectedTools(valuesOf(settings));
  const nothingConnected = settings !== undefined && !settings.sampleData && !connected.jira && !connected.azureDevOps && !connected.github;
  const banners: Banner[] = [
    ...(nothingConnected && !onStart ? [{ message: "Nothing is connected yet, so there's no work to show. Connect Jira, Azure DevOps or GitHub in Settings, at the bottom of the menu.", destructive: false }] : []),
    ...expiringTokens(meta.tokenExpiry, new Date()).map((token) => ({ message: tokenMessage(token), destructive: token.daysLeft <= 0 })),
    ...meta.projects
      .filter((project) => project.lastError)
      .map((project) => ({ message: `${SOURCE_LABELS[project.source]} project ${project.key} didn't sync: ${project.lastError}`, destructive: true })),
  ].filter((banner) => !closed.has(banner.message));
  if (banners.length === 0) return null;

  return (
    <div className="flex flex-col gap-2 border-b p-2">
      {banners.map(({ message, destructive }) => (
        <Alert key={message} variant={destructive ? "destructive" : "default"} className="pr-11">
          <AlertTriangle />
          <AlertDescription>{message}</AlertDescription>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute top-1.5 right-1.5 size-7 text-muted-foreground"
            aria-label="Close this message"
            title="Close. It shows again when you reload the page."
            onClick={() => setClosed((current) => new Set([...current, message]))}
          >
            <X />
          </Button>
        </Alert>
      ))}
    </div>
  );
}
