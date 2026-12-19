/**
 * The guard on a terminal's memory (PLAN.md M31, "A terminal's memory"; 2026-12-19): a few lines
 * of `sh` beside sluis's own in every container. A cluster ends a container at its limit whole:
 * the harness, its session and every file in it, for one greedy command. These lines look five
 * times a second at what all its programs use together, twenty times once that's over half the
 * limit, and close to it they end the command that uses the most, so the rest goes on. It goes by what the kernel counts, whichever
 * program or harness it is.
 *
 * What's ended is a process group, which is a command with all it started: harnesses and shells
 * give each command a group of its own. The group sluis's lines started the pod's command in is
 * the harness's: of that one only its biggest program is ended, and only when no other group
 * has a tenth of the limit. What fills the room between the guard's line and the limit between
 * two looks gets past it, and the cluster ends the container as before (measured in
 * docs/notes/terminals.md: at 4 GB nothing did, at 1.5 GB two of the fastest did).
 *
 * Nothing of this runs in sluis: it's text that goes into the container (terminal.ts), and what
 * it wrote down comes back with the progress.
 */

/** Where the guard writes down what it ended, a line each: when, in seconds since 1970, how many MB, and the program's name. */
const ENDED_FOR_MEMORY = "/sluis/ended-for-memory";

/**
 * Only what can't be given back counts: not the copies of files the kernel keeps while there's
 * room. The line is 15% under the limit, and at most 512 MB. It's all done by the shell itself
 * but the wait, so it costs next to nothing and works in an image without awk or ps. Without a
 * limit, or on a machine with cgroup v1, where the kernel ends one program and not all, it ends
 * at once.
 */
export const MEMORY_GUARD = `guard() {
  read -r most < /sys/fs/cgroup/memory.max || return
  case "$most" in ''|*[!0-9]*) return;; esac
  page=$(getconf PAGESIZE) || page=4096
  room=$((most / 100 * 15))
  if [ "$room" -gt 536870912 ]; then room=536870912; fi
  wait=0.2
  while sleep "$wait" || sleep 1; do
    read -r used < /sys/fs/cgroup/memory.current
    if [ "$used" -gt $((most / 2)) ]; then wait=0.05; else wait=0.2; fi
    if [ "$used" -le $((most - room)) ]; then continue; fi
    while read -r name size; do
      case "$name" in active_file|inactive_file|slab_reclaimable) used=$((used - size));; esac
    done < /sys/fs/cgroup/memory.stat
    if [ "$used" -le $((most - room)) ]; then continue; fi
    groups=; top=; top_size=0; top_name=
    for at in /proc/[0-9]*; do
      pid=\${at##*/}
      if [ "$pid" = 1 ]; then continue; fi
      read -r line < "$at/stat" || continue
      name=\${line#*(}; name=\${name%)*}
      set -f; set -- \${line##*) }; set +f
      group=$3; size=\${22}
      case "$group$size" in ''|*[!0-9]*) continue;; esac
      if [ "$size" -gt "$top_size" ]; then top=$pid; top_size=$size; top_name=$name; fi
      if [ "$group" -le 1 ]; then continue; fi
      case " $groups " in *" $group "*) ;; *) groups="$groups $group"; eval "all_$group=0 one_$group=0";; esac
      eval "all_$group=\\$((all_$group + size))"
      if eval "[ $size -gt \\$one_$group ]"; then eval "one_$group=$size; name_$group=\\$name"; fi
    done
    ended=; ended_size=$((most / 10 / page))
    for group in $groups; do
      eval "size=\\$all_$group"
      if [ "$size" -ge "$ended_size" ]; then ended=$group; ended_size=$size; fi
    done
    if [ -n "$ended" ]; then
      eval "name=\\$name_$ended"
      kill -KILL "-$ended"
    elif [ -n "$top" ]; then
      name=$top_name; ended_size=$top_size
      kill -KILL "$top"
    else continue; fi
    printf '%s %s %s\\n' "$(date +%s)" "$((ended_size * page / 1048576))" "$name" >> ${ENDED_FOR_MEMORY}
    sleep 1
  done
}
guard 2>/dev/null &`;

/** What the guard ended last: which program, how much it and what it started used, and when. */
export interface EndedForMemory {
  name: string;
  mb: number;
  at: number;
}

/** Its last line, said as "memory <line>": in a shell of its own, which keeps what it said in `told` and says nothing twice. */
export const SAY_ENDED_FOR_MEMORY = `if [ -e ${ENDED_FOR_MEMORY} ]; then
  last=; while read -r line; do last=$line; done < ${ENDED_FOR_MEMORY}
  if [ "$last" != "\${told:-}" ]; then told=$last; echo "memory $last"; fi
fi`;

/** A line of the guard's, the container's word: a name is cut and stripped of what isn't plain text. Nothing when it isn't one. */
export function endedForMemoryOf(line: string): EndedForMemory | undefined {
  const [, at = "", mb = "", name = ""] = /^(\d{1,12}) (\d{1,9}) (.+)$/.exec(line) ?? [];
  if (!name) return undefined;
  return { name: name.replace(/[^\x20-\x7e]/g, "?").slice(0, 40), mb: Number(mb), at: Number(at) };
}

/** What the page says of it. `memoryGb` is the most the terminal may use. */
export const endedForMemoryWords = ({ name, mb }: EndedForMemory, memoryGb: number): string =>
  `sluis ended ${name}, which used ${mb < 1024 ? `${mb} MB` : `${Math.round(mb / 102.4) / 10} GB`}, since this terminal was close to its ${memoryGb} GB of memory. If it needs that much, give its pod more under Memory, in Settings, under Terminals.`;
