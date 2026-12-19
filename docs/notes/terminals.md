# Terminals: a container for a task, and a shell in it

Asked on 2026-12-12, on the branch `terminals`: terminals inside sluis, several at once. "The
idea is that you collect enough context for a specific task and then the user can start a dev
container and open a terminal so you can start specialised tools and harnesses like Claude-code,
qwen-code and or other tools to start tasks", with "I was thinking to use containerssh", and a
button with a terminal icon between Planning and Activity that opens "a terminalpage where you
can manage multiple (running) terminals".

Nothing is built but a prototype of the page (sample terminals, a drawn screen). This is what
was read and checked for the plan, `PLAN.md` M31. **Kubernetes only since 2026-12-13**
("Kubernetes only", below): what's said here about Docker's API, Podman and remotes of three
kinds is how the plan read before, kept for the record. It follows on "Handing a task to another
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

No longer planned: Kubernetes only, since 2026-12-13.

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
  socket, and the table's "this machine" no longer limits it. ContainerSSH ends a container
  with its connection, where a terminal should go on when sluis quits and keep its files
  until I fetched them; whether it's used on a cluster all the same is open ("On a cluster").
- **Files go in as copies and come out as downloads.** Nothing of mine is mounted, and sluis
  edits no file in a container. That also makes the three kinds alike: a mount is a path of
  the machine the runtime is on, and a copy isn't.
- **A container gets the secrets I share with it**, or Claude Code can't run in one: any
  secret sluis holds, and each by my own act (2026-12-13; a first wording that kept the
  connections' tokens out was refused). The act is adding it, to a profile or to one start,
  with no switch on top: "The use of a switch is a bit double. If it's not added it should
  also not have access" (the same day).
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

## On a cluster (2026-12-13; decided the same day: a)

My answer to "who makes the NetworkPolicy": "I was thinking that there should be a specific
sluis-runners (similar to arc-runners) operator that will create the containers. But I was
hoping to use ContainerSSH. But lets discuss this." What was read for it:

**ARC**, GitHub's Actions Runner Controller, is a controller with its own resource kinds
("To install the operator and the custom resource definitions (CRDs) in your cluster"), by
convention in a namespace `arc-systems`, and runner pods in `arc-runners`. A listener pod
"connects to the GitHub Actions Service to authenticate and establish an HTTPS long poll
connection", so the cluster calls out and nothing calls in; when a job waits, the controller
makes a runner pod, and after the job "the Ephemeral RunnerSet deletes the runner". Its
resource kinds are cluster-wide ("CustomResourceDefinitions themselves are non-namespaced").

What carries over to sluis and what doesn't:

- **Carries over**: a namespace of its own for the pods, one pod per task that's removed
  after it, and what a pod may be kept in the cluster and not in the app.
- **Doesn't**: the listener. GitHub is a service both sides can call; between sluis on my PC
  and a pod there's none. sluis has to reach the cluster anyway, to ask for a terminal and to
  be attached to it.
- **What Kubernetes does by itself**, without a controller of ours: a Job is removed a set
  time after it finished (`ttlSecondsAfterFinished`) and with it what it owns; a pod is
  ended after `activeDeadlineSeconds`; a namespace labelled
  `pod-security.kubernetes.io/enforce: restricted` refuses a pod that asks for more ("Policy
  violations will cause the pod to be rejected"); a quota bounds how many and how big; and a
  NetworkPolicy in the namespace denies what no other policy allows.

**ContainerSSH again**, with its FAQ this time:

- "all containers are started for a connection or session and are removed at the end. This
  will be a future feature." And "there is no cleanup mechanism in case it crashes."
- Files: SFTP, when "your container image must contain an SFTP server binary"; "ContainerSSH
  does not support SCP."
- The way back for an MCP server: reverse port forwarding, since 0.5, for which "the
  ContainerSSH agent has to be enabled" in the image, and "Forwarding is disabled by default."
- A client's environment variables are passed on, filtered by `security.env`.
- In a cluster it wants a Role with every verb on pods, their logs and `exec` in the
  namespace it makes pods in. How it's reached from outside isn't said: a Service with a port
  of its own.
- `sshproxy` "does not launch containers, instead it connects to a second SSH server".
- Podman isn't mentioned on any page read.

**Why a terminal survives a disconnect over a runtime's API and not over SSH.** Docker's and
Kubernetes' APIs attach to a container's first program, again and again; the program doesn't
notice who's watching. An SSH connection starts a program of its own, which ends with the
connection, so going on would take `tmux` or the like in every image, and with ContainerSSH
the container is gone anyway.

Three ways, then:

| | a. The cluster's API, a namespace made ready once | b. An operator of ours | c. ContainerSSH |
|---|---|---|---|
| Runs in the cluster for it | Nothing | A controller, with cluster-wide resource kinds | ContainerSSH, a service for its two webhooks, a port of its own |
| sluis holds | A token for one namespace: Jobs, pods, their attach and `exec`, NetworkPolicies | A token to ask for a terminal, and still attach and `exec` on its pod | An SSH key |
| What a pod may be | The profile's, bounded by the namespace's rules | The controller's templates | The webhook's answer |
| Goes on when sluis quits or the laptop sleeps | Yes | Yes | No: removed at the end of the connection |
| Files after it ended | Yes, until its time is up | Yes | No |
| The MCP server's way in | Over `exec`, to try | The same | SSH's reverse forwarding, with its agent in the image |
| The same as on Podman | Yes: one seam, two clients | Yes | No: Podman isn't a backend of it |
| To build and keep up | A file of YAML | A program, its image, its chart, its updates | A webhook service, its image |

Proposed: a, with the namespace named `sluis-runners` and the pod's shape kept where an
operator could take it over later. **Decided 2026-12-13: a** ("Yes I go for your
recommendation"). An operator and ContainerSSH are not in M31.

Sources: <https://containerssh.io/v0.5/getting-started/faq/>,
<https://containerssh.io/v0.5/reference/forwarding/>,
<https://containerssh.io/v0.5/reference/security/>,
<https://containerssh.io/v0.5/reference/kubernetes/>,
<https://containerssh.io/v0.5/reference/sshproxy/>,
<https://docs.github.com/en/actions/concepts/runners/actions-runner-controller>,
<https://docs.github.com/en/actions/tutorials/use-actions-runner-controller/get-started>,
<https://kubernetes.io/docs/concepts/workloads/controllers/ttlafterfinished/>,
<https://kubernetes.io/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definitions/>,
<https://kubernetes.io/docs/concepts/security/pod-security-admission/>.

## The cluster's API through a Cloudflare tunnel (asked 2026-12-13)

"can I use the cloud flare tunnel for this?", after hearing that the cluster's API is HTTPS.
Yes, in two ways. Read in Cloudflare's docs, nothing tried.

**As a published hostname**, the tunnel pointing at the API server as an HTTPS origin. A
tunnel takes an origin with a certificate of the cluster's own: `originServerName`
("Hostname that `cloudflared` should expect from your origin server certificate") and
`caPool` (the "certificate authority (CA) for your origin server certificate"), or
`noTLSVerify`, which accepts any. My PC then calls `https://<a name of mine>` on port 443 like
any website, and nothing runs on it.

- WebSockets, which the terminal and the copies use, pass: "Cloudflare supports proxied
  WebSocket connections without additional configuration", on every plan.
- They don't last: "Cloudflare will close a WebSocket connection when no data is transmitted
  in either direction for a period of time" (how long isn't said), and "we may restart
  servers, which terminates WebSockets connections". So a terminal's connection drops now and
  then. With the cluster's API that costs nothing but a reconnect, since sluis attaches to the
  same program again; it's also a reason to send something at intervals.
- A request's body is at most 100 MB on the Free and Pro plans. The copies go over a
  WebSocket, and whether that limit counts there isn't said: to try.
- My own cluster does this with a client certificate at Cloudflare's edge, not with Access
  ("My cluster's sign-in", below). What follows is the other way, as it was read first.
- In front of it, Cloudflare Access with a service token, so the API isn't open to the
  internet behind its own tokens alone: a client sends `CF-Access-Client-Id` and
  `CF-Access-Client-Secret`, and the policy's action is Service Auth. For sluis that's two
  more headers on every call, from two secrets: a small addition to what a remote is.
- Not from the docs, but from how it works: the connection is encrypted to Cloudflare and
  again from the tunnel to the cluster, not end to end. So sluis checks Cloudflare's
  certificate and not the cluster's, Cloudflare can read what passes (the task, the copies,
  the shared secrets), and signing in with a client certificate can't work. A service
  account's token, which is a header, does.

**As Cloudflare's own tutorial for `kubectl` has it**: the tunnel's rule is
`service: tcp://…:6443` with `proxyType: socks`, and on the client
`cloudflared access tcp --hostname … --url 127.0.0.1:1234`, with `kubectl` sent through
`HTTPS_PROXY=socks5://127.0.0.1:1234`. That is end to end, and it needs `cloudflared` running
on my PC ("`cloudflared` will need to be installed on each user device that will connect")
and sluis calling through a SOCKS proxy. Whether `cloudflared` runs on Windows without admin
rights isn't said.

**ContainerSSH through the tunnel** is the second kind: SSH isn't HTTP, so it needs
`cloudflared` on my PC too. The cluster's API as a published hostname is the only one of
these that needs nothing there.

Sources: <https://developers.cloudflare.com/cloudflare-one/tutorials/kubectl/>,
<https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/origin-parameters/>,
<https://developers.cloudflare.com/network/websockets/>,
<https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/>,
<https://developers.cloudflare.com/cloudflare-one/access-controls/applications/non-http/cloudflared-authentication/arbitrary-tcp/>,
<https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/>.

## Kubernetes only (my pivot, 2026-12-13)

"lets pivot to a Kubernetes solution only. on the Mac I can install Minikube or k0s. I'll do
that later." So Docker and Podman are no longer places of their own. One client is left, for
the cluster's API, and a cluster on my Mac is set up and reached like any other. The plan's
word for where a container runs went from "remote" to "cluster", and its package from
`packages/remotes` to `packages/clusters`.

This Mac has no `kubectl`, `minikube`, `k0s`, `kind` or `vfkit`, and no `~/.kube` (looked
2026-12-13). Read for a cluster on it; nothing installed, nothing tried:

- **Minikube** (Apache-2.0; Homebrew has 1.39.0). Its drivers on macOS: Docker and VFkit are
  "preferred", Podman and Krunkit experimental, then QEMU, VirtualBox, Parallels and VMware
  Fusion. VFkit (Apache-2.0; Homebrew has 0.6.4) needs neither Docker nor Podman: "Requires
  macOS 14 or later" and "minikube version 1.36.0 or later". Its default network, `nat`,
  "does not provide access between minikube clusters"; the other one needs `vmnet-helper`.
  The page doesn't name Apple silicon in so many words.
- **Minikube enforces no NetworkPolicy as it comes**: "A vanilla minikube installation
  (`minikube start`) does not support any NetworkPolicies, since the default CNI, Kindnet,
  does not support Network Policies." Started with `--cni calico` it does. So a terminal's
  network limit on the Mac takes that flag. A cluster that doesn't enforce policies still
  accepts one and does nothing with it, so sluis has to tell the two apart and say so.
- **k0s** (Apache-2.0): "k0s runs on Linux and Windows operating systems"; macOS isn't among
  its hosts. On a Mac it runs in Docker ("You will require a Docker environment running on a
  Mac, Windows, or Linux system"), which this Mac doesn't have. Its network is kube-router by
  default; that page doesn't say whether policies are enforced with it.
- So on this Mac Minikube needs the least: its VFkit driver, and Calico for the network
  limits. k0s needs a container runtime or a Linux machine first.
- **The streams.** From a summary of Kubernetes' own post about it, since the page came back
  cut off: `kubectl` uses WebSockets for `exec`, `attach` and `cp` by default since 1.31,
  with the server's side on by default by then; on an older cluster the server's side has to
  be switched on. To check against the clusters themselves.

**Minikube it is, for now** (2026-12-13: "Ok minikube support for now is good enough"). The
cluster my Windows PC reaches, and the tunnel in front of it, are a later box of the plan.

For the first box to try, beside what the plan lists: whether sluis reaches Minikube's API at
its own address with a service account's token and the cluster's certificate authority, not
through `kubectl`'s file; and whether Calico runs on the VFkit driver.

Sources: <https://minikube.sigs.k8s.io/docs/drivers/>,
<https://minikube.sigs.k8s.io/docs/drivers/vfkit/>,
<https://minikube.sigs.k8s.io/docs/drivers/podman/>,
<https://minikube.sigs.k8s.io/docs/handbook/network_policy/>,
<https://docs.k0sproject.io/stable/system-requirements/>,
<https://docs.k0sproject.io/stable/k0s-in-docker/>,
<https://docs.k0sproject.io/stable/networking/>,
<https://kubernetes.io/blog/2024/08/20/websockets-transition/>; the licenses from
<https://github.com/kubernetes/minikube> and <https://github.com/k0sproject/k0s>, and
Homebrew's own answer for the versions.

## kubectl's own sign-in (my change of mind, 2026-12-13)

"I changed my mind. Sluis should just use the standard kubectl login credentials. In the
settings in sluis the user should just enable them." So a cluster isn't set up in sluis and no
cluster's token or certificate is kept in its Secrets: sluis reads kubectl's file, lists its
contexts in Settings, and uses the ones I enabled. Read for it in Kubernetes' docs and the
JavaScript client's README; nothing tried, and this Mac has no `~/.kube` yet.

- **Where the file is**: `$HOME/.kube/config`, or the files `KUBECONFIG` lists, which kubectl
  merges: "For Linux and Mac, the list is colon-delimited. For Windows, the list is
  semicolon-delimited."
- **A context** is what gets enabled: "Each context has three parameters: cluster, namespace,
  and user." The page read doesn't say which namespace counts when a context names none; with
  kubectl it's `default`, from knowledge.
- **A cluster's fields**: `server`, `certificate-authority` and `certificate-authority-data`,
  `tls-server-name`, `insecure-skip-tls-verify`, `proxy-url`. **A user's**: `token` and
  `tokenFile`, `client-certificate` and `client-key` with their `-data` forms, `exec`,
  `auth-provider`, `username` and `password`.
- **Files it points at**: "File and path references in a kubeconfig file are relative to the
  location of the kubeconfig file." Minikube's context is of this kind, as far as I know: its
  certificate and key are files under `~/.minikube`. Minikube's pages only say that "kubectl
  gets configured to access the kubernetes cluster control plane inside minikube when the
  `minikube start` command is executed"; the context's name and its files are for the first
  box to see.
- **A sign-in program**: `exec` "specifies a custom exec-based authentication plugin", whose
  command "is exec'd and outputs structured stdout holding credentials". And the warning:
  "Only use kubeconfig files from trusted sources. Using a specially-crafted kubeconfig file
  could result in malicious code execution or file exposure." Hence the plan: a context that
  signs in through a program is listed and not enabled in M31, and a context is enabled by its
  name and its address together.
- **By hand or with the package**: `yaml` is in the repository already (the connectors use
  it), and the fields above are few. `@kubernetes/client-node` (Apache-2.0) reads the file
  itself (`KubeConfig.loadFromDefault()`; its README doesn't say from where) and "Kubeconfig
  exec credential plugins start local processes. By default all plugins are allowed, so only
  load trusted kubeconfigs", with a policy to set (`setExecCredentialPluginPolicy`). The first
  box tries both.
- **What it saves me**: nothing is pasted into sluis, and a token that was renewed in the
  file, as my cluster's is every 30 days, is used at the next call. sluis needs the file and
  not kubectl itself.
- **What it costs**: sluis reads a file outside its data folder that holds sign-ins, which
  rule 7 has to say; the Mac's sandboxed shape can't see `~/.kube` by itself; and what a
  context may do in the cluster is whatever its sign-in may, which for Minikube's own context
  is everything. sluis only ever asks for what a terminal needs, in the context's namespace.

Sources: <https://kubernetes.io/docs/concepts/configuration/organize-cluster-access-kubeconfig/>,
<https://kubernetes.io/docs/reference/config-api/kubeconfig.v1/>,
<https://minikube.sigs.k8s.io/docs/handbook/kubectl/>,
<https://github.com/kubernetes-client/javascript>. Kubernetes' two pages came back cut off,
and what's quoted of them is from a summary of the rest.

## My cluster's sign-in: a certificate for Cloudflare, a token for the cluster (2026-12-13)

What I listed as needed for my own cluster, which I'm setting up again, before I changed my
mind about where sluis gets it (above). All four are things a kubeconfig holds, so they reach
sluis through kubectl's file and none is entered in it. Its address, a name under my own
domain, isn't written in this repository.

| Item | What it proves | Who checks it | Where it comes from | Valid for |
|---|---|---|---|---|
| The address | | | fixed | |
| A Cloudflare client certificate and its private key | that it's my device | Cloudflare's edge | Cloudflare's dashboard, where I make it | as long as I choose, unless revoked |
| A bearer token | that it's sluis | the kube-apiserver | the cluster, by a script of mine | 30 days, unless revoked |
| The namespace, `sluis` | | | fixed: sluis can't list namespaces | |

Read for it, in Cloudflare's, Node's and Kubernetes' docs; nothing tried:

- **The certificate is made on Cloudflare's Client Certificates page**, signed by a
  certificate authority Cloudflare keeps for the zone. Its key is shown once: "Make sure to
  copy the certificate and private key as they will no longer be displayed after creation."
  The page asks for a "Certificate Validity" and doesn't list the choices.
- **It's asked for per host name**, listed under Hosts on that page, and enforced by a rule
  of the firewall: the field `cf.tls_client_auth.cert_verified` is true when the certificate
  checked out. A hundred certificates per zone on the Free, Pro and Business plans.
- **Not said on the pages read**, so to try: whether a revoked certificate is refused by
  itself or needs the rule to look at `cf.tls_client_auth.cert_revoked`; and that a host
  behind a tunnel, and a WebSocket on it, take the certificate like any other request. The
  certificate is part of the TLS handshake, before any request, so the stream should carry it.
- **Node presents one** with `cert` and `key` in PEM ("Cert chains in PEM format", "Private
  keys in PEM format"), or both in one `pfx`, on `tls.connect` and what's built on it. So
  `fetch` takes it through a dispatcher of its own and `ws` through its options: one more
  thing a cluster's client is made with, from the context's `client-certificate` and
  `client-key`, and nothing a container sees.
- **When each runs out can be read from the thing itself**, so sluis needn't be told, and
  can say it in the context's row though it keeps neither: a
  certificate's `validTo` (`crypto.X509Certificate`; `validToDate` since Node 22.10), and a
  token's `exp`, since a service account's token is a JWT ("You can inspect a JWT using
  standard JWT decoding tool"; the example's payload has `"exp"`).
- **A token's lifetime is asked for, not set**: `kubectl create token --duration`, and "The
  server may return a token with a longer or shorter lifetime." So sluis shows the day the
  token itself says, not thirty days from when I saved it.
- What Cloudflare checks and what the cluster checks stay apart, as my table has them: the
  certificate never reaches the kube-apiserver, and the token is the only thing it knows sluis
  by.

Sources: <https://developers.cloudflare.com/ssl/client-certificates/>,
<https://developers.cloudflare.com/ssl/client-certificates/create-a-client-certificate/>,
<https://developers.cloudflare.com/ssl/client-certificates/enable-mtls/>,
<https://nodejs.org/api/tls.html>, <https://nodejs.org/api/crypto.html#class-x509certificate>,
<https://kubernetes.io/docs/reference/kubectl/generated/kubectl_create/kubectl_create_token/>,
<https://kubernetes.io/docs/reference/access-authn-authz/service-accounts-admin/>. Node's and
Kubernetes' pages came back cut off, and what's quoted of them is from a summary of the rest.

## A folder's `.git` in a copy (asked 2026-12-13)

"are there credentials in the .git folder? if not why bother?" As a rule, no: git keeps a
sign-in with a credential helper, which on a Mac is the keychain and on Windows the
Credential Manager, or in `~/.git-credentials`, none of which is in the folder. Two things in
`.git/config` can hold one all the same: a remote's address written with a name and a
password or token in it, and an `http.extraheader` line with an Authorization header, which
build pipelines leave behind. A submodule has its own `config` under `.git/modules/`. This is
from what git is known to do, not looked up again for this note. So the copy takes `.git`
along, and sluis reads those `config` files first.

## Packages (npm, 2026-12-12)

| Package | Version | License | For |
|---|---|---|---|
| `@xterm/xterm` | 6.0.0 | MIT | The terminal in the page |
| `@xterm/addon-fit` | 0.11.0 | MIT | Its size from the room it has |
| `@hono/node-ws` with `ws` | 1.3.2, 8.23.2 | MIT | A WebSocket on the public port, if the first box picks one |
| `@xterm/headless`, `@xterm/addon-serialize` | 6.0.0, 0.14.0 | MIT | Only if replaying a container's log doesn't bring a screen back: the backend keeps the screen itself |
| `ssh2` | 1.17.0 | MIT by its repository; npm's answer named none | Not needed since the pivot to Kubernetes: it was for a Docker or Podman remote reached over SSH |
| `@kubernetes/client-node` | not looked up | Apache-2.0 by its repository, to confirm | Only if Kubernetes' API by hand (`fetch`, and `ws` for the streams) turns out worse: the first box tries both |
| `dockerode` | 5.0.1 | Apache-2.0 | Not needed: no Docker since the pivot to Kubernetes |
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

## Root inside, nobody outside: user namespaces (2026-12-13)

My answer on root: "the pod can be root within its container but not outside its container.
this should be configured using kubernetes". Kubernetes has that as user namespaces. Read in
its docs and nothing tried; the pages came back cut off, so what's quoted is from a summary of
them, to be read again on the page before the namespace's file is written.

- **The field**: "A pod can opt-in to use user namespaces by setting the `pod.spec.hostUsers`
  field to `false`."
- **What it gives**: "A process running as root in a container can run as a different
  (non-root) user in the host; in other words, the process has full privileges for operations
  inside the user namespace, but is unprivileged for operations outside the namespace."
- **Since when**: "Feature state: Stable since Kubernetes v1.36". The feature gate
  `UserNamespacesSupport` was on by default as beta from 1.33.
- **What a cluster needs**: "containerd: version 2.0 (and later) supports user namespaces for
  containers", "CRI-O: version 1.25 (and later)", and "you need at least Linux 6.3, as tmpfs
  started supporting idmap mounts in that version". "All the filesystems used in the pod's
  volumes must support idmap mounts." Docker's own runtime isn't in the list.
- **Minikube**: "The default container runtime in minikube is containerd." Its release notes
  for 1.39.0 ("Version 1.39.0 - 2026-09-01", Homebrew's version): "Add support for Kubernetes
  v1.36 and v1.37 (default: v1.37.0)", "Kicbase/ISO: Update containerd from 2.2.1 to 2.3.4"
  and "ISO: Update kernel from 6.6.95 to 6.6.152". That's what a user namespace takes, on
  paper. The notes don't mention user namespaces, so whether a pod with `hostUsers: false`
  starts there is still the first box's to see. Source:
  <https://github.com/kubernetes/minikube/releases>.
- **The level of the namespace**: Kubernetes' `restricted` has "Containers must be required to
  run as non-root users", which is what I don't want; `baseline` is the "minimally restrictive
  policy which prevents known privilege escalations". The page read doesn't say in so many
  words that `baseline` lets a container be root. How the levels and user namespaces go
  together is on a part of the page that wasn't read.
- **Holding it in the cluster**: `baseline` doesn't ask for a user namespace, so the
  namespace's file needs a rule of its own that refuses a pod without `hostUsers: false`.
  Kubernetes has ValidatingAdmissionPolicy for that ("Stable since Kubernetes v1.30"), and one
  is tied to a namespace with a `namespaceSelector`. Whether applying one takes rights over
  the whole cluster isn't on the page read; from knowledge it does, which fits, since the file
  is applied with my own sign-in and not sluis's.

Sources: <https://kubernetes.io/docs/concepts/workloads/pods/user-namespaces/>,
<https://kubernetes.io/docs/tasks/configure-pod-container/user-namespaces/>,
<https://kubernetes.io/docs/concepts/security/pod-security-standards/>,
<https://kubernetes.io/docs/reference/command-line-tools-reference/feature-gates/>,
<https://kubernetes.io/docs/reference/access-authn-authz/validating-admission-policy/>,
<https://minikube.sigs.k8s.io/docs/handbook/config/>.

## The network: what a NetworkPolicy can name (2026-12-13)

"Network limitations can now be created using the k8s-cluster network policies": so M31 has no
proxy, and a profile's network is none, the addresses it lists, or the internet. From
Kubernetes' page: what a pod may talk to is "identified through a combination of" three
things, other pods, namespaces and IP blocks, and "Your cluster must use a network plugin that
supports NetworkPolicy enforcement." It can't name a host: the page lists "Targeting of
services by name" among what a NetworkPolicy doesn't do. Hence the third choice, since
`npm install` and `apt-get` reach hosts without addresses to list. Its private ranges, left
out so a container reaches neither the cluster's machines nor my own network, are from
knowledge: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16 and 100.64.0.0/10.

Source: <https://kubernetes.io/docs/concepts/services-networking/network-policies/>.

## Whether a cluster holds the network, by a test container (2026-12-18)

Asked: could a kubectl command tell whether a cluster enforces NetworkPolicies? No. The API
server takes a NetworkPolicy whatever runs: enforcing them is the network plugin's, and nothing
in the policy's status says whether one did. Which plugin runs is seen in `kube-system`
(Calico's or Cilium's pods, their CRDs), which the account the namespace's file makes can't
list, and a plugin can be there without enforcing (Flannel alone). The only answer is to try a
connection a policy should refuse.

So `testNetwork` in `packages/clusters/src/terminal.ts`: a Job of one busybox container
(`docker.io/library/busybox:1.37.0`), without a terminal's label, so only the namespace's
`sluis-nothing-by-itself` applies, which allows nothing out; it runs the same `TRY_NETWORK`
script as a start's own check, which tries `$KUBERNETES_SERVICE_HOST:$KUBERNETES_SERVICE_PORT`
with whatever the image has (busybox has `nc`), and prints `open` or `closed`. The Job is
removed when its log is read, or after two minutes at the most.

Tried by hand on my Minikube (vfkit, its bridge plugin, no Calico): the same Job printed `open`
for 10.96.0.1:443 within a few seconds of its image being there. On my k3s cluster, read-only
(2026-12-18): k3s v1.35, no Calico's or Cilium's CRDs, so k3s's own network policy controller,
which is on unless k3s was started with `--disable-network-policy`; `sluis-nothing-by-itself`
is there. It should print `closed`: not tried yet.

busybox is GPL-2.0. It's an image the cluster fetches and runs, as a kind's are: nothing of it
is in sluis's packages or its bundle, so rule 5, which is about sluis's dependencies, doesn't
take it in. It's there for its size (about 2 MB) and its `nc`.

Sources: <https://kubernetes.io/docs/concepts/services-networking/network-policies/>
("Network policies are implemented by the network plugin … Creating a NetworkPolicy resource
without a controller that implements it will have no effect"),
<https://docs.k3s.io/networking/networking-services> ("K3s includes an embedded network policy
controller", and "To disable it, start each server with the `--disable-network-policy` flag": so
it's on unless that flag was given, which the page implies rather than says).

## Names in a terminal's network, looked up in its container (2026-12-18)

A NetworkPolicy still can't name a host, so a name in the list is looked up and its addresses
listed. First on this computer; then, on "the network settings should be from the perspective
of the terminal", in the container, with what the image has: `getent ahostsv4 <name>` (glibc:
each address once for each kind of socket, `192.0.2.20      STREAM name`, then `DGRAM` and
`RAW`), else busybox's `nslookup <name>`, whose name server comes first, `Server:` and
`Address:`, before `Name:` and the name's own `Address: 192.0.2.10` lines. sluis reads every
field after an `Address` line past the first `Name:` and keeps the IPv4 ones, so the older
busybox form, `Address 1: 192.0.2.10 name`, reads too. Both forms are stand-ins in
`packages/clusters/src/terminal.test.ts`, run under `sh`. Not yet tried on a real cluster.

From Kubernetes' page, read 2026-12-18 through a fetcher that gave its words, not a copy: "Network
policies do not conflict; they are additive. If any policy or policies apply to a given pod for a
given direction, the connections allowed in that direction from that pod is the union of what the
applicable policies allow." So the names' addresses go into a second policy of the Job's, and the
first is left as it was made. On timing: "When a new NetworkPolicy object is created, it may take
some time for a network plugin to handle the new object", and "there is no way to tell from the
Kubernetes API when exactly that happens". The names' policy is made before the copies, the config
files and the task go in, so that time is usually past by the setup's first call, with no promise
that it is.

Source: <https://kubernetes.io/docs/concepts/services-networking/network-policies/>.

## A namespace made ready, and `KUBECONFIG` from the Dock (2026-12-13)

- **The second context** that Settings › Terminals prints the line for:
  `kubectl config set-context [NAME | --current] [--cluster=cluster_nickname]
  [--user=user_nickname] [--namespace=namespace]`. It adds a context to kubectl's file with a
  cluster and a user the file already has, so the sign-in is the one I have and only the
  namespace differs. Source:
  <https://kubernetes.io/docs/reference/kubectl/generated/kubectl_config/kubectl_config_set-context/>.
- **"Why can't it read KUBECONFIG?"** It can, where the variable is. Seen on this Mac: the
  installed app's process is started by `launchd`, and its backend has sixteen variables:
  `HOME`, `LOGNAME`, `USER`, `SHELL`, `PATH` (`/usr/bin:/bin:/usr/sbin:/sbin`), `TMPDIR`,
  `SSH_AUTH_SOCK`, `COMMAND_MODE`, `OSLogRateLimit`, the system's four (`XPC_FLAGS`,
  `XPC_SERVICE_NAME`, `__CFBundleIdentifier`, `__CF_USER_TEXT_ENCODING`) and sluis's own three.
  None of what a shell's start-up file sets, so a `KUBECONFIG` exported there doesn't reach an
  app opened from the Dock. When this was looked at my shell's files set none; since later that
  day `~/.zshrc` sets it to my two files, which kubectl in a shell reads and the app from the
  Dock isn't told: the setting is what makes sluis read both. On Windows a variable set for my
  account is given to every program; on Linux it depends on which file sets it. Not looked at
  there.
- **So it's a setting** (2026-12-13: "Ok make the KUBECONFIG configurable in settings. but set
  it to ~/.kube/config by default"): `terminals.clusters.kubeconfig`, which holds what the variable
  would, and sluis doesn't read the variable. The page then shows which file is read, the same
  from the Dock and from a shell.
- **Several files** ("it should also be able to support" `~/.kube/config` and a second file
  with a colon between them, 2026-12-13). The setting is written as the variable is. From
  Kubernetes' page, by a summary of it since the page came back cut off: "The `KUBECONFIG`
  environment variable holds a list of kubeconfig files. For Linux and Mac, the list is
  colon-delimited. For Windows, the list is semicolon-delimited." Its rules for merging:
  "Ignore empty filenames.", "Produce errors for files with content that cannot be
  deserialized.", "The first file to set a particular value or map key wins.", with the
  example "If two files specify a `red-user`, use only values from the first file's
  `red-user`." What happens with a file that isn't there isn't on the page; sluis names it on
  the page and uses the others. A path inside a file is "relative to the location of the
  kubeconfig file", so each file's own folder counts for what it points at. Source:
  <https://kubernetes.io/docs/concepts/configuration/organize-cluster-access-kubeconfig/>.
- **My cluster's script**, `scripts/sluis-kubeconfig.sh`, which my table of 2026-12-13 names
  as where the token comes from, isn't in this repository or in another one on this Mac, and
  is out of this ("forget about: sluis-kubeconfig.sh"): whatever writes the file, the setting
  names it.

## The first box, on Minikube (2026-12-13)

Tried on my Mac after my yes to the rules: Minikube 1.39.0 on its `vfkit` driver, Kubernetes
v1.37.0, containerd 2.3.4, kernel 6.6.152 on arm64, started without `--cni calico`; kubectl
1.37.4. Every call below was made from Node by a script outside the repository, through
Kubernetes' API and never through kubectl, except applying the namespace's file and asking for
the account's token. My own cluster, which is in kubectl's second file, wasn't called. The
namespace's file as it was tried was kept beside this note; it's
`packages/clusters/src/namespace-yaml.ts` since the client was written (below), and since
2026-12-14 Settings writes it inside the kubectl that applies it rather than handing it out as a
file.

**It holds.** What was seen, in the order of the plan's box:

- **kubectl's files by hand.** `~/.kube/config` and a second file, with a colon between them
  and a third that isn't there: parsed with `yaml`, merged with the first file winning, the
  missing one passed over. Two contexts came out: Minikube's, which signs in with a client
  certificate whose files kubectl's file points at, and my cluster's, with a token and a
  client certificate written in the file. About forty lines, and nothing in them can start a
  program, so `@kubernetes/client-node` wasn't tried: sluis doesn't need it.
- **The calls.** `https` with the context's certificate authority and its client certificate or
  its token. In the test that was `undici`'s `fetch`; Node's own `https` does the same, so
  `ws` is the one package to add.
- **The namespace's file.** Applied with my own sign-in. After it: a pod without
  `hostUsers: false` is refused ("needs a user namespace of its own"), one without
  `automountServiceAccountToken: false` is refused, and a privileged one is refused by
  Kubernetes' `baseline` level. The two rules of the file's own took a few seconds to hold:
  two pods made in the same second as the file were let in.
- **All of a start with the namespace's account**, signed in with a token of ten minutes
  (`kubectl create token`): the Job, its Secret, its NetworkPolicy, letting the Job go, exec,
  attach, the log, removal. The same account is refused when it reads a secret back, lists
  namespaces or looks at pods elsewhere (403 each). Its rights are the Role in the file: jobs
  (create, get, list, watch, patch, delete), pods (get, list, watch), `pods/attach` and
  `pods/exec` (get and create), `pods/log` (get), secrets (create, delete), networkpolicies
  (create, get, list, delete).
- **The order of a start.** The Job is made with `suspend: true`, which gives it an id before
  any pod exists; its Secret and its NetworkPolicy are made with that Job as their owner;
  then `suspend` is set to false. From the first call to a running pod: 5.6 s, with the image
  on the node already.
- **The terminal.** `GET .../pods/<pod>/attach?container=terminal&stdin=true&stdout=true&tty=true`
  as a WebSocket, with the subprotocol `v5.channel.k8s.io`: the first byte of a message is
  its channel, 0 for what's typed, 1 for what's shown, 3 for how a program ended, 4 for the
  size as `{"Width":132,"Height":43}`, and a message of the two bytes 255 and 0 closes the
  input. `stty size` in the pod said 43 132 and then 24 80 after a second size.
- **Root inside, nobody outside.** In the pod `id -u` says 0 and `/proc/self/uid_map` says
  `0 4231397376 65536`; on the node the same programs run as that user and not as root. Each
  pod gets a range of its own. `apt-get install` as that root worked. It was slow to start,
  since the name it asks for answers with an IPv6 address first and a pod here has none.
- **No token of the cluster in it**: `/var/run/secrets` isn't there. The secret is: a variable
  of its length was in the program's environment.
- **The copies.** `exec` of `tar -xf - -C /workspace` with the archive sent on channel 0 and
  the input closed after it; out with `tar -cf -`. A folder of two files, and a file of
  100 MB in 0.4 s and out in 0.2 s, on a cluster on this machine. Two things to build in: the
  files arrive owned by my Mac's user number unless tar is told `--no-same-owner` or the
  archive says root; and the test's own way of reading a child's output late lost bytes,
  which is the script's fault and not the cluster's, since sluis writes the archive itself.
- **Closing the window.** The socket closed, the program went on, and a line it wrote
  meanwhile was in the cluster's log (`GET .../pods/<pod>/log`). Attaching again shows nothing
  until something new is written. The log has what was written with each line's `\r\n` turned
  into `\n`, so a replay puts the carriage returns back, and a program that draws the whole
  screen is better served by the backend keeping the screen while sluis runs.
- **A program that ends.** sluis's lines note its code in `/sluis/exit` (7 in the test), say
  so on the screen, and wait; the pod stays Running and its files can still be fetched.
- **Stop.** `exec` of `kill -TERM -1` ends every program in the pod but the first, which is
  sluis's lines; they noted 143 and went on waiting.
- **Removed by itself.** When the lines' wait is over they end, the Job is done, and
  `ttlSecondsAfterFinished` takes it: 22 s after a wait of 12 and a time of 8. Its pod, its
  Secret and its NetworkPolicy went with it. A removal by hand (`DELETE` of the Job with
  `propagationPolicy=Background`) takes the same three.
- **A NetworkPolicy isn't enforced on this Minikube.** A pod whose policy lets nothing out
  reached the cluster's name server on port 53 and an address on the internet. That is the
  test sluis can make at a first start: a connection to the name server in
  `/etc/resolv.conf` while the network is none. It takes a program in the image that can
  connect: debian has bash, alpine has `nc` and `wget`. To have policies enforced, Minikube is
  made anew with `--cni calico`, which removes the cluster as it is.
- **A model server on this machine** listens on 127.0.0.1 alone, and a pod doesn't reach it
  at the node's gateway, 192.168.64.1.

**Not tried**, and why: the window's side (xterm.js, a WebSocket through the public port, a
download), which waits for the routes and the page; Claude Code and Qwen Code in a terminal,
which take my own secrets; the Mac's sandboxed shape, which takes a build of it; a sleeping
Mac and `minikube stop`, since stopping my cluster is mine to do.

## The package against Minikube (2026-12-13)

`packages/clusters`, written from the first box's scripts, tried as a whole against the same
Minikube with a script outside the repository. What it changed in what's written above:

- **Stop at a shell's prompt.** `kill -TERM -1` ends a program that listens to it; a shell at
  its prompt doesn't (alpine's `sh` and debian's `bash`, both tried). So Stop asks with TERM and
  HUP, waits three seconds, and ends what's left with KILL. The pod's first program, sluis's
  lines, gets none of the three: the system keeps a namespace's first process from signals it
  has no handler for, KILL included, when they come from inside. Seen: 129 noted for alpine's
  shell (HUP) and 143 for node's (TERM), each within the three seconds, and the lines waiting
  on.
- **A refusal by the namespace's rule is a 422, not a 403**: "ValidatingAdmissionPolicy
  'sluis-terminals' with binding 'sluis-terminals' denied request", with the rule's own
  sentence after it. A quota's is a 403 that says "exceeded quota". An account that may not is
  a 403 that says "cannot list resource". The client tells the last from the first two by those
  words, since only the last is about who asked.
- **A pod that's refused is in no status.** A Job whose pod the quota refused has no pod and
  nothing in its own status; the reason is an event about the Job ("Error creating: pods ... is
  forbidden: exceeded quota: sluis-terminals, requested: limits.memory=100Gi ..."). So the
  namespace's file lets sluis's account read events, in that namespace alone, and it was applied
  again.
- **How far the lines are** is asked of files they write in `/sluis`: `go` (written by sluis:
  the copies are in), `running` (the setup is done and the command started), `exit` (its code)
  and `too-long`. One `exec` reads them; a second kind stays open and says so when one appears,
  2 s after the fact at most.
- **Whether the cluster holds a terminal to its network** is tried against the cluster's own
  API, whose address every pod has in `KUBERNETES_SERVICE_HOST`: it's in a private range, so
  neither none nor the internet lets a terminal reach it, where the name server is let through
  for every network but none. On this Minikube the connection opened in 13 ms from alpine
  (`nc`) and 15 ms from node's image (bash): not held, as before.
- **Times**: a look at the namespace 5 ms; a start (four calls) 19 ms; attach 17 ms; an `exec`
  24 ms; a removal 6 ms, and the Job gone 3.5 s later. With `ttlSecondsAfterFinished` at 60, an
  ended terminal was gone 66 s after its lines stopped waiting.
- **`ws` 8.23.2** (MIT, no dependencies). Adding it to the workspace also gives it to `openai`,
  which the agent's model client brings and which names `ws` as a package it uses when it's
  there. Nothing of the agent imports the cluster's client, and the dependency rules hold that.
- **Recorded answers**: `packages/clusters/fixtures/minikube.json`, trimmed to what's read, for
  the package's tests. No sign-in is in them: the calls were made with a ten-minute token of
  the namespace's own account, which is in no file.

## The page against Minikube (2026-12-13)

The routes and the page, tried as a whole: a backend of its own on a data folder outside the
repository, Vite in front of it, a browser driven by a script, and a kubectl file with a
90-minute token of the namespace's own account, removed afterwards. Events out and posts in,
no WebSocket between the window and the backend.

- **A start** took 2.2 s from Start to a running program with the image already on the node:
  1.1 s until the container was up and told to go on, and up to a second more until the watch
  in the container said the command had started.
- **In the terminal**: typed and answered; the window resized (35 rows by 129 columns, then 21
  by 95, as `stty size` said); busybox's `vi` on its whole screen, a file written from it; a
  paste; Ctrl+C ending `sleep` with 130; the page read again, with the screen as it was. A
  secret was in the container under its name and nowhere in what the api lists.
- **A bell** while another page was open put 1 on the menu's button, and looking took it away.
- **What a failed start says**, in the cluster's words: a setup that ends with an error
  ("The setup ended with an error (7), so the program wasn't started", with what it wrote on
  the screen); a kind bigger than the namespace allows ("exceeded quota: sluis-terminals,
  requested: limits.memory=512Gi ..."), 0.15 s after Start; an image that isn't there ("failed
  to pull and unpack image ... pull access denied, repository does not exist or may require
  authorization"), after 1.1 s.
- **sluis stopped and started under two running terminals**: the pods ran on; sluis was back in
  0.8 s and held both streams again; the screen is sluis's first lines and what the cluster's
  log has; what was typed after arrived. An end was noted with its code (3), Stop ended a
  `sleep` in 3.3 s, and after Remove the namespace held no Job, pod or Secret of theirs.
- **A stream can break without saying so.** Behind Vite's proxy, a stream that the backend's
  end broke stayed open and silent on the page's side: the page never asked again, and what
  was typed arrived while nothing came back. Three changes: a terminal's stream says "still
  here" every five seconds as an event, and the page asks again after fifteen seconds of
  silence; `pnpm dev`'s proxy ends the page's half when the backend's half breaks
  (`apps/web/vite.config.ts`); and the page's events are asked for again after an answer that
  ends them for good, a proxy's 502 while the backend restarts (`lib/live-updates.ts`). The
  app's own window has no proxy and hears the break by itself.
- **This Minikube still enforces no NetworkPolicy**: the page says so in a line over the
  terminal, for a kind with no network as for one with the internet.
- **Not tried**: Claude Code and Qwen Code, which want their own secrets; the app's own window;
  a download.

## The copies and the files, against Minikube (2026-12-13)

A try backend of my own on shifted ports, with a throwaway kubectl file holding a 90-minute
token of the namespace's account `sluis`; nothing of it is in the repository. The folder copied
in was made for it: a 60 MB file of random bytes, a path of 230 characters, names in UTF-8 with
a space, a link, a script, a `node_modules/` its `.gitignore` leaves out, and a `.git` whose
`config` had a made-up token in a remote's address. In `alpine:3.22` (busybox's `tar`) and
`debian:13` (GNU `tar`):

- The copy unpacked whole with the container's own `tar -x -f - -C /workspace`, over the exec
  stream's input: every name, the link as a link, the script's run bit, each file's time, and
  the 60 MB file with the same SHA-256. `node_modules` wasn't there, and `.git/config` had the
  address without the token. A start with the 60 MB copy had its prompt in 2.6 s.
- Both images have `find`, `stat -c '%s %Y %n'`, `sha256sum`, `xargs -0` and `tar -T -`, which
  is all the Files list and its downloads use. An image without one gets a line that says which.
- A file only touched (`touch`) was told from a changed one by its checksum; a file moved out of
  `/workspace` was counted removed. (Terminals started before the list kept checksums showed it
  as changed and listed the `.git`'s files as removed: older lists, not a fault.)
- Downloads: one file of 60 MB in 0.1 s; What changed with the new, the changed, and a file
  named `-dash-name.txt`, which goes to `tar` as `./-dash-name.txt` and so is never read as one
  of its options; All with each `.git`, and `sluis-left-out.txt` naming a pipe and a link to
  `/etc/passwd`. A missing file answers 409 with `cat`'s words.
- **Found**: a cluster sends an empty piece on the exec stream as it opens. The download took it
  for its first byte and answered 200 with nothing, where a missing file should be a 409. An
  empty piece no longer begins a download, and the pretend cluster sends one too.
- A download cut off after 3 MB (`curl | head -c`) ended the container's `tar` with it.
- **Seen, not changed**: each time sluis takes hold of a running terminal again, it starts a
  new watch for its end in the container, and the one before keeps waiting there until the
  terminal ends, since an exec's program isn't ended when its stream closes. They're a `sleep 1`
  loop each and end with the terminal; a restart of sluis per hour adds one an hour.

Afterwards the namespace held only its NetworkPolicy `sluis-nothing-by-itself`: every terminal
was removed through sluis, and the throwaway file and token were deleted.

## sluis's MCP server in a terminal (2026-12-13)

How a harness in the container finds it, from each harness's own documentation:

- Claude Code takes a file of MCP servers on its command line, `claude --mcp-config <file>`,
  in the shape `{"mcpServers": {"<name>": {"command": "…", "args": […]}}}`, and starts each
  server's command as a program that talks MCP on its input and output
  (<https://code.claude.com/docs/en/mcp>). So Claude Code's start is
  `claude --mcp-config /sluis/mcp.json -- "…"`. The `--` is needed: `--mcp-config` takes
  several files, and without it the prompt is read as a second one. Claude Code then ends
  with "MCP config file not found: /workspace/Read /sluis/task.md…" and says to put the prompt
  before `--mcp-config` or after `--` (seen 2026-12-14, my first start of it on Minikube).
- Qwen Code's prompt on its command line runs once and ends unless both its input and output
  are a terminal; `-i` (`--prompt-interactive`) runs it and stays in the terminal either way
  (<https://qwenlm.github.io/qwen-code-docs/1.x/en/users/cli-reference/>), so its start is
  `qwen -i "…"`.
- Qwen Code reads `mcpServers` in the same shape from `~/.qwen/settings.json` (or the project's
  `.qwen/settings.json`)
  (<https://qwenlm.github.io/qwen-code-docs/en/users/features/mcp/>). Its kind's setup copies
  `/sluis/mcp.json` there; a kind that already has a settings file of its own merges it instead.
- MCP over stdio is one JSON-RPC message per line, with no newline inside a message
  (<https://modelcontextprotocol.io/specification/2025-06-18/basic/transports>). That's what
  lets sluis's side split the stream at newlines.

How the messages travel. Nothing in the container listens and nothing reaches out: sluis already
holds exec connections to the container, so the messages go over two more.

- **The hold.** When a terminal with a server on runs, sluis opens one exec in the container with
  its input open: a `sh` script that makes `/sluis/.mcp/new.<pid>` (a named pipe), writes its pid
  to `/sluis/.mcp/relay`, says `ready`, and then reads one line per opening from the pipe and
  passes it on. It ends when its input ends, that is when sluis lets go: at Stop, at an end, and
  when sluis stops. A newer hold takes the place of an older one through `relay`.
- **An opening.** `/sluis/mcp <server>` makes a folder `s.XXXXXXXX` with two pipes, `up` and
  `down`, and writes `s.XXXXXXXX <server> <token>` into the hold's pipe. sluis checks the token
  (`SLUIS_MCP_TOKEN`, from the terminal's Secret) and the switch, and either refuses (a file
  `refused` with its words, which the command prints and exits 1) or opens a second exec, the
  session, that writes `taken` and joins the pipes to its own stream. The command waits for one
  of the two for 15 seconds, then says sluis didn't answer.
- **A session.** What the program writes goes up the stream, one line at a time, to the agent's
  `/agent/mcp` (stateless, with the agent's token and the protocol version agreed at
  `initialize`); the answer goes back down. At most 8 sessions per terminal, 16 messages under
  way and 8 MB a line. When the program closes its input, the session writes a line of its own
  after the program's last, and sluis ends its side once every answer is written, so a program
  that asks and closes at once still gets its answers.
- **Without sluis**, the command says at once: "sluis: its MCP server isn't connected to this
  terminal now. It is while sluis runs with this terminal in its list." It knows from the
  `relay` file and, when the hold was ended for good, as Stop ends every program in the
  container, from `/proc`.

**Found while building it:**

- In a non-interactive `sh`, a program started in the background reads `/dev/null`, not the
  script's input. The session gives its input to `cat` through `exec 3<&0` and `<&3`.
- A program that wrote its questions and closed its input at once lost its answers when the
  session ended its writer with it; hence the end line and the wait.
- The end was first said on the session's error stream. On a real cluster that stream and the
  output arrive apart, so the end could come before the last answers and close the session too
  early: the program got no answers. It's a line in the output now, which comes in order.
- After Stop, the hold's pipe stayed (Stop ends every program in the container, with no time to
  tidy up), and the command waited 15 seconds for an answer that couldn't come. It now looks
  for the hold's process in `/proc` first.

**Tried on Minikube** (2026-12-13), with a backend of my own on a throwaway folder and ports, on
`debian:13` (dash), `alpine:3.23` (BusyBox) and `node:22` (dash), each with sluis's server on:

- Four messages piped into `/sluis/mcp sluis` (`initialize`, `notifications/initialized`,
  `tools/list` and a call of `count_work_items`): three answers each, 11 tools, from the real
  agent. 30 of 30 such programs in a row, across the three, got every answer.
- In the Node container, the official MCP SDK (`@modelcontextprotocol/sdk` 1.32.2, its
  `StdioClientTransport` on the command and the arguments in `/sluis/mcp.json`): connected in
  121 ms; 20 calls one after another in 44 ms; 20 at once in 25 ms.
- A wrong `SLUIS_MCP_TOKEN` is refused with words; so is a server that isn't on.
- A start with the switch off: `/sluis/mcp.json` is `{"mcpServers":{}}`, and there's no command,
  no `/sluis/.mcp` and no token in the environment.
- sluis stopped (TERM), or killed (KILL): the hold's processes and pipes went with it, and the
  command said at once that it isn't connected. Started again, it took hold again: the command
  answered within two seconds.
- Stop: the hold went, and the command says at once that it isn't connected.

Afterwards every terminal was removed through sluis, and the namespace held only its
NetworkPolicy and its ResourceQuota.

## The tools of sluis's MCP server, one by one (2026-12-14)

Asked: "Maybe it's a good idea to have a tree view of some sorts. Where you can enable/disable
different features of the mcp like different tools." Prototyped, shown, and "It looks good".

- **What they take of a context.** The agent's endpoint lists 11 tools in 31,501 characters of
  JSON (each tool's name, description and input schema, measured from `tools/list` on the
  browser tests' agent). At about 3.5 characters a token for JSON that's about 9,000 tokens of
  a program's context before it does anything. The biggest: `propose_changes` (6,056 characters),
  `show_view` (5,744), `count_work_items` (5,663), `search_work_items` (4,782). The tree says
  "about N tokens" from those sizes, which `packages/core` keeps; apps/agent's tests fail when
  one is 15% off what the endpoint lists, and say the size to put in.
- **Where it's held.** Not in the container: the program there writes MCP messages, and sluis's
  relay posts them to the agent with `x-sluis-mcp-tools`, the ticked tools by name, beside the
  agent's token. The endpoint registers those tools alone, so `tools/list` shows them alone and
  a call of another is answered as an unknown tool. A request without the header gets every
  tool, as before: that's an MCP client sluis didn't start, which has the agent's token.
- **With none registered** the MCP SDK has no `tools/list` at all and answers "Method not found".
  sluis never sends an empty list: a server without a tool on is off, and gets no session.
- **A name the server doesn't have** (a tool renamed or gone) stays in a kind's line and does
  nothing; the tree shows the tools there are, and saving from it keeps those.

## A terminal that never comes up, and the log's last lines (2026-12-14)

From the review of the branch's pull request. Tried on Minikube (Kubernetes v1.37.0), with
kubectl as Minikube's admin and then through `packages/clusters` signed in as the namespace's
`sluis` account.

- **A Job's `activeDeadlineSeconds` can be taken away while it runs.** A Job made held back with
  20 seconds, let go, and then patched with `{"spec":{"activeDeadlineSeconds":null}}` as a merge
  patch: its pod still ran 36 seconds after the Job's start, and the field was gone. A second
  patch with null answered "no change". The account's `patch` on Jobs, which the namespace's
  file gives for letting a Job go, is enough.
- **A Job that never comes up is ended at that time.** One with 15 seconds and an image that
  doesn't exist: after the deadline the Job had `Failed` with the reason `DeadlineExceeded`,
  and its pod was gone. `ttlSecondsAfterFinished` then takes the Job. So sluis gives each Job
  a time to come up (as long as an ended terminal stays, an hour at least) and takes it away
  right before it tells the lines to go on: a terminal whose image doesn't come, whose pod
  finds no place, or whose start sluis's stop cut short is ended by the cluster, since sluis
  removes nothing by itself (rule 9). Through the package, a Job was made with 3600 and the
  field was empty after `cameUp`.
- **A pod's log from its end** is `tailLines`, "the number of lines from the end of the logs to
  show"; `limitBytes` is "the number of bytes to read from the server before terminating the
  log output", so from its start. A container that wrote `line 1` to `line 3000` gave, for its
  last 60 bytes from a line's start, `line 2996` to `line 3000`.

Sources: <https://kubernetes.io/docs/reference/kubernetes-api/workload-resources/job-v1/>,
<https://kubernetes.io/docs/reference/kubernetes-api/workload-resources/pod-v1/> ("Get log of
the specified Pod", its parameters); the quotes as Minikube's own OpenAPI gives them
(`kubectl get --raw /openapi/v3/api/v1` and `/openapi/v3/apis/batch/v1`).

## A harness's own settings file (2026-12-18)

A kind of terminal carries its program's own settings as files (`PLAN.md` M31, "One New terminal
for every kind"), and its start turns telemetry off in them. Read in the docs on 2026-12-18,
nothing tried on a real start yet.

**Claude Code.** The user's settings are `~/.claude/settings.json`, and they are strict JSON: "a
`//` comment or a trailing comma is a syntax error", so sluis checks a `.json` file as strict
JSON when the kind is saved. Its keys include `env` (variables for every session), `model`,
`permissions.defaultMode`, `effortLevel` and `theme`. Telemetry: `DISABLE_TELEMETRY`,
`DISABLE_ERROR_REPORTING`, and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, which turns off both
and the rest of what isn't needed. The start puts all three in `env`. **To try:** the pages say
`env` sets variables for a session, and don't say in so many words that these three are read
from there rather than from the process's own environment; a start with a proxy that logs, or
the network set to Anthropic's address alone, would show it. `mcpServers` is no key of
settings.json: MCP servers come from `--mcp-config`, which the kind's command keeps
(`/sluis/mcp.json`), or `~/.claude.json`. `--dangerously-skip-permissions` is refused as root,
which a container's shell is; `permissions.defaultMode` is `default` in the start. The theme
picker and the trust question at the first run have no documented setting to skip them; `theme`
in the file skips the first.

**Qwen Code.** The user's settings are `~/.qwen/settings.json`. The layers, last wins: defaults,
system defaults, user, project, the system file (`QWEN_CODE_SYSTEM_SETTINGS_PATH`, or the
system's own place), the environment, and the command line. Telemetry:
`privacy.usageStatisticsEnabled` (true unless set) and `telemetry.enabled`, both false in the
start; `QWEN_USAGE_STATISTICS_ENABLED` and `QWEN_TELEMETRY_ENABLED` do the same from the
environment. Its keys include `model.name`, `tools.approvalMode` (`plan`, `default`,
`auto-edit`, `auto`, `yolo`) and `security.auth.selectedType` (`openai` for a key of an
OpenAI-compatible server). A string may name a variable as `$VAR` or `${VAR}`, so a key goes
in from the kind's Secrets and the file names it. Until 0.68.2 the kind's setup copied
`/sluis/mcp.json` over `~/.qwen/settings.json`, which would now overwrite the kind's own file;
the command names sluis's file as the system file instead, so both are read. **To try:** whether
`mcpServers` in the user file and in the system file add up, or the system file's replaces the
user's: the pages don't say how an object is merged across layers.

Sources: <https://code.claude.com/docs/en/settings>,
<https://code.claude.com/docs/en/settings-reference>, <https://code.claude.com/docs/en/env-vars>,
<https://code.claude.com/docs/en/devcontainer>,
<https://qwenlm.github.io/qwen-code-docs/en/users/configuration/settings/>.

## Qwen Code 0.30.6, read in its own code (2026-12-18)

After my first start of the Qwen Code kind answered `401 Incorrect API key provided` with a link
to Alibaba's Model Studio, the package was read: `npm pack @qwen-code/qwen-code@0.30.6`, its
`chunks/*.js`, nothing run. Its pages leave these out.

- **The server and the model.** With `security.auth.selectedType` `openai`, the address comes
  from a `modelProviders` entry whose `id` a model name matches, or else `OPENAI_BASE_URL`; with
  neither, the request went to Model Studio (`DEFAULT_DASHSCOPE_BASE_URL`,
  `https://dashscope.aliyuncs.com/compatible-mode/v1`; `DEFAULT_OPENAI_BASE_URL` is OpenAI's).
  The model, first that's set: the matched entry's `id`, `--model`, `OPENAI_MODEL` or
  `QWEN_MODEL`, `model.name`, and then its own, `qwen3.7-max` (`DEFAULT_MODELS.openai`). A
  `modelProviders` entry counts only when a model name matches its `id`, so naming no model with
  only an entry still sends `qwen3.7-max`. It never picks a model from the server: its one request
  to `/models` is a probe of a private address's context window (`probeServerContextWindow`).
  So the start's setup asks the server itself (`QWEN_CODE_MODEL_STEP` in
  `packages/core/src/terminals.ts`).
- **Its context window**, read in 0.30.6's package on 2026-12-19: `model.generationConfig.contextWindowSize` in
  `settings.json`, a number, comes first (its own docs, `configuration/settings.md`; a model from `modelProviders` takes
  it from that entry instead). Without it: what the server says, asked only at a local address (`isProbeableLocalBaseUrl`,
  `applyLocalServerContextWindowProbe`), and else by the model's name, where `/^qwen/` is 262,144
  (`findTokenLimit`; the 1M of `qwen4` is only for Qwen's own service).
- **Variables.** `loadEnvironment` reads `~/.env` and `~/.qwen/.env`, and then the settings'
  `env`, each only where a variable isn't set yet; `OPENAI_BASE_URL` and `OPENAI_MODEL` aren't
  among the ones it refuses. So `OPENAI_BASE_URL` under `env` in `settings.json` and a line the
  setup adds to `~/.qwen/.env` both count, and what's in the container's environment, a pod's texts and
  secrets, comes first. Since 2026-12-19 a Qwen Code pod has the address and the model there, not in its file.
- **Approval.** `--approval-mode`, then `--yolo`, then `tools.approvalMode`, and `auto` (a
  classifier of its own) when none is set. A folder that isn't trusted forces `default`, but
  folder trust is off unless `security.folderTrust.enabled` says so. There's no check for root.
  Reading, listing or searching outside the workspace's folders is `ask` (`getDefaultPermission`
  of its read, glob, grep and ls tools), which is why it asked to read `/sluis/task.md`; in
  `yolo` nothing asks but its own question to me (`needsConfirmation`).
  `context.includeDirectories` would add `/sluis` to the workspace, and isn't used, so its file
  search never walks into `/sluis/.mcp`'s pipes.
- **Its image.** `package.json`'s `config.sandboxImageUri` is `ghcr.io/qwenlm/qwen-code:0.30.6`:
  read from the registry without pulling it, it's for amd64 and arm64, labelled Apache-2.0 and
  built from github.com/QwenLM/qwen-code (revision `7bb85f7`, 2026-12-17), 313 MB. Node 22.23 on
  Debian bookworm, user root, Qwen Code in `/usr/local/share/npm-global/bin` on its `PATH`, with
  git, ripgrep, curl, jq, python3, rsync and socat besides coreutils and tar, so what sluis runs
  in a container is there. Its entrypoint and `qwen` as its command don't count: sluis's pod
  runs `sh -c` with its own lines.
- **The network.** A kind with no network can't start it from `node:22` (npm reaches its
  registry) nor use it from this image (it asks its server for every answer). A kind's addresses
  let DNS through to `kube-system`, so the server's addresses on 443 are enough; a server
  behind Cloudflare, as mine is, has Cloudflare's, which can change.

## A kind's addresses tried with busybox, on Minikube (2026-12-18)

For M33's kind test (taken out again on 2026-12-19), a `busybox:1.37.0` pod on Minikube (`kubectl run --rm`, in `default`):

- `nc -z -w 3 host port` prints nothing either way and exits 1 when it doesn't connect. A
  refusal comes at once (192.168.64.1:1, 0 s by `date +%s`), and an address that doesn't answer
  after the three seconds (10.255.255.1:80, 3 s). So the test says refused under 2 seconds and
  no answer from 2 on. A NetworkPolicy that drops is no answer; a plugin that rejects is refused.
- busybox has `nslookup` and no `getent`. Its answer is `Name:\tX` then `Address: IP`, which
  the start's look-up script reads already; a name that isn't found is `** server can't find
  X: NXDOMAIN`, and gives no line.
- `host.minikube.internal` is 192.168.64.1, the Mac as Minikube's machine sees it: the address a
  kind's config file names for a server on the Mac, and the one to list.
- Then sluis's own `testKind` on the `sluis-minikube` context, through `sluis`'s namespace file,
  took 5 seconds with the image there, and left no Job and no NetworkPolicy.

## This computer's address, as a cluster sees it (2026-12-19)

- A UDP socket's `connect` sends nothing: the system only picks the route, and the socket's local
  address is the one this computer would use towards that address. Measured on this Mac with Node's
  `dgram`: towards Minikube's 192.168.64.2 it's 192.168.64.1, towards an address elsewhere it's the
  Wi-Fi's own, and towards 127.0.0.1 it's 127.0.0.1. So `machine.clusterAddress` is asked towards the
  server in the context (`packages/settings/src/machine.ts`), and no list of network interfaces is
  guessed from.
- It's right where the containers' traffic leaves by the cluster's own machine, as Minikube's does. A
  cluster elsewhere reaches this computer only if its network routes back to that address.
- **Qwen Code 0.30.6 without a key**: with `selectedType` `openai` it wants `OPENAI_API_KEY` set, also
  for a server that asks for none. `loadEnvironment` takes it from its settings' `env` when it isn't
  set in the environment, and it isn't among the names left out there, so the kind's file says
  `"none"` and a secret of the kind's comes first. Read in its code, then tried on Minikube: the kind
  as Add a kind makes it, on a throwaway data folder with the chat model at `http://127.0.0.1:9931/v1`,
  got `http://192.168.64.1:9931/v1`, its test reached that, and Qwen Code answered a sum 18 seconds
  after Start, with no secret in the kind.

## A guard on a container's memory, on Minikube (2026-12-19)

- **Why one is needed**: the kubelet sets `memory.oom.group` on a container's cgroup v2 unless `singleProcessOOMKill` is on
  (https://kubernetes.io/docs/reference/config-api/kubelet-config.v1beta1/), so the kernel ends everything in it at the
  limit. The file was 1 in the container, and `/sys/fs/cgroup` couldn't be written from inside.
- **What a program sees**: `/proc/meminfo` and Node's `os.totalmem()` gave the whole machine's 6 GB in a container of 1.
  `/sys/fs/cgroup/memory.max` and Node's `process.constrainedMemory()` gave the limit, and Node had set its own heap to half.
- **A limit on Node isn't one on the container**: with `NODE_OPTIONS=--max-old-space-size=256` plain objects ended at it,
  buffers went on past 700 MB, two child processes had a limit of their own each, and Perl used 1.4 GB.
- **The guard**, with a harness of 150 MB beside each command, in Qwen Code's image:

| Container | The command | What happened |
|---|---|---|
| 4 GB | Python, 20 MB at a time as fast as it can, 3 times | Ended at 3.4 GB each time; the harness lived |
| 4 GB | Python, one text of 8 GB, 3 times | Ended at 3.5 to 3.6 GB each time; the harness lived |
| 1.5 GB | Four Node workers of one command | All ended together at 1.4 GB; the harness lived |
| 1.5 GB | Python in the harness's own process group | Ended alone at 1.2 GB; the harness lived |
| 1.5 GB | The two instant Python ones above | Got past it: the cluster ended the container |

- 900 MB of files written and read in a container of 512 MB ended nothing: the kernel's copies don't count.
- It took 50 ms of a processor in 10 seconds, and 130 ms over half the limit, where it looks every 0.05 seconds.
- **The whole of it**: a terminal through `packages/clusters` with Qwen Code 0.30.6 and a stand-in for its model, which asked
  for a Python command that takes 8 GB. The command was ended at 3.2 GB, Qwen Code was told "Signal: 9", answered, and ended
  with code 0. Qwen Code runs a command in a process group of its own.
- Debian's and busybox's `sh` ran the guard with nothing said as errors. Not tried: an image without `/bin/sleep`'s parts of
  a second, where it looks once a second.

## What a cluster gives one terminal (2026-12-19)

- A namespace's quota is `GET /api/v1/namespaces/<ns>/resourcequotas`, `spec.hard["limits.memory"]`, and a machine's room
  `GET /api/v1/nodes`, `status.allocatable.memory` and `.cpu`: quantities such as `24Gi`, `6026728Ki`, `2` or `3920m`
  (https://kubernetes.io/docs/reference/kubernetes-api/common-definitions/quantity/).
- By `kubectl auth can-i` on Minikube: my own sign-in may read both; sluis's own account neither, as its Role was. The Role
  has the quota since. Nodes are outside every namespace, so they'd need a ClusterRole, which sluis doesn't ask for.

## A container's memory, on Minikube (2026-12-19)

Asked after a terminal of mine was ended for its memory, with Memory left empty. Tried with
`kubectl create --dry-run=server` against the namespace Make it ready makes, and then for real through
`packages/clusters`:

- **Nothing said** gets the LimitRange's: limit 2Gi, request 256Mi and 100m.
- **A limit alone** is reserved whole: the cluster sets the request to the limit
  (https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/), so `memory: 6Gi` took 6 of the
  quota's 8 Gi of requests, and `12Gi` was refused: "exceeded quota: sluis-terminals, requested:
  requests.memory=12Gi, used: requests.memory=0, limited: requests.memory=8Gi". `cpu: 6` the same, against 4.
- **Both said**, request 256Mi and limit 12Gi: accepted, on a node with 6 GB.
- **A quota on `limits.memory`** needs every container to have a limit, so "no limit" can't be had in that namespace.
- **Past its limit** (`tail /dev/zero` at 256 MB): the whole container ended about two seconds after it began, sluis's lines with
  it, the pod's state `terminated` with the reason `OOMKilled`. Its files are gone then. The pod stays for the minute
  the Job has (`ttlSecondsAfterFinished`), which is how long sluis can still read why.
- **The quota full**: the refusal is in the Job's events alone, as before, and read within half a second.
