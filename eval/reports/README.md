# Evaluation Reports

No pre-change score is recorded: the local status endpoint was reachable, but a
frozen set and runner did not exist before this implementation, so there is no
comparable pre-change chat run. Do not label a status response or a hand-picked
prompt as a baseline.

Create dated, labeled JSON reports with `eval/run.mjs`. Keep separate reports for
development and holdout splits. Record changes to model file/hash, binary,
prompt version, context/output limits, temperature, top-p, thread count, and
machine load alongside the generated report when those values are known. The
runner intentionally leaves unqueried model configuration and model hash null
or explicitly unknown.

The runner stores outputs in reports when `--out` is used. Treat report files as
local data, inspect for accidental sensitive content before sharing, and do not
commit reports containing private user or machine data. No report currently
contains benchmark results.