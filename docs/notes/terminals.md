# Terminals: a container for a task, and a shell in it

Asked on 2026-12-12, on the branch `terminals`: terminals inside sluis, several at once. "The
idea is that you collect enough context for a specific task and then the user can start a dev
container and open a terminal so you can start specialised tools and harnesses like Claude-code,
qwen-code and or other tools to start tasks", with "I was thinking to use containerssh", and a
button with a terminal icon between Planning and Activity that opens "a terminalpage where you
can manage multiple (running) terminals".

Nothing is built but a prototype of the page (sample terminals, a drawn screen). This is what
was read and checked for the plan, `PLAN.md` M31. It follows on "Handing a task to another
harness" in `docs/notes/skills.md`, which was left for a milestone of its own.

## What changed since that note

That note had sluis's agent hand a task to a harness: a tool that starts a program with my
rights, where rule 1 can't be enforced and the data folder's keys are in reach. What's asked
now turns it around, and that removes most of what stood in the way:

- **I start it, not the agent.** A terminal is opened by my click in the app's own window, and
  the harness is something I run in it. The agent starts nothing, so rule 8's "it runs no
  command" stands as it reads.
- **It runs in a container.** A container reaches only what it was given: the folders mounted
  into it. The data folder, with the two keys that open the tokens, isn't one of them. A
  program with my rights on the machine itself could read them; one in a container can't.
- **The modes don't matter any more.** Which approval mode a harness runs in was sluis's to
  pass and to trust. In a container that's mine to choose per run: the container is the bound.

What stays true from it: a work item's text is other people's and ends up in front of a model
with a shell; sluis sees nothing of what a program in a terminal does; and a sign-in I give a
container myself (a git remote, `az login`) is in its reach.

## ContainerSSH (checked 2026-12-12)

An SSH server that starts a container for every connection: who signs in gets a shell in a
container of their own, on Docker or Kubernetes. Version 0.6.1 of 2026-10-29, Apache-2.0, a
CNCF sandbox project, its repository pushed to on 2026-12-11. Its releases carry binaries for
Linux, macOS (amd64 and arm64), Windows and FreeBSD. The manual at the `v0.6` address is still
the 0.5.0 one.

What its manual says, that matters here:

- **It has no users of its own.** "ContainerSSH does not have a built-in user database. It
  needs to use external services to verify user credentials, such as a webhook, OAuth2, or
  Kerberos." A password or a public key is checked by a webhook; there's no list of keys in
  its configuration. So a second server answers for every sign-in. The quick start's one
  accepts any password and says "Only use it for testing".
- **What a connection gets comes from a second webhook**, the configuration server: the image,
  the mounts and the environment, per connection.
- **Backends: `docker`, `kubernetes`, `sshproxy`.** Podman isn't named.
- **A container lasts as long as its connection.** `execution.mode` is `connection` (a
  container per SSH connection, programs run in it as `docker exec` would) or `session` (one
  per session). The manual describes no way for a container to go on after its connection
  ends, or to come back to one.
- **Its agent belongs in the image** (`agentPath`): files and environment from the webhooks and
  port forwarding depend on it, and switching it off is "not recommended".
- **It can record a session** (the audit log: its own binary format, or asciinema "for
  entertainment purposes only"), to S3 or a folder.

What it would take in sluis: the ContainerSSH binary for each system (carried in the app and
signed, or installed by me), a host key, the two webhooks served by sluis's backend, an SSH
client in the backend (`ssh2`), and the terminal in the page. Behind all of it ContainerSSH
calls the same Docker API sluis can call itself.

What it's good at is what sluis doesn't need on one machine, many users, each kept to their own
container, behind a sign-in. Where it does fit is **another machine**: a server or a cluster
that runs the containers, with sluis as an SSH client and nothing else. Then sluis starts
nothing here and needs no container runtime here.

## On this machine (2026-12-12)

No `docker`, `podman`, `orb`, `colima` or `devcontainer`. `claude` and `qwen` are installed on
the Mac itself, and `ssh` is the system's. So nothing below was tried: not a container, not an
attach. The plan's first box is the trying.

## Three ways to a terminal in the window

| | A. The runtime's own API | B. Over SSH, ContainerSSH behind it | C. A shell on the machine |
|---|---|---|---|
| What sluis talks to | Docker's Engine API on a socket of this machine (Docker, or what serves its API: Podman, Colima, Rancher Desktop) | An SSH server I named; ContainerSSH starts the container | A pseudo-terminal of its own (`node-pty`, or Rust's `portable-pty` in the shell) |
| What sluis starts here | Nothing: a call on a socket | Nothing, when the server is elsewhere; ContainerSSH itself, when it's here | A shell with my rights |
| New parts | A small client for nine calls | ContainerSSH, its two webhooks, a host key, an SSH client | A native module per system |
| A terminal after sluis restarts | Still there: the container is the runtime's, and attaching replays what it wrote | Gone: the container ends with its connection | Gone |
| Where it can run | This machine | This machine or any other | This machine |
| The data folder's keys | Out of reach: not mounted | Out of reach | In reach |
| Needs here | A container runtime | An SSH server somewhere, and a runtime there | Nothing |

C is out: it's the program with my rights that the earlier note stopped at. A and B don't
exclude each other. Both give the page the same thing, bytes both ways and a size, so "where
terminals run" can be one seam with two kinds behind it.

**Proposed at first** (see "Refined the same day" below for what became of it): A first, and B
as a later step for terminals on another machine. On one machine
ContainerSSH adds three parts in front of an API sluis can call directly, and takes away what
"manage multiple running terminals" most needs: a terminal that's still there after the
window, or sluis, went away. Mine to decide, and the plan says what changes if it's B.

## The Docker Engine API (read 2026-12-12, version 1.57; nothing tried)

Confirmed in its reference:

- `POST /containers/create` takes `Tty`, `OpenStdin`, `Labels`, `Env`, `Cmd`, and
  `HostConfig.Binds` and `Mounts`.
- `POST /containers/{id}/attach` "hijacks the HTTP connection to transport stdin, stdout, and
  stderr on the same socket"; with a TTY the stream is the terminal's own bytes, not
  multiplexed; `logs` replays what was written before.
- `POST /containers/{id}/resize` takes `h` and `w`.
- `GET /containers/json` filters by `label`.
- `POST /exec/{id}/resize` exists. Nothing was found that attaches a second time to a program
  started with `exec`, which is why a terminal is its container's own first program here, not
  an `exec` in a container that idles.

Not confirmed from the pages read, so for the first box to try: `PUT
/containers/{id}/archive` (a file put into a container), whether `host.docker.internal`
reaches what listens on this machine's 127.0.0.1 only (sluis's own ports do), and the same
calls against Podman, whose service offers "a compatibility layer offering support for the
Docker v1.40 API" on a socket.

## Refined the same day: remotes, copies, tokens

My answers to the first plan changed its shape (`PLAN.md` M31 has them in my words):

- **Every place containers run is a remote**, also this machine's own Docker or Podman, and
  there are three kinds: Docker, Podman, Kubernetes. So A above stays, on more than a local
  socket, and the table's "this machine" no longer limits it. ContainerSSH itself is out: a
  terminal should go on when sluis quits and keep its files until I fetched them, and it ends
  a container with its connection.
- **Files go in as copies and come out as downloads.** Nothing of mine is mounted, and sluis
  edits no file in a container. That also makes the three kinds alike: a mount is a path of
  the machine the runtime is on, and a copy isn't.
- **A container gets the tokens its profile names**, or Claude Code can't run in one. Not the
  tokens sluis's own connections use.
- **The agent may propose a terminal**, which waits for my click.
- **sluis's MCP server can be forwarded into a terminal**, so a harness drafts.

What was read for it (2026-12-12; nothing tried, this Mac has no `kubectl` and no cluster's
address either):

- **Reaching a remote.** Docker: `ssh://docker-user@host1.example.com` as its host, or TLS,
  where "Docker over TLS should run on TCP port 2376". Podman: "a RESTful API tunneled through
  an ssh connection", as in `ssh://root@localhost:22/run/podman/podman.sock`. Kubernetes: its
  API over HTTPS.
- **A pod with a terminal.** A container in a pod takes `stdin` and `tty` ("Whether this
  container should allocate a TTY for itself, also requires 'stdin' to be true"). Streams to
  it go over WebSockets with the subprotocol `v5.channel.k8s.io`, which `kubectl` uses by
  default since Kubernetes 1.31. The attach call itself wasn't in the pages read: for the
  first box.
- **Files in a pod.** `kubectl cp` "Requires that the 'tar' binary is present in your
  container image". Docker's API copies without it. Whether a pod whose program ended can
  still be read wasn't found, which is why the container's first program waits after the
  command ends: then it's still running when I fetch the files, on all three kinds.
- **A pod's longest run**: `activeDeadlineSeconds`, "Optional duration in seconds the pod may
  be active on the node relative to StartTime".
- **NetworkPolicy** selects by pod labels, namespaces and address ranges (`ipBlock`); no
  hostnames. "Your cluster must use a network plugin that supports NetworkPolicy
  enforcement." k3s "includes an embedded network policy controller" (kube-router's), off
  with `--disable-network-policy`. So on my cluster a policy by address holds, and one by
  name ("only api.anthropic.com") takes a proxy.
- **A dev container made on a cluster.** Nothing builds an image there by itself. Coder's
  envbuilder builds one inside the pod from a `devcontainer.json` or a Dockerfile, on Docker,
  Kubernetes and OpenShift, Apache-2.0, but its README says it "is in maintenance mode and no
  new features are planned". The other way is the image built ahead and pushed.
- **Claude Code in a container.** `ANTHROPIC_API_KEY` for the API, or
  `CLAUDE_CODE_OAUTH_TOKEN` for a subscription: `claude setup-token` prints a token good for
  a year, on a machine with a browser, and doesn't save it. It reads MCP servers from a
  project's `.mcp.json`, a `command` among them. Anthropic's own dev container limits the
  network with a firewall script inside the container, which needs `NET_ADMIN` and `NET_RAW`:
  a container that can change its own firewall, where a NetworkPolicy or a network of the
  remote's is out of its reach.

Sources: <https://kubernetes.io/docs/reference/kubernetes-api/workload-resources/pod-v1/>,
<https://kubernetes.io/blog/2024/08/20/websockets-transition/>,
<https://kubernetes.io/docs/reference/kubectl/generated/kubectl_cp/>,
<https://kubernetes.io/docs/concepts/services-networking/network-policies/>,
<https://docs.k3s.io/networking/networking-services>, <https://github.com/coder/envbuilder>,
<https://docs.docker.com/engine/security/protect-access/>,
<https://docs.podman.io/en/latest/markdown/podman-remote.1.html>,
<https://code.claude.com/docs/en/authentication.md>, <https://code.claude.com/docs/en/mcp.md>,
<https://code.claude.com/docs/en/devcontainer.md>.

## Packages (npm, 2026-12-12)

| Package | Version | License | For |
|---|---|---|---|
| `@xterm/xterm` | 6.0.0 | MIT | The terminal in the page |
| `@xterm/addon-fit` | 0.11.0 | MIT | Its size from the room it has |
| `@hono/node-ws` with `ws` | 1.3.2, 8.23.2 | MIT | A WebSocket on the public port, if the first box picks one |
| `@xterm/headless`, `@xterm/addon-serialize` | 6.0.0, 0.14.0 | MIT | Only if replaying a container's log doesn't bring a screen back: the backend keeps the screen itself |
| `ssh2` | 1.17.0 | MIT by its repository; npm's answer named none | A Docker or Podman remote reached over SSH |
| `@kubernetes/client-node` | not looked up | Apache-2.0 by its repository, to confirm | Only if Kubernetes' API by hand (`fetch`, and `ws` for the streams) turns out worse: the first box tries both |
| `dockerode` | 5.0.1 | Apache-2.0 | Not proposed: nine calls on `node:http` need no package |
| `@devcontainers/cli` | 0.92.0 | MIT | A folder's `devcontainer.json`, later; its own log shows it running `docker build` and `docker run`, so it starts programs here |

A container runtime, an image and a harness are not dependencies of sluis: it ships none of
them and calls what I installed or named, as it calls a model server. Claude Code isn't open
source (`docs/notes/skills.md`), and Docker Desktop isn't either; rule 5 is about what sluis
carries.

## Sources

- <https://github.com/ContainerSSH/ContainerSSH> (releases, license), read with `gh`.
- <https://containerssh.io/v0.5/reference/> and its pages `auth/`, `docker/`, `kubernetes/`,
  `configserver/`, `backends/`, `audit/`, `installation/`; <https://containerssh.io/v0.5/getting-started/>.
- <https://docs.docker.com/reference/api/engine/version/v1.57.yaml>.
- <https://docs.podman.io/en/latest/markdown/podman-system-service.1.html>.
- <https://github.com/devcontainers/cli>.
- npm's registry for the versions and licenses.
