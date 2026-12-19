/**
 * What follows a change of the settings on the page (queries.ts, `settingsChange`): the api's
 * answer stays on the page, also when a read of the settings that was on its way comes back after it.
 */
import type { SettingsView } from "@planner/core";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { queryKeys, settingsChange } from "./queries";

const withCommand = (command: string) => ({ values: { "terminals.kinds": [{ name: "Shell", command }] } }) as unknown as SettingsView;

describe("a change of the settings", () => {
  it("isn't taken back by a read of the settings answered before it was saved and back after its answer", async () => {
    const client = new QueryClient();
    client.setQueryData(queryKeys.settings, withCommand("bash"));
    let answerRead: ((view: SettingsView) => void) | undefined;
    const read = client.fetchQuery({ queryKey: queryKeys.settings, queryFn: () => new Promise<SettingsView>((resolve) => (answerRead = resolve)), staleTime: 0 });

    const change = new MutationObserver(client, settingsChange(client, () => Promise.resolve(withCommand("zsh"))));
    await change.mutate({ set: { "terminals.kinds": [{ name: "Shell", command: "zsh" }] } });
    answerRead?.(withCommand("bash"));
    await read;

    expect(client.getQueryData(queryKeys.settings)).toEqual(withCommand("zsh"));
  });

  it("shows the answer when no read is on its way", async () => {
    const client = new QueryClient();
    const change = new MutationObserver(client, settingsChange(client, () => Promise.resolve(withCommand("zsh"))));
    await change.mutate({ set: { "terminals.kinds": [{ name: "Shell", command: "zsh" }] } });
    expect(client.getQueryData(queryKeys.settings)).toEqual(withCommand("zsh"));
  });
});
