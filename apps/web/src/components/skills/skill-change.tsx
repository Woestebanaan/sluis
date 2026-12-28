/**
 * A skill the chat agent wrote, or a change it made to one (PLAN.md M29, `propose_skill`), shown
 * whole: for a new one its description and its instructions, for a change what was there and what
 * comes in its place, and why the agent says it wrote it. While it waits it has Save, Save and
 * switch on, and Don't save: the click is mine, and the api holds it
 * (POST /api/skills/changes/:id/save), as Apply is for a draft. Once saved it says whether the
 * skill is on, with the way to switch it on: a skill is never on by itself, whoever wrote it.
 *
 * It shows in the conversation the agent wrote it in (SkillChangeCard, by the id the tool
 * answered with) and in Settings, under AI, Skills while it wants looking at (SkillChangeView). A
 * skill changes nothing in Jira or Azure DevOps.
 */
import { skillOpTitle, type SkillChange, type SkillsView } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BookMarked, Check, X } from "lucide-react";
import { Decided, ProposalBlock, ProposalButtons, ProposalCard, ProposalFrame } from "@/components/proposal-card";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { queryKeys, useSkillChange, useSkills, useSwitchSkill } from "@/lib/queries";

const blocksOf = ({ op }: SkillChange): { label: string; text: string; gone?: boolean }[] => {
  if (op.op === "new") {
    return [
      { label: "What it's for, and when to use it", text: op.description },
      { label: "Its instructions", text: op.body },
    ];
  }
  return [
    ...(op.description
      ? [
          { label: "Its description was", text: op.description.was },
          { label: "Its description becomes", text: op.description.becomes },
        ]
      : []),
    ...(op.passage
      ? [{ label: op.passage.becomes ? "Was" : "Taken out", text: op.passage.was, gone: !op.passage.becomes }, ...(op.passage.becomes ? [{ label: "Becomes", text: op.passage.becomes }] : [])]
      : []),
  ];
};

/** The change itself, with its buttons while it waits. */
export function SkillChangeView({ change }: { change: SkillChange }) {
  const client = useQueryClient();
  const skills = useSkills();
  const { on, switchSkill, switching } = useSwitchSkill();
  // The answer shows at once, here and where the changes are listed. The folder is read again: there's a skill more, or another text.
  const show = (next: SkillChange) => {
    client.setQueryData(queryKeys.skillChange(next.id), next);
    client.setQueryData<SkillsView>(queryKeys.skills, (view) => view && { ...view, fromAgent: view.fromAgent.filter((one) => one.id !== next.id) });
    void client.invalidateQueries({ queryKey: queryKeys.skills, exact: true });
  };
  const save = useMutation<SkillChange, Error, { switchOn: boolean }>({
    mutationFn: () => api.saveSkillChange(change.id),
    onSuccess: (saved, { switchOn }) => {
      show(saved);
      if (switchOn) switchSkill(change.name, true);
    },
  });
  const drop = useMutation({ mutationFn: () => api.dropSkillChange(change.id), onSuccess: show });
  const busy = save.isPending || drop.isPending || switching.isPending;
  const isOn = on.includes(change.name);
  // Only one that's in the folder and can be used is there to switch on.
  const usable = skills.data?.skills.some((skill) => skill.name === change.name && !skill.problem) ?? false;
  const title = skillOpTitle(change.name, change.op);
  const failed = save.error ?? drop.error ?? switching.error;

  return (
    <ProposalFrame
      label={title}
      icon={BookMarked}
      heading={title}
      reason={change.reason}
      failed={failed}
      footer={
        change.status === "waiting" ? (
          <ProposalButtons says={isOn ? "The agent goes by it from the next question, once you save it." : "Nothing changes until you save it."}>
            <Button type="button" size="sm" disabled={busy} onClick={() => save.mutate({ switchOn: false })}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
            {!isOn && (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => save.mutate({ switchOn: true })}>
                Save and switch on
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => drop.mutate()}>
              Don't save
            </Button>
          </ProposalButtons>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Decided icon={change.status === "saved" ? Check : X} at={change.decidedAt}>
              {change.status === "dropped" ? "Not saved" : `${change.seen ? "Saved" : "Saved without asking: you switched asking off"}${usable ? (isOn ? ". The skill is on." : ". The skill is off.") : ""}`}
            </Decided>
            {change.status === "saved" && usable && !isOn && (
              <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => switchSkill(change.name, true)}>
                Switch it on
              </Button>
            )}
          </div>
        )
      }
    >
      {/* Whole, however long, as the model will read it: long instructions scroll in their own box. */}
      {blocksOf(change).map((block) => (
        <ProposalBlock key={block.label} {...block} className="max-h-64" />
      ))}
    </ProposalFrame>
  );
}

/** A change in the conversation it was made in. */
export function SkillChangeCard({ id }: { id: string }) {
  return (
    <ProposalCard query={useSkillChange(id)} gone="A skill was written here. What the agent proposed isn't kept anymore." unread="Couldn't read the agent's skill.">
      {(change) => <SkillChangeView change={change} />}
    </ProposalCard>
  );
}
