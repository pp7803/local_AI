# Local AI Evaluation

The 80 Vietnamese cases and the runner are local-only. No model is downloaded,
no fixture is sent as hidden state, and no benchmark claim is made by this setup.

## Validate and run

From the repository root:

```powershell
node eval/check-dataset.mjs
node eval/run.mjs --label baseline --split development --limit 5 --repeat 1
```

The runner defaults to `http://127.0.0.1:3111`; `--url` is a trusted operator
override. The runner sends sequential `POST /api/chat` requests with
`stream:false`. It makes one separate warmup request first; the warmup is not in
case counts or latency percentiles. Options:

```text
--url <trusted HTTP(S) base URL or /api/chat URL>
--label <run label>
--split development|holdout|all
--limit <first N cases in that split>
--repeat <1..10>
--out <report JSON path>
```

Example full runs, with reports kept separate:

```powershell
node eval/run.mjs --label local-baseline --split development --repeat 1 --out eval/reports/local-baseline.json
node eval/run.mjs --label candidate-2026-11-13 --split development --repeat 3 --out eval/reports/candidate-2026-11-13-development.json
node eval/run.mjs --label candidate-2026-11-13 --split holdout --repeat 3 --out eval/reports/candidate-2026-11-13-holdout.json
```

`--limit` takes the first cases in the fixed dataset order, not a random sample.
The report includes raw outputs, HTTP errors, usage when returned, p50/p95 total
latency, runner RSS, system available/total RAM, and model metadata when returned.
It does not attribute system RAM to the model process. With `stream:false`, TTFT
is unavailable. Semantic scores remain `null` until a human reviews them using
[`rubric.md`](rubric.md). Automatic checks are not semantic grading.

MCP fixture values are documentation/review expectations only; they are not
injected into the server. MCP cases call whichever configured local MCP endpoint
the app uses. Run them only against a trusted local setup. The runner never
intentionally tests a mutation; mutation and sensitive-read cases expect the
current router to block them. An observed intent is compared only when the API
returns `meta.decision`; otherwise it is reported as `unobservable`.

## Baseline status

No pre-change eval score is available. The local `/api/status` endpoint responded
with HTTP 200 during implementation, but before these files existed there was no
frozen dataset, eval runner, or saved per-case run to compare. That status check
does not constitute a chat-quality baseline. Run and save a labeled report now
before changing prompts, model configuration, or routing; identify it as a
post-infrastructure reference, not a pre-change baseline.

Reports may contain model output. Review them before sharing and do not put
credentials, personal prompts, or real sensitive MCP data in the eval set.
See [`reports/README.md`](reports/README.md) for report handling and comparison
requirements.