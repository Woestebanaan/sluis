# Embeddings model

Model: Qwen3-Embedding 0.6B. Checked 2026-11-06 against the model cards:
<https://huggingface.co/Qwen/Qwen3-Embedding-0.6B> and
<https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF>.

- **Dimensions:** up to 1024, and any output size from 32 to 1024. `config.json` has
  `hidden_size: 1024`. `embeddings.vector` is `vector(1024)`, the model's full size. Changing it
  means a new migration and embedding everything again.
- **Pooling:** last token. The GGUF card runs `llama-server -m model.gguf --embedding --pooling last -ub 8192`.
- **Instructions:** the card recommends a one-sentence instruction on queries
  (`Instruct: {task}\nQuery:{query}`) and none on documents, reporting a 1% to 5% gain for most
  tasks. Look at this again in milestone 7, when `embeddings.update` is written.
- **License:** Apache-2.0.

## One server for the chat model and the embeddings, 2026-12-05

Asked: "I installed the embedding model on llama.cpp. But they are hosted on the same address is
this correct?" It is. A llama.cpp server with several models (router mode) answers for whichever
the request's `model` names, so Settings takes the same address twice, with the chat model picked
under Chat model and the embeddings model under Duplicate detection. Checked on this Mac's
server (build b12970, `http://localhost:9931/v1`, models `unsloth/Qwen4-35B-A3B-GGUF:IQ3_S` and
`Qwen/Qwen3-Embedding-0.6B-GGUF:Q8_0`):

- `POST /v1/embeddings` with the embeddings model's name, three texts: 200 in 0.9 s from not
  loaded, three vectors, each 1,024 wide and of length 1, `usage.prompt_tokens` there. Two ways
  to say the same thing were 0.835 alike, an unrelated one 0.205.
- The server starts that model with `--embeddings` and no `--pooling`. The GGUF says it itself:
  its header has `qwen3.pooling_type = 3` (last token), `qwen3.embedding_length = 1024` and
  `tokenizer.ggml.add_eos_token = true`, and llama.cpp follows the model when the flag is left
  out. So `--pooling last` is only needed for a file that doesn't say.
- `--models-max` is 0 there (no limit), so both models stay loaded side by side and a scan
  doesn't make the server swap one for the other.

## Milestone 7

- **Text embedded:** kind, title, the parent's title and the first 2,000 characters of the
  description (`embeddingText` in `packages/core/src/candidates.ts`), with no instruction, since
  both sides of a pair are documents. `text_hash` is a sha256 of the model name and that text, so
  only new and changed items are embedded again.
- **Server:** the chart runs llama.cpp's CPU image `ghcr.io/ggml-org/llama.cpp:server-v0.5.0` with
  `--embedding --pooling last` (until 2026-11-09 also `--ubatch-size 8192 --ctx-size 8192`, as the
  model card says; see "Memory" below), and the
  `Q8_0` GGUF (639 MB) from a volume. A Job downloads it once, pinned to revision
  `370f27d7550e0def9b39c1f16d3fbaa13aa67728`, and checks its sha256
  (`06507c7b…c3e439`); the server itself has no egress.
- **Candidates:** the 8 nearest items from the other tool and the 8 nearest from the same tool,
  by cosine distance, at a similarity of at least `DUPLICATE_MIN_SIMILARITY` (0.75 by default).
  That threshold is a starting point: it hasn't been measured on this model yet, because the
  model couldn't run on the dev machine. Check it with `pnpm eval:duplicates -- --data live` once
  `EMBED_BASE_URL` reaches the cluster's embeddings Service. (`pnpm eval:duplicates` still takes it from the shell; the app's embeddings address is now on the Settings page, PLAN.md milestone 24.)

## Memory, 2026-11-09

Embedding about 3,000 sample items through a port-forward got `planner-embeddings` **OOMKilled**
at its 2 GiB limit, again and again, also with 4 texts a request. It sat at about 1.6 GiB right
after a restart. Two things ate the memory:

- **The prompt cache in RAM.** llama.cpp's server keeps finished prompts in host memory for reuse,
  `--cache-ram`, "default: 8192, -1 - no limit, 0 - disable" (`llama-server --help` in this image;
  <https://github.com/ggml-org/llama.cpp/pull/16391>). Every text we embed is new, so the cache never
  helps, and it grew with every request until the kernel killed the pod.
- **Buffers sized for throughput.** `--ubatch-size 8192 --ctx-size 8192` with the automatic 4 slots
  reserves a cache and working buffers for 8,192 tokens at once, while our texts stop near 2,600
  characters (`embeddingText`: kind, title, parent's title and 2,000 characters of description).

Now: `--parallel 1 --ctx-size 4096 --ubatch-size 512 --cache-ram 0`. One slot, because the worker
sends one request at a time. A 4,096-token context holds the longest text in any language. The
physical batch stays at llama.cpp's default: with last-token pooling the server may run one text
through in several batches (`can_split` in its server), so it needn't fit one. That leaves about
the model (639 MB), a 4,096-token KV cache (28 layers × 8 KV heads × 128 × 2 × f16, about 470 MB)
and a small working buffer, whatever the load.

The worker's `embeddings.update` holds little too: it reads 200 items at a time from the database
(`readEmbeddingInputPage`, by id), and sends at most 16 texts and 16,000 characters a request
(`EMBEDDING_LIMITS`, `textBatches`), saving each batch before the next. Before, it read every live
item with its description at once.

## Incremental, 2026-11-09

To scale to projects of a million items, every duplicate job works on what a sync changed, not on
everything, and skips finished work (`status` done or removed):

- **embeddings.update** finds what to embed with one query (`readStaleEmbeddingInputs`): open items
  with no vector, or whose revision or parent's title differs from the ones stored with the vector
  (`embeddings.item_revision`, `embeddings.parent_title`, migration 0007). A new revision with the same
  text (another state, say) only updates those two columns. Vectors of done and removed items are
  deleted, so they're nobody's neighbour.
- **duplicates.candidates** searches only open items never searched, or changed or embedded again
  since (`duplicate_scans`: the revision searched and when, against `embeddings.embedded_at`), 100 at
  a time. For each, the 8 nearest from the other tool and 8 from its own through the HNSW index
  (`neighborsOf`), plus the pairs the tool links as duplicates, with word matching's score for each
  pair found. The rules get the facts of those items only (`readScanFacts`: the items, their
  ancestors, relations and decisions). Undecided pairs with a done or removed item are dropped.
  Without an embeddings model, word matching compares every open item at once, as before, but only
  once something changed: that suits small setups only.
- **duplicates.judge** reads only pairs never judged or found again since (`computed_at > judged_at`),
  best first, and the parents and links of just those items (`readJudgeSides`).
- The sync leaves out work finished more than `SYNC_DONE_DAYS` ago (see the Jira and Azure DevOps read
  notes), and a full sync forgets such items, so they never reach these jobs.

On CPU (`embeddings.threads`, 8 since this change) the first fill embeds every open item once; later
runs embed only what each sync changed.


## The judge's budget, 2026-11-10

> **History.** Since 2026-11-14 there's no background judge and no budget: a scan judges one item's
> ten closest in one call (`duplicate-scan.md`).

Measured with the deployed embeddings model (v0.15.1) on 3,000 generated work items
(1,500 Jira, 1,500 Azure DevOps, 30 planted duplicates): the background search's rules
(8 neighbours from each tool, similarity 0.75, compatible kinds, no ancestors) give **6,623**
candidate pairs, about 2 per item. At about 10 s a pair the judge would hold the shared chat
model for **18 hours**. Raising the similarity trades duplicates for time:

| Similarity | Pairs | Judging | Planted duplicates among them |
|---|---|---|---|
| 0.75 | 6,623 | 18.4 h | 29 of 30 |
| 0.80 | 2,653 | 7.4 h | 27 of 30 |
| 0.85 | 1,064 | 3.0 h | 25 of 30 |
| 0.90 | 480 | 1.3 h | 20 of 30 |

The generated titles share templates, which raises similarity, so real projects should give
fewer pairs. Either way the count grows with the items, so no threshold makes a million items
fit. Hence `JUDGE_PAIRS_PER_DAY` (200, about half an hour of the model a day): the judge takes
the never-judged, most alike pairs first, from an index in that order
(`duplicate_candidates_to_judge_idx`), and the rest wait. A scan I ask for on one item
(`duplicates.scan-item`) judges that item's 12 closest pairs at once, outside the budget.
The embeddings server stayed at 612–620 MiB through the run (2 GiB limit), 2,420 texts in 195 s
on 8 threads.

## A model the server doesn't start for embeddings, 2026-12-11

GitHub issue 9: the Duplicate search index job failed with "The embeddings model answered 501.
Check that it's running at https://llama.smeding.cloud." The server was running. Found in its log
(the cluster's `llama-cpp` pod, read only) and in llama.cpp's source
(<https://github.com/ggml-org/llama.cpp/tree/master/tools/server>, read 2026-12-11):

- **The request named a model twice listed.** The server is in router mode with a preset
  `qwen3-embedding-8b` (`hf-repo = Qwen/Qwen3-Embedding-8B-GGUF:Q8_0`, `embedding = true`,
  `pooling = last`, `ctx-size = 8192`). Its list of models also has the download itself, by the
  name it was downloaded as, `Qwen/Qwen3-Embedding-8B-GGUF:Q8_0`, and that's the one Settings
  named. The router started it with the `[*]` options only, no `--embedding`, and it loaded with
  the model's own 40,960-token context.
- **501 is llama.cpp's "not supported".** `handle_embeddings_impl` in `server-context.cpp`
  answers "This server does not support embeddings. Start it with `--embeddings`" with
  `ERROR_TYPE_NOT_SUPPORTED`, which `server-common.cpp` sends as 501. A chat model named as the
  embeddings model answers the same. An unknown model's name is a 400 from the router
  ("model '…' not found"). `embeddingsCall` in `apps/worker/src/models.ts` now says what a 501
  means, in its own words (the server's never go to the page, as in `model-list.ts`).
- **The address had no `/v1`.** llama.cpp answers `/models` and `/chat/completions` beside its
  `/v1` exactly as under it, so the list of models and chat worked. `/embeddings` beside it is
  llama.cpp's own route (`post_embeddings`, `TASK_RESPONSE_TYPE_NONE`), and answers a list,
  `[{ "index": 0, "embedding": [[…]] }]`, a list of vectors a text: one when the model pools, one
  a token when it doesn't (`to_json_non_oaicompat` in `server-task.cpp`). `/v1/embeddings` answers
  OpenAI's `{ "data": [{ "index", "embedding": […] }], "usage" }`. sluis now reads both.
- **The 8B model's vectors are 4,096 wide**, and `embeddings.vector` is `vector(1024)`: saving
  them fails with "expected 1024 dimensions, not 4096". The model card
  (<https://huggingface.co/Qwen/Qwen3-Embedding-8B>): "Embedding Dimension: Up to 4096, supports
  user-defined output dimensions ranging from 32 to 4096", MRL support yes, normalized after. llama.cpp
  ignores OpenAI's `dimensions` field (no such key in its embeddings handler), so the worker cuts
  the vector itself: `fitEmbedding` in `packages/core/src/candidates.ts` keeps the first 1,024 and
  scales them to length 1, and pads a narrower model's with zeros, which leaves every cosine as it
  was. Rows are kept per model, so another model's vectors are made again in full.
- **Not changed, and the server's to decide:** that router has `models-max 1`, so the 8B
  embeddings model (8.1 GB) and the chat model `qwen4-35b-a3b` evict each other. The embeddings
  job after a sync, and a scan (its item embedded, then judged), each load one over the other.
