/**
 * The container's side of the MCP servers sluis passes through to a terminal (PLAN.md M31,
 * "sluis's MCP server in a terminal"; docs/notes/terminals.md, under the same name).
 * A program in the container runs `/sluis/mcp <server>`, which /sluis/mcp.json names, as its
 * MCP server over stdio. That command reaches sluis over sluis's own connection to the
 * container, never over a network: the terminal's network stays as its kind says, and the
 * server answers only while sluis runs and holds the terminal.
 *
 * Three short programs of `sh`, which every image has, with `mkfifo` and `mktemp`, which
 * busybox and coreutils have:
 *
 * - **The hold** (`HOLD`), which sluis keeps running in the container while it holds the
 *   terminal. It makes a pipe of its own, says in /sluis/.mcp/relay that it's the one, and
 *   passes on each line a program writes into that pipe: a session's name, the server's and
 *   the token. It ends when sluis's side of it ends; a newer hold, after sluis started again,
 *   takes over from it.
 * - **The command** (`COMMAND`, at /sluis/mcp), which a program starts. It makes a folder with
 *   two pipes for its session, writes its line to the hold, waits until sluis took it or said
 *   why not, and then passes the program's lines up one pipe and sluis's answers down the other.
 * - **A session** (`SESSION`), which sluis runs for each one it takes: the other end of the two
 *   pipes, as the stream of its own exec. When the program's side ends it writes a line of its
 *   own after the program's last (`SESSION_END`), in the same stream so it can't come before
 *   them, and sluis ends its input once every answer is written: a program that asks and closes
 *   its input at once still gets its answers.
 * - **A server that has a command** (`SERVE`; PLAN.md M32, "In a terminal"), which sluis starts
 *   for a session of a server I added that has one: an exec of its own, whose input and output
 *   are the server's, so sluis passes each message between it and the program's session with
 *   the tools I didn't tick left out. Its command and each argument are words of the exec, never
 *   read by a shell. Its secrets come first on its input, a line each and an empty line after,
 *   and go into its own environment alone, not the container's (CLAUDE.md, rule 7).
 *
 * The token is `SLUIS_MCP_TOKEN`, from the terminal's Secret: one for every terminal. sluis
 * checks it before it takes a session (apps/api's terminals/mcp.ts).
 */
import { MCP_CONFIG_PATH, MCP_TOKEN_NAME } from "@planner/core";

/** Where a program works in the container, and where a server sluis starts there works too. */
const WORKSPACE_FOLDER = "/workspace";

/** Where the pipes are, and the command a program starts. */
const MCP_FOLDER = "/sluis/.mcp";
export const MCP_COMMAND_PATH = "/sluis/mcp";

/** The hold. Says `ready`, or which program the image lacks, then a line for each session a program opens. */
export const HOLD = `d=${MCP_FOLDER}
for p in mkfifo mktemp; do command -v $p >/dev/null 2>&1 || { echo "no-$p"; exit 0; }; done
mkdir -p "$d" || exit 3
f="$d/new.$$"
rm -f "$f"
mkfifo "$f" || exit 3
echo "$$" > "$d/relay.$$" && mv -f "$d/relay.$$" "$d/relay"
echo ready
( while [ "$(cat "$d/relay" 2>/dev/null)" = "$$" ]; do cat "$f"; done ) &
cat > /dev/null
if [ "$(cat "$d/relay" 2>/dev/null)" = "$$" ]; then rm -f "$d/relay"; fi
exec 3<>"$f"
exec 3>&-
rm -f "$f"`;

/** The line a session writes after the program's last when the program's side ended: no MCP message, which is JSON. */
export const SESSION_END = "sluis:end-of-session";

/**
 * A server I added, started in the container: its environment from its input, a `NAME=value`
 * line each until an empty one, then the command, which `$@` holds as words, in /workspace as
 * the program is. sluis's own token isn't the server's to have.
 */
export const SERVE = `while IFS= read -r line; do
  [ -z "$line" ] && break
  export "$line" || exit 3
done
unset ${MCP_TOKEN_NAME}
cd ${WORKSPACE_FOLDER} 2>/dev/null || true
exec "$@"`;

/** A variable's name the shell takes, as a server's line names them (core's mcp-servers.ts). */
const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** What SERVE reads first: each variable a line, and an empty line. A value can't hold a line break, which would end its line. */
export function serverEnvironment(env: Readonly<Record<string, string>>): string {
  const lines = Object.entries(env).map(([name, value]) => {
    if (!VARIABLE.test(name)) throw new Error(`${name} isn't a variable's name a shell takes. Name it with letters, digits and underscores.`);
    if (/[\r\n\0]/.test(value)) throw new Error(`The value of ${name} has a line break, which a server's environment in a container can't take. Give it on one line.`);
    return `${name}=${value}\n`;
  });
  return `${lines.join("")}\n`;
}

/** The word in front of a server's command in SERVE's exec: its `$0`, so the command is `$@` whole. */
export const SERVE_NAME = "sluis-mcp-server";

/** One session, named by its folder as the script's own first word, so nothing of it is read as a command. */
export const SESSION = `case "$0" in s.*) ;; *) exit 3;; esac
s="${MCP_FOLDER}/$0"
[ -p "$s/up" ] && [ -p "$s/down" ] || exit 3
exec 3<&0
cat <&3 > "$s/down" &
w=$!
: > "$s/taken"
cat "$s/up"
printf '\\n%s\\n' '${SESSION_END}'
wait "$w"
exit 0`;

/** Why a session isn't taken, from its input, where the command shows it. */
export const REFUSE = `case "$0" in s.*) ;; *) exit 3;; esac
s="${MCP_FOLDER}/$0"
[ -d "$s" ] || exit 3
cat > "$s/refused.new" && mv -f "$s/refused.new" "$s/refused"`;

/** /sluis/mcp, which a program starts as its MCP server. */
export const COMMAND = `#!/bin/sh
# sluis's MCP servers, for a program in this terminal (PLAN.md M31). ${MCP_CONFIG_PATH} names
# each as this command with the server's name. What the program writes goes to sluis over
# sluis's own connection to this container, and sluis's answers come back: no network, and only
# while sluis runs with this terminal in its list. sluis wrote this file.
server="\${1:-sluis}"
d=${MCP_FOLDER}
case "$server" in ''|*[!A-Za-z0-9_-]*) echo "sluis: there's no MCP server named $server here." >&2; exit 2;; esac
r=$(cat "$d/relay" 2>/dev/null)
# A hold that was ended for good, as Stop ends every program, leaves its pipe: its process is gone from /proc.
if [ -z "$r" ] || [ ! -p "$d/new.$r" ] || { [ -d /proc/self ] && [ ! -d "/proc/$r" ]; }; then
  echo "sluis: its MCP server isn't connected to this terminal now. It is while sluis runs with this terminal in its list." >&2
  exit 1
fi
s=$(mktemp -d "$d/s.XXXXXXXX") || exit 1
u=
p=
trap 'if [ -n "$u" ]; then kill "$u" 2>/dev/null; fi; if [ -n "$p" ]; then kill "$p" 2>/dev/null; fi; rm -rf "$s"' EXIT
trap 'exit 1' INT TERM HUP
mkfifo "$s/up" "$s/down" || exit 1
printf '%s %s %s\\n' "\${s##*/}" "$server" "\${${MCP_TOKEN_NAME}:-none}" > "$d/new.$r" &
p=$!
i=0
until [ -e "$s/taken" ] || [ -e "$s/refused" ]; do
  i=$((i + 1))
  if [ "$i" -gt 150 ]; then
    echo "sluis: its MCP server didn't answer. Look whether sluis still runs, then start this program again." >&2
    exit 1
  fi
  sleep 0.1 2>/dev/null || sleep 1
done
p=
if [ -e "$s/refused" ]; then
  printf 'sluis: ' >&2
  cat "$s/refused" >&2
  exit 1
fi
exec 3<&0
cat <&3 > "$s/up" &
u=$!
cat "$s/down"
`;

/** /sluis/mcp.json: the servers in the shape Claude Code's --mcp-config and Qwen Code's settings read. Empty when none is on. */
export function mcpConfig(servers: readonly string[]): string {
  const named = Object.fromEntries(servers.map((server) => [server, { command: MCP_COMMAND_PATH, args: [server] }]));
  return `${JSON.stringify({ mcpServers: named }, null, 2)}\n`;
}

/** A program opened a session: its folder's name, the server it asked for, and the token it had. */
export interface McpOpening {
  session: string;
  server: string;
  token: string;
}

/** What the hold says, a line at a time: ready, an image without a program it needs, or a session opened. */
export type HoldLine = { kind: "ready" } | { kind: "lacks"; program: string } | ({ kind: "opening" } & McpOpening);

export function holdLine(line: string): HoldLine | undefined {
  if (line === "ready") return { kind: "ready" };
  const lacks = /^no-(mkfifo|mktemp)$/.exec(line);
  if (lacks?.[1]) return { kind: "lacks", program: lacks[1] };
  const opening = /^(s\.[A-Za-z0-9]{6,16}) ([A-Za-z0-9_-]{1,40}) (\S{1,256})$/.exec(line);
  if (opening?.[1] && opening[2] && opening[3]) return { kind: "opening", session: opening[1], server: opening[2], token: opening[3] };
  return undefined;
}

/** Whether a name is a session's folder, as the command makes them: for the calls that name one. */
export const isSessionName = (name: string): boolean => /^s\.[A-Za-z0-9]{6,16}$/.test(name);
