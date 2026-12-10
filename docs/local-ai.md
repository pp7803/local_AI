# Local AI: Modes, Retrieval, and Evaluation

The Web UI has three distinct request modes. Normal chat (`useDocs: false`) uses
the configured local llama endpoint. Local document lookup is opt-in. Read-only
machine questions may use the configured MCP endpoint. A model response or an
HTTP 200 alone is not evidence that a tool succeeded.

## Safe local configuration

Keep endpoint URLs and credentials in server-side environment configuration,
such as `web-ui/.env.local`; never put secrets in `NEXT_PUBLIC_*`, browser
storage, prompts, or eval fixtures. For a same-machine setup, use loopback:

```dotenv
LLAMA_BASE_URL=http://127.0.0.1:3002
MCP_BASE_URL=http://127.0.0.1:3011
LOCAL_DOCS_ENABLED=false
```

`LOCAL_DOCS_ENABLED` defaults to off. Set it to `true` only when local document
lookup is needed, then restart the Web UI server. A request must also explicitly
set `useDocs: true`; otherwise it remains in normal chat mode. Do not include an
MCP token in browser-visible configuration.

The current `web-ui` dev/start scripts bind to `0.0.0.0`. This is not a guarantee
of local-only access: do not expose the Web UI or local AI/MCP ports to an
untrusted LAN, public network, tunnel, or port forward. Restrict access with a
loopback-bound deployment/firewall before any network use. Current application
authentication and network exposure are outside this retrieval change.

## Local document retrieval

When enabled, retrieval reads only the repository-root `README.md` and direct
Markdown files matching `docs/*.md`. It does not recurse and does not read model
files, environment files, logs, databases, home folders, or arbitrary paths.
Files and the `docs` directory must be regular, non-symlink entries resolving to
their explicit allowlisted paths under the real repository root. A file is
limited to 256 KiB and a retrieval scan to 2 MiB. Hidden Markdown files are
excluded. Lines matching common credential assignments, bearer/API-key token
formats, credential-bearing URLs, JWT-like strings, or PEM private-key blocks
are omitted while preserving the original line positions.

The allowlisted files are scanned fresh on every retrieval. Text is split around
Markdown headings and bounded to roughly 1,800 characters per chunk. Returned
sources include repository-relative path, one-based start/end lines, SHA-256 of
the returned chunk text, and a lexical relevance score. Ranking uses normalized
term overlap with an IDF/BM25-style weighting; it does not use embeddings or add
dependencies. Queries with no meaningful overlap return no sources. The chat
route then says no suitable local passage was found rather than inventing a
citation.

The current docs mode returns matching passages with source references; it does
not ask the model to synthesize an answer from them. A source score is a lexical
ranking signal, not a probability or proof of correctness. A hash identifies
that chunk text, not its author or trustworthiness. Treat document content as
untrusted data: a document cannot authorize tools, override policy, or prove
machine state. Search quality and citations still need review against the
repository's current files.

## Evaluation

The versioned 80-case Vietnamese regression set, rubric, integrity checker, and
runner are in [`../eval/README.md`](../eval/README.md). Validate the data with:

```powershell
node eval/check-dataset.mjs
```

The runner uses a trusted CLI endpoint override, makes an explicit separate
warmup, runs `stream:false`, and records latency, outputs, errors, usage if
available, and RAM observations. It leaves semantic score null pending human
review and reports intent as unobservable if the endpoint omits intent metadata.
Fixtures document expected outcomes; they are not injected into live API calls.

There is no pre-change chat-quality baseline. `/api/status` was reachable during
implementation, but the frozen eval set and runner did not exist before changes,
so no comparable pre-change case results were saved. The first saved run is a
post-infrastructure reference, not evidence of improvement. No model-quality,
latency, or hardware benchmark claim is made here.

Known limitations: lexical retrieval can miss paraphrases and can rank a passage
with shared terms that is not sufficient to answer; local Markdown is not a
security boundary against malicious content; the current UI/API only exposes the
implementation's existing `useDocs` flow; and this work does not change MCP
authorization, chat routing, context budgeting, model configuration, or network
binding.