# llama.cpp and TanStack AI

The milestone 6 spike (PLAN.md section 14), run on 2026-11-08 against the llama.cpp server the
cluster ran then, with `@tanstack/ai` 1.2.0 and `@tanstack/ai-openai` 1.1.1. Since M27 sluis
calls whatever server Settings, AI names; what's here about llama.cpp holds for any
`llama-server`.

## The server the spike ran against

- `llama-server`, OpenAI-compatible at `<address>/v1`, with its models in a `models.ini`.
- Router mode (`--models-preset`, `--models-max 1`): one model in memory at a time. The
  chat model is `qwen3.8-27b` (`unsloth/Qwen3.8-27B-GGUF:UD-Q3_K_XL`, 64k context),
  loaded on startup. Asking for `qwen3.8-flash-next` unloads it, so this app must only
  ever ask for `LLM_MODEL` (now the Model field on the Settings page, PLAN.md milestone 24).
- **One slot**: `parallel = 1`. Section 12 gives the duplicate judge `LLM_SLOTS - 1`
  slots so chat always has one free; with one slot that's none. Milestone 7 has to decide
  this (see "Before milestone 7" below).
- At the start of the spike `/v1/models` listed the model as `unloaded` with
  `failed: true`; the first request loaded it again in about 12 seconds. A model that
  failed to load isn't retried until something asks for it, so the agent's first answer
  after that can be slow.
- Speed, from the server's own timings: about 50 tokens a second generated and 150 to
  270 a second for the prompt. A question with one tool call and an answer took 2.5 s.

## The list of models, 2026-12-05

For the settings page, which picks a model from the server's own list (PLAN.md milestone 24).
`GET <address>/models` is OpenAI's "List models"
(https://platform.openai.com/docs/api-reference/models/list): `{ "object": "list", "data":
[{ "id": "…", "object": "model", … }] }`, with the key as `Authorization: Bearer`. llama.cpp's
server answers the same at `/v1/models`. Asked on this Mac's own `llama-server` (router mode):
the keys are `data` and `object`, and each entry has `id` (here
`unsloth/Qwen4-35B-A3B-GGUF:IQ3_S`) beside llama.cpp's own (`aliases`, `status`,
`context_length` and more). Only `id` is read. A hosted server that names deployments rather
than models (Azure's) lists what it has, not what a request must name, which is why a name can
still be typed.

## The effort levels a model has, 2026-12-05

For the settings page's Effort fields (PLAN.md milestone 24). Which levels there are differs per
model, because a level is whatever the model's chat template takes: the cluster's Qwen3.8 had
`low`, `medium` and `xhigh` (the section below), and Qwen4's template takes `low`, `high`,
`xhigh` and `off`, and raises on anything else ("Unexpected reasoning effort medium. Supported
efforts are xhigh, high, low and off.").

- **llama.cpp's server says which.** `GET /props` has `chat_template_caps`, and in it
  `reasoning_effort_levels`: "the `reasoning_effort` values the template renders distinctly,
  from lowest to highest", and `reasoning_effort_rejected`, "the ones it raises on"
  (https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md, "GET `/props`";
  `common/jinja/caps.h`). On this Mac's server (build b12970), for
  `unsloth/Qwen4-35B-A3B-GGUF:IQ3_S`: levels `low`, `high`, `xhigh`; rejected `minimal`,
  `medium`, `max`; `supports_reasoning_effort: true`. An embeddings model has no levels and
  `supports_reasoning_effort: false`.
- **Where to ask.** `/props` is beside the OpenAI API, not under it: `/v1/props` is a 404. A
  server with several models (router mode) answers for one with `?model=<id>`; without it, it
  answers about itself (`role: "router"`), with no template.
- **Only while the model is loaded.** Asked about a model that isn't loaded, the server loads it
  first, which took 10 seconds here and takes the memory. `?autoload=false` stops that ("you
  can include `?autoload=true|false` in the query param to control this behavior
  per-request"): the answer is then 400, `{"error":{"message":"model is not loaded"}}`, and
  the model stays as it was. A model that sleeps (`--sleep-idle-seconds`) still answers, from
  what the server kept (`cached_props` in `tools/server/server-context.cpp`; read, not tried).
  Later the same evening both of this Mac's models were not loaded again, without my asking,
  so "not loaded" is a usual state here. That's why the page asks without loading, has a
  button that loads, and remembers what a server named.
- **The levels it names are the ones it takes, the way the agent sends them**
  (`chat_template_kwargs.reasoning_effort`): `low`, `high` and `xhigh` each answered 200, and
  `medium` answered 500 with the template's own message (the README says 400).
- **OpenAI's API has no such question.** Its model object has `id`, `object`, `created`,
  `owned_by` and `shutdown_date`, and nothing on what a model can do
  (https://developers.openai.com/api/reference/resources/models). `reasoning_effort` is a
  request field there: "Supported values are model-dependent and can include `none`,
  `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`", and which a model has is on its page
  in the docs (https://developers.openai.com/api/docs/guides/reasoning). So of a server that
  isn't llama.cpp the page offers the usual ones and says the server doesn't tell.
- **Not changed:** the effort still goes in `chat_template_kwargs`, which only llama.cpp reads.
  llama.cpp now also takes OpenAI's own `reasoning_effort` field ("If `none`,
  reasoning/thinking is disabled. Otherwise, the value is made available to the jinja
  template"), which would work on both kinds of server. Not tried.

## The context a model has, 2026-12-15

For the model calls a question gets and how much of a tool's result the model reads, which follow
from the context (PLAN.md M32, "How many model calls a question and a press get"). It differs
with each llama.cpp: `--ctx-size`, or `ctx-size` in a preset of `models.ini`. Asked on the
cluster's server (llama.cpp b12977, router mode, `qwen4-35b-a3b` started with
`--ctx-size 131072` and one slot):

- **`GET /props?model=<id>&autoload=false`** has `default_generation_settings.n_ctx`: 131072.
  That's a slot's context, the most one request can fill: llama.cpp divides `--ctx-size` among
  `--parallel` slots, and `total_slots` says how many (1 here). As for the effort levels, it
  answers only while the model is loaded: otherwise 400 "model is not loaded". The README
  documents `/props` (https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md,
  "GET `/props`").
- **Not `context_length` in `GET /v1/models`**: that's what the model was trained on, 1,048,576
  for Qwen4 and 40,960 for the embedding model, whatever the server was started with. A loaded
  model's entry also has `meta.n_ctx` (131072, the whole context, not a slot's), and every entry
  has the arguments it starts with in `status.args`, `--ctx-size` among them; neither is read.
- **A request over the context** is refused before anything runs: 400, `"type":
  "exceed_context_size_error"`, "request (140023 tokens) exceeds the available context size
  (131072 tokens), try increasing it", with `n_prompt_tokens` and `n_ctx` beside it.
- **The count of a request** comes at the end of a streamed answer when it's asked for
  (`stream_options: { include_usage: true }`, which TanStack AI's OpenAI-compatible adapter
  sends): `usage` with `prompt_tokens`, `completion_tokens` and `prompt_tokens_details.cached_tokens`.
  `prompt_tokens` is the whole prompt, the cached part included: the same request twice counted
  934 both times, with `cached_tokens` 0 and then 930. TanStack AI hands it to a middleware's
  `onUsage` once per model call.
- **OpenAI's API says neither** a model's context nor anything like `/props`, so of a server that
  isn't llama.cpp sluis takes 64,000 (`CONTEXT_WHEN_UNSAID`).

## Clearing older results with TanStack AI's compaction, 2026-12-15

What `apps/agent/src/compaction.ts` rests on, read in the packages' own code and types
(`@tanstack/ai-compaction`, https://www.npmjs.com/package/@tanstack/ai-compaction, MIT, no
dependencies of its own):

- **The version.** 1.1.1 asks for `@tanstack/ai` ^1.14.0, which isn't published (the latest is
  1.13.1, its only tag); 1.1.0 asks for ^1.5.0 and has the same middleware, strategies and
  options. The same holds `@tanstack/openai-base` at 1.2.1: its 1.3.0 asks for ^1.14.0 too. Every
  other TanStack AI package is at its latest (ai 1.13.1, ai-openai 1.3.0, ai-react 1.4.0,
  ai-client 1.5.0, ai-event-client 1.2.0, ai-utils 1.1.0).
- **What it changes.** `withCompaction` is a chat middleware; its config hook returns
  `providerMessages`, what the model is sent, and leaves `messages`, the conversation the chat
  keeps, as they were. Its `clearToolResults` keeps every message and replaces the content of each
  tool result but the newest few (`keepRecentToolResults`, 3 by default) with a stub. Not used:
  on a 32,768-token context the agent's prompt with Playwright's 25 tools takes about half, the
  room is full after two or three results, and keeping three cleared nothing (0 questions of 24 in
  the eval). sluis's own strategy (`clearOldestResults`) clears the oldest until the conversation
  is within half its room, never the newest; a strategy gets the messages, `maxTokens` and the
  estimate, not the count, so what every call takes besides the conversation is learned from
  the server's count of the first call.
- **How it counts.** `countTokens: "usage"`: the server's `prompt_tokens + completion_tokens` of
  the call before, plus the estimate of each message after its reply; the estimate alone where
  no count fits (none yet, or the list changed since). With `"usage"` and no store of the host's,
  it keeps its count and the view it cleared in memory of its own, by thread: the view grows with
  each result and is cleared again when over, so the prompt the server cached still matches
  between clearings. Made for each turn, that memory goes with it.
- **A refusal.** On a model error whose code is `context_overflow` it clears and calls the
  model again, once a call (`onModelError` and `ctx.retry()`). The OpenAI-compatible adapter
  gives that code for OpenAI's `context_length_exceeded` alone; llama.cpp's refusal (400,
  `exceed_context_size_error`, "exceeds the available context size", above) reaches it as code
  "400". `llamaAdapter` adds llama.cpp's words to the adapter's `isContextOverflow`.
- **What it sends the window.** At each clearing, `compaction:started`, `compaction:state` (with
  up to 24 messages, 4,000 characters each, before and after) and `compaction:ended` as custom
  events in the chat's stream. The panel took only its own (`takeFieldRunProgress`) and read
  none of them, so since 2026-12-15 the chat route drops them before the stream leaves the agent
  (`withoutCompactionEvents` in `compaction.ts`, exported names `COMPACTION_*_EVENT`) and logs
  one line with the counts instead (`clearedLine`: about how many tokens before, of the
  context, and after; nothing that was said).

## Reasoning effort

The model's chat template reads `reasoning_effort` from `chat_template_kwargs`:
`low`, `medium` or `xhigh` (the default; `high` means `xhigh`). It adds a line such as
"Reasoning effort is set to low. Keep your thinking brief…" before the system prompt;
`medium` adds none. `enable_thinking: false` turns thinking off.

- **TanStack AI passes `chat_template_kwargs` through.** The OpenAI-compatible adapter
  spreads `modelOptions` into the request body, so `chat_template_kwargs`, `top_k` and
  `min_p` arrive as written (checked by recording the request body with the adapter's
  `fetch` option). The prompt's token count moves with the setting too: 71 tokens at
  `low`, 41 at `medium` and 83 with none (`xhigh`) for the same question. So nothing
  needs to change on the server; `--chat-template-kwargs` isn't needed.
- `chat({ reasoning })` would send OpenAI's `reasoning_effort` field instead, which this
  template doesn't read. Use `modelOptions.chat_template_kwargs`.
- The line the effort adds sits before the system prompt, so a fixed effort keeps the
  prompt's prefix identical between requests, and llama.cpp's prefix cache works
  (`prompt_tokens_details.cached_tokens` shows it).

`CHAT_MODEL_OPTIONS` in `apps/agent/src/model.ts`:

```ts
{ chat_template_kwargs: { reasoning_effort: "low" }, temperature: 1.0, top_p: 0.95, top_k: 20, min_p: 0 }
```

These are also the server's defaults for this model (`models.ini`), so the sampling
values only make that explicit.

## How reasoning and tool calls arrive

- llama.cpp streams the thinking as `delta.reasoning_content`, separate from `content`.
  TanStack AI's compatible adapter turns it into `REASONING_START`,
  `REASONING_MESSAGE_CONTENT` and `REASONING_END` events, and the text into
  `TEXT_MESSAGE_*`. The chat panel shows "Thinking…" while reasoning events arrive and
  never shows their text (section 15).
- Qwen's template writes tool calls as `<tool_call><function=…>` XML; llama.cpp (with
  `--jinja`) parses them into OpenAI `tool_calls`, so TanStack AI sees ordinary
  `TOOL_CALL_START`, `TOOL_CALL_ARGS` and `TOOL_CALL_END` events. The model made two calls
  in one turn when asked for two things.
- A server tool runs in the agent and its result goes back in a second request as a
  `role: "tool"` message; the model then answers. Order of events for one question:
  `RUN_STARTED > REASONING… > TOOL_CALL_START > TOOL_CALL_ARGS > TOOL_CALL_END >
  REASONING_END > RUN_FINISHED > TOOL_CALL_RESULT > REASONING… > TEXT_MESSAGE… > RUN_FINISHED`.
- A client tool (`show_view`) has no server implementation, so the run finishes with the
  call pending and the browser runs it and continues the conversation.
- `chat()` needs a `threadId`. Earlier reasoning isn't sent back with the history.

## The tools go out with their own schemas, 2026-12-05

Found while looking at why the chat's model sent `"labelsMatch": "\"\""` and was refused three
times in one question (`agent-evals.md`, same date). On this Mac's server, with
`unsloth/Qwen4-35B-A3B-GGUF:IQ3_S`, `@tanstack/ai` 1.2.0 and `@tanstack/ai-openai` 1.1.1.

- **What the adapter sends.** Read from a recorded request body (the adapter's `fetch` option):
  every tool goes out as `"strict": true`, with every property in `required`,
  `additionalProperties: false`, and each optional property's type widened to `["…", "null"]`
  (an enum gets `null` as a value). That's what OpenAI's strict mode asks of a schema ("all
  fields must be required", an optional one written as a union with `null`:
  https://platform.openai.com/docs/guides/structured-outputs). The search's 19 optional fields are
  19 required ones by the time the model reads them.
- **What the model does with it.** It fills them all in. Where it means nothing it writes `null`,
  `""`, `[]`, `false`, `"None"`, or `""` with the quote marks in the value. The checks before a
  tool runs refused some of those, and for a draft's fields `null` means "clear it".
- **Measured**, by sending one recorded request twice, the second time with the tools' own
  schemas (what `z.toJSONSchema` makes of each tool's zod schema, optional fields not required):

  | | Strict, as the adapter sends it | The tools' own |
  |---|---|---|
  | The call the model wrote | `count_work_items` with 23 fields | `{"kinds":["bug"],"status":["todo","in_progress"]}` |
  | Tokens written | 349 | 73 |
  | Time | 13.7 s | 5.2 s |
  | Prompt tokens | 11,791 | 11,086 |

  One question, once each, so the times are an impression; the field count is the point.
- **The adapter has no switch for it.** Its options have `strictFallbackWarning` (a warning when a
  schema can't be made strict) and nothing that turns strict off. So the agent rewrites the
  request body on its way out: `withOwnToolSchemas` in `apps/agent/src/model.ts` wraps the
  adapter's `fetch`, and for each of the agent's own tools puts `toolParameters()`'s schema in
  place with `"strict": false`. A tool that isn't the agent's, and a request without tools (a
  title, a description), go out as they were.
- **llama.cpp doesn't need strict.** Both runs above came back as ordinary `tool_calls`, and so
  did every call of the 27 questions tried afterwards. Not checked: whether a hosted OpenAI model,
  which the settings page can also name, does worse without strict. The input is still checked
  here before a tool does anything.
- **A union at the top of a tool's input** still leaves Qwen's format with no parameters
  (`agent-evals.md`, "What the first runs found"): the tools' own schemas are objects at the top, and
  leniency for what a model writes for "nothing" is per field (`said()` in
  `packages/core/src/agent.ts`), which also keeps the MCP endpoint's SDK able to read them (it
  wants a `ZodObject` at the top).

## Before milestone 7

The duplicate judge needs chat model time. With one slot, `LLM_SLOTS - 1` is zero, so as
written the judge would never run. The choices are to raise `parallel` to 2 in
`models.ini` (each slot takes its own KV cache, and the 16 GB card is nearly full at
64k context, so the context would have to shrink, for example to 32k per slot), or to let
the judge use the one slot only while nobody is chatting. Settled on 2026-11-14 by the judge
without thinking (below): it queues behind chat like any request.

## The duplicate judge without thinking, 2026-11-14

`enable_thinking: false` in `chat_template_kwargs` turns thinking off for the judge
(`apps/worker/src/judge.ts`), with Qwen's settings for that: temperature 0.7, top_p 0.8, top_k 20,
min_p 0. The GPU writes about 51 tokens a second in every setting, so a scan's ten verdicts take
about 7 s without thinking and 22 to 36 s with it (`duplicate-scan.md`). The judge no longer waits
for `/slots` to be idle: a scan is something I'm waiting for, so it queues behind chat like any request.

## An answer in a form, together with tools, 2026-12-12

Seen on the cluster's server at the first press of a field's agent (M30, `apps/agent/src/field.ts`),
which reads with tools and answers in a form (`chat({ tools, outputSchema })`):

- **llama.cpp refuses a request that has both `tools` and `response_format`**: 400, "Cannot use
  response_format or json_schema with tools." Its grammar holds the output either to a tool call
  or to the schema, not to both. I didn't find the sentence in llama.cpp's own documentation (one
  search, 2026-12-12); it's what the server answered, to the letter.
- **TanStack AI's OpenAI adapter says it can do both in one request**
  (`supportsCombinedToolsAndSchema()` is true in `@tanstack/openai-base`, which is right for
  OpenAI's own servers), so `chat` sent them together. `llamaAdapter` (`apps/agent/src/model.ts`)
  now answers false. The engine then runs the tool loop without the form, and asks for the answer
  in a call of its own, without tools (`structuredOutput`; a middleware's `onConfig` sees it as
  `ctx.phase === "structuredOutput"`, and each call of the loop as `"beforeModel"`). With no tools
  at all there's no loop, and the answer is the one call.
- **What the model wrote to end its reading isn't sent with that last call**: the conversation
  goes up to the last tool result. So "say what you found in one sentence" in the prompt costs a
  call's worth of tokens and reaches nobody; the prompt keeps it because a call without a tool
  call is what ends the loop.
- **The model doesn't see the form**: llama.cpp turns the schema into a grammar and shows the
  model none of it. A key named `text` came back as "High — customers lose money" in a field
  meant for the reason alone. The keys are named for what they hold (`answer`, `reason`,
  `question`, `value`) and the prompt names each one.
- The judge and the chat's title are unaffected: neither sends tools with a form.
