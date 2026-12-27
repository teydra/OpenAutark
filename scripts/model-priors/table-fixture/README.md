# Recorded answers for the model table

`node scripts/model-priors/table.mts --recorded scripts/model-priors/table-fixture --out <dir>` builds a table from these
files without network. They are small excerpts for `apps/desktop/test/unit/models/model-table.test.ts`, not current facts.

- `arena.json`, `votes.json`, `arena-firsts.json`: rows and columns picked from the release of 2026-12-18 of the agent and
  the text leaderboard and from the first places (`rank` 1) of the boards table.mts names (`ARENA_BOARDS`) in the Hugging
  Face dataset [lmarena-ai/leaderboard-dataset](https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset) by Arena,
  licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: shortened, `num_rows_total` is the number of
  rows here. `votes.json` comes from the text leaderboard without style control; the table reads the one with it
  (`text_style_control`), which has the same columns.
- `epoch.csv`: rows picked from Epoch AI, "Epoch Capabilities Index", <https://epoch.ai/data/eci_scores.csv>, free to use with
  credit under the Creative Commons Attribution license. Changed: shortened.
- `llmbenchmark.html`: rows picked from <https://llmbenchmark.ai/cost-per-task>. Source: LLMBenchmark.ai, licensed
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: shortened to five columns.
- `openrouter-models.json`: the shape of OpenRouter's public model list (<https://openrouter.ai/api/v1/models>) with **invented**
  prices, days and places in Design Arena's blind votes; none of their data.
- `openrouter-aa.json`, `deepswe.csv`, `swerebench.html`: the shape table.mts records of Artificial Analysis' Intelligence
  Index as OpenRouter's Data API passes it on, of DeepSWE's results in Epoch AI's benchmark archive and of SWE-rebench's
  page, with **invented** scores and prices; none of their data.
