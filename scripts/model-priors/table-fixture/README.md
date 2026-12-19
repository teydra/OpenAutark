# Recorded answers for the model table

`node scripts/model-priors/table.mts --recorded scripts/model-priors/table-fixture --out <dir>` builds a table from these
files without network. They are small excerpts for `apps/desktop/test/unit/models/model-table.test.ts`, not current facts.

- `arena.json`, `votes.json`: rows and columns picked from the release of 2026-12-18 of the agent and the text leaderboard in
  the Hugging Face dataset [lmarena-ai/leaderboard-dataset](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset) by
  Arena, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: shortened, `num_rows_total` is the
  number of rows here.
- `epoch.csv`: rows picked from Epoch AI, "Epoch Capabilities Index", <https://epoch.ai/data/eci_scores.csv>, free to use with
  credit under the Creative Commons Attribution license. Changed: shortened.
- `llmbenchmark.html`: rows picked from <https://llmbenchmark.ai/cost-per-task>. Source: LLMBenchmark.ai, licensed
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: shortened to five columns.
- `aa.json`, `deepswe.csv`, `swerebench.html`: the shape of Artificial Analysis' free model list, of DeepSWE's results in Epoch
  AI's benchmark archive and of SWE-rebench's page, with **invented** scores and prices; none of their data.
