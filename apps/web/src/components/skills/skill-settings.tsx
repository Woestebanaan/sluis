/**
 * Skills, a part of AI on the Settings page since 2026-12-18 and a section of its own before
 * (PLAN.md M29): what the chat agent wrote that wants looking at, on top; the
 * switch for skills as a whole; every folder of the skills folder a row, with a tick that
 * switches it on, what it's for, what it takes of every question and how often it was used; and
 * whether the agent asks before it saves one. One that can't be used says why.
 *
 * `ai.skills.on` is a setting and its row is a setting row (setting.tsx hands SkillsControl in): a
 * tick writes its line. What a skill says is read here before it's switched on, as the model
 * reads it. A skill is changed in its own file, with whatever opens it on this computer.
 */
import { skillCost, skillsBudget, skillsThatFit, type SkillsView, type SkillView } from "@planner/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookOpenText, CircleAlert, FileText, FolderOpen, Loader2, Trash2 } from "lucide-react";
import { useState } from "react";
import { Problem } from "@/components/item-actions";
import type { SettingControlProps } from "@/components/setting-row";
import { ChangeFrom } from "@/components/look-back";
import { SkillChangeView } from "@/components/skills/skill-change";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { errorMessage, timeAgo } from "@/lib/format";
import { useChatContext } from "@/lib/model-server";
import { queryKeys, useSkills } from "@/lib/queries";
import { sectionOf, settingsSearch } from "@/lib/settings-sections";
import { cn } from "@/lib/utils";

const number = (value: number) => value.toLocaleString("en-US");

/** What the chat agent wrote, or saved without asking, until I've looked. Nothing when there's none. */
export function SkillsFromAgent() {
  const client = useQueryClient();
  const changes = useSkills().data?.fromAgent ?? [];
  const seen = useMutation({
    mutationFn: api.skillChangesSeen,
    onSuccess: () => client.setQueryData<SkillsView>(queryKeys.skills, (view) => view && { ...view, fromAgent: view.fromAgent.filter((one) => one.status === "waiting") }),
  });
  if (changes.length === 0) return null;
  return (
    <section aria-label="From the agent" className="flex flex-col gap-2">
      {changes.map((change) => (
        <div key={change.id} className="flex flex-col gap-1">
          <ChangeFrom threadId={change.threadId} />
          <SkillChangeView change={change} />
        </div>
      ))}
      {changes.some((change) => change.status === "saved") && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Saved without asking: it's in the skills folder already.
          <Button type="button" size="sm" variant="outline" disabled={seen.isPending} onClick={() => seen.mutate()}>
            Seen
          </Button>
          <Link to="/settings" search={settingsSearch(sectionOf("ai.skills.askBeforeSaving"), "ai.skills.askBeforeSaving")} className="underline underline-offset-2 hover:text-foreground">
            Have the agent ask first
          </Link>
        </p>
      )}
      <Problem text={seen.isError ? errorMessage(seen.error) : null} />
    </section>
  );
}

/** What a skill says, as the model reads it: its instructions, and its other files a click away. */
function ReadSkill({ skill, onClose }: { skill: SkillView; onClose: () => void }) {
  const [file, setFile] = useState<string | undefined>();
  const read = useQuery({ queryKey: [...queryKeys.skills, "read", skill.name, skill.changedAt, file ?? ""], queryFn: () => api.skill(skill.name, file), retry: false });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono">{skill.name}</DialogTitle>
          <DialogDescription className="wrap-anywhere">{skill.description}</DialogDescription>
        </DialogHeader>
        {skill.files.length > 0 && (
          <div role="group" aria-label="Its files" className="flex flex-wrap gap-1">
            {[undefined, ...skill.files].map((one) => (
              <Button key={one ?? ""} type="button" size="xs" variant={one === file ? "secondary" : "ghost"} aria-pressed={one === file} className="font-mono" onClick={() => setFile(one)}>
                {one ?? "SKILL.md"}
              </Button>
            ))}
          </div>
        )}
        {read.isError ? (
          <Problem text={errorMessage(read.error)} />
        ) : read.data ? (
          <pre className="min-h-0 flex-1 overflow-auto rounded-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere" tabIndex={0} aria-label="What it says">
            {read.data.text}
          </pre>
        ) : (
          <Loader2 aria-label="Reading it" className="size-4 animate-spin text-muted-foreground" />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Asks before a skill's folder goes. One that's on is switched off first: the api refuses otherwise. */
function RemoveSkill({ skill, folder, isOn, switchOff, onClose }: { skill: SkillView; folder: string; isOn: boolean; switchOff: () => Promise<void>; onClose: () => void }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: async () => {
      if (isOn) await switchOff();
      await api.removeSkill(skill.name);
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.skills, exact: true });
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Remove {skill.name}?</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            Its folder goes, with everything in it{skill.files.length > 0 ? ` (SKILL.md and ${skill.files.length} more)` : ""}: {folder}. To keep it and not have the agent use it, switch it off instead.
          </DialogDescription>
        </DialogHeader>
        <Problem text={remove.isError ? errorMessage(remove.error) : null} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Keep it
          </Button>
          <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending && <Loader2 className="animate-spin" />}
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** `ai.skills.on`'s control: the skills folder, a tick on each skill. */
export function SkillsControl({ controlId, value, pending, save, reset }: SettingControlProps) {
  const skills = useSkills();
  const context = useChatContext();
  const [reading, setReading] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const open = useMutation({ mutationFn: (name?: string) => api.openSkills(name) });
  if (skills.isError) return <Problem text={errorMessage(skills.error)} />;
  if (!skills.data) return <Loader2 aria-label="Reading the skills folder" className="size-4 animate-spin text-muted-foreground" />;

  const { folder, canOpen, skills: found } = skills.data;
  const on = (pending ? pending.value : value) as readonly string[];
  const now = Date.now();
  /** The names that are on as the line says them, without one of them or with one more. Emptied, the line goes. */
  const change = (name: string, to: boolean, after?: Parameters<typeof save>[1]) => {
    const names = to ? [...on, name].sort() : on.filter((one) => one !== name);
    if (names.length > 0) save(names, after);
    else reset(after);
  };
  // On still, while its folder is gone: shown, so it can be switched off.
  const gone = on.filter((name) => !found.some((skill) => skill.name === name));
  const told = found.filter((skill) => on.includes(skill.name) && !skill.problem);
  const { left } = skillsThatFit(told, context.tokens);
  const total = told.reduce((sum, skill) => sum + skillCost(skill), 0);
  const read = found.find((skill) => skill.name === reading);
  const toRemove = found.find((skill) => skill.name === removing);
  const openFolder = canOpen && (
    <Button type="button" size="sm" variant="outline" disabled={open.isPending} onClick={() => open.mutate(undefined)}>
      <FolderOpen /> Open the folder
    </Button>
  );

  return (
    <div id={controlId} className="flex flex-col gap-3">
      {found.length === 0 && gone.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-4 text-sm">
          <span className="font-medium">No skills yet</span>
          <span className="text-muted-foreground">
            Ask the agent to write one, such as “make a skill of how you just did that”, or put a folder with a SKILL.md in <span className="font-mono text-xs break-all">{folder}</span>. It's the Agent Skills format, so one made for another program works here too.
          </span>
          {openFolder}
        </div>
      ) : (
        <>
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-3">Skill</TableHead>
                  <TableHead>Of every question</TableHead>
                  <TableHead>Used</TableHead>
                  <TableHead className="pr-3 text-right">
                    <span className="sr-only">What to do</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {found.map((skill) => (
                  <TableRow key={skill.name} aria-label={skill.name} className="hover:bg-transparent">
                    <TableCell className="pl-3 align-top whitespace-normal">
                      <label className="flex items-start gap-2">
                        <Checkbox
                          className="mt-0.5"
                          aria-label={skill.name}
                          checked={on.includes(skill.name)}
                          disabled={pending !== undefined || (skill.problem !== undefined && !on.includes(skill.name))}
                          onCheckedChange={(checked) => change(skill.name, checked === true)}
                        />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="font-mono leading-5 font-medium break-all">{skill.name}</span>
                          {skill.problem ? (
                            <span className="flex items-start gap-1.5 text-xs leading-5 text-destructive">
                              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                              {skill.problem}
                            </span>
                          ) : (
                            <span className="line-clamp-3 text-xs leading-5 wrap-anywhere text-muted-foreground" title={skill.description}>
                              {skill.description}
                            </span>
                          )}
                          {skill.note && <span className="text-xs leading-5 text-amber-700 dark:text-amber-400">{skill.note}</span>}
                        </span>
                      </label>
                    </TableCell>
                    <TableCell className="align-top text-xs leading-5 text-muted-foreground">{skill.problem ? "" : `About ${number(skillCost(skill))} tokens`}</TableCell>
                    <TableCell className="align-top text-xs leading-5 text-muted-foreground">
                      {skill.loadedAt ? `${skill.loads === 1 ? "Once" : `${number(skill.loads)} times`}, ${timeAgo(skill.loadedAt, now)}` : "Not yet"}
                    </TableCell>
                    <TableCell className="py-1.5 pr-3 align-top">
                      <div className="flex items-center justify-end gap-1">
                        {!skill.problem && (
                          <Button type="button" size="icon-sm" variant="ghost" className="size-7" aria-label={`Read ${skill.name}`} title="Read what it says" onClick={() => setReading(skill.name)}>
                            <BookOpenText />
                          </Button>
                        )}
                        {canOpen && (
                          <Button type="button" size="icon-sm" variant="ghost" className="size-7" aria-label={`Open ${skill.name}'s SKILL.md`} title="Open its SKILL.md, to change it" disabled={open.isPending} onClick={() => open.mutate(skill.name)}>
                            <FileText />
                          </Button>
                        )}
                        <Button type="button" size="icon-sm" variant="ghost" className="size-7 text-destructive hover:text-destructive" aria-label={`Remove ${skill.name}`} title="Remove" onClick={() => setRemoving(skill.name)}>
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {gone.map((name) => (
                  <TableRow key={name} aria-label={name} className="hover:bg-transparent">
                    <TableCell colSpan={4} className="pl-3 whitespace-normal">
                      <label className="flex items-start gap-2">
                        <Checkbox className="mt-0.5" aria-label={name} checked disabled={pending !== undefined} onCheckedChange={() => change(name, false)} />
                        <span className="flex flex-col gap-0.5">
                          <span className="font-mono leading-5 font-medium break-all">{name}</span>
                          <span className="text-xs leading-5 text-muted-foreground">It's on, and there's no such folder. The agent isn't told of it. Put it back, or switch it off.</span>
                        </span>
                      </label>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className={cn("text-xs text-muted-foreground", left > 0 && "text-amber-700 dark:text-amber-400")}>
            {told.length === 0
              ? "None is on: the agent has no skills."
              : `${told.length === 1 ? "The one that's on takes" : `The ${told.length} that are on take`} about ${number(total)} tokens of every question, of the ${number(skillsBudget(context.tokens))} there's room for: a thirty-second of the model's context of ${number(context.tokens)}.`}
            {left > 0 && ` ${left === 1 ? "The last one doesn't" : `The last ${left} don't`} fit, so the agent isn't told of ${left === 1 ? "it" : "them"}. You can still name one with /. Switch one off, or shorten a description.`}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Each is a folder with a SKILL.md, in <span className="font-mono break-all">{folder}</span>
            </span>
            {openFolder}
          </div>
        </>
      )}
      <Problem text={open.isError ? errorMessage(open.error) : null} />
      {read && <ReadSkill skill={read} onClose={() => setReading(null)} />}
      {toRemove && (
        <RemoveSkill
          skill={toRemove}
          folder={`${folder}/${toRemove.name}`}
          isOn={on.includes(toRemove.name)}
          switchOff={() => new Promise((resolve, reject) => change(toRemove.name, false, { onSuccess: () => resolve(), onError: reject }))}
          onClose={() => setRemoving(null)}
        />
      )}
    </div>
  );
}
