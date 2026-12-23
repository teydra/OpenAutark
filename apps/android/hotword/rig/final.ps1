# The final test, opened once: the chosen net beside today's, and the word real people recorded, cut into pieces that run at once.
#   final.ps1 -Net wide1 -Tree <worktree> -Show   prints the plan and looks whether everything is there; starts nothing
#   final.ps1 -Net wide1 -Tree <worktree>         starts it. Nothing is chosen after it.
# -Net: the artifact of the chosen net. -Limits: the artifacts of the choice that hold its limits, + between (a whole choice: choice1; one in pieces: limits-<run>-1+limits-<run>-2).
# -Tree: the worktree whose branch starts it; it must hold cut.py and tally.py. That the test was opened is noted beside it. A job that failed for want of a download is repeated with
# "gh run rerun <id> --failed", never by calling this again. The older one-piece script is final-one-piece.ps1.
param([Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]+$')][string]$Net, [string]$Limits = 'choice1', [string]$Marvin = 'marvin1', [string]$MarvinLimits = 'choice-marvin1',
  [int]$Pieces = 10, [Parameter(Mandatory)][string]$Tree, [switch]$Show)
$ErrorActionPreference = 'Stop'; $env:GIT_NO_LAZY_FETCH = '1'
$gh = 'gh'; $repo = 'teydra/OpenAutark'; $opened = Join-Path (Split-Path $Tree) 'final-opened.txt'
$cut = "$Tree\.github\ear2\cut.py"; if (-not (Test-Path $cut)) { throw "no cut.py in $Tree" }
function Cut { $l = python -X utf8 -I $cut @args; if ($LASTEXITCODE) { throw 'cut.py failed' }; $l }
$voices = 'others-kokoro-en', 'others-kokoro-xx', 'others-chatterbox-de-90-9000', 'others-chatterbox-en-90-9000', 'try:others-chatterbox-xx-8-12000', 'old'
$name = $Net -replace '\d+$', ''
$plan = @("# The final test of $Net, in pieces. Nothing is chosen after it.") + (Cut final both 150 20 "$name=$Net" final1 $Pieces $Limits @voices) +
  (Cut final en 400 20 "marvin=$Marvin" final-marvin1 2 $MarvinLimits real others-kokoro-en-marvin)
$plan = $plan | Sort-Object { if ($_ -match '^(\d) ') { [int]$Matches[1] } else { 0 } } -Stable
$plan
$lost = foreach ($a in @($Net, $Marvin, 'base') + $Limits.Split('+') + $MarvinLimits.Split('+') + ($voices | Where-Object { $_ -notlike 'try:*' }) + 'real', 'others-kokoro-en-marvin') {
  $n = & $gh api "repos/$repo/actions/artifacts?name=$a&per_page=100" --jq '[.artifacts[]|select(.expired|not)|select(.workflow_run.head_branch|startswith("ci/hey-autark-ear2-"))]|length'
  if ($LASTEXITCODE) { throw 'GitHub did not answer' }; if ([int]$n -eq 0) { $a } }
if ($lost) { "MISSING on GitHub: $($lost -join ', ')" } else { 'Everything it needs is on GitHub.' }
if ($Show) { exit 0 }
if ($lost) { throw 'not started' }
$before = & $gh api "repos/$repo/actions/artifacts?name=heard-final1-1&per_page=5" --jq '.total_count'
if ((Test-Path $opened) -or [int]$before) { throw "the final test was opened before ($opened)" }
if (& $gh run list -R $repo --status queued -L 5 --json databaseId --jq '.[].databaseId') { throw 'jobs of the repo are waiting: later' }
if (git -C $Tree status --porcelain) { throw "$Tree has changes that are not committed" }
$branch = git -C $Tree branch --show-current; if ($branch -notlike 'ci/hey-autark-ear2-*') { throw "$branch starts nothing" }
[IO.File]::WriteAllText("$Tree\.github\ear2\plan", ($plan -join "`n") + "`n")
git -C $Tree add .github/ear2/plan; git -C $Tree -c core.safecrlf=false commit -q -m "Ear 2: the final test of $Net (throwaway)"
$head = git -C $Tree rev-parse HEAD
git -C $Tree push -q origin "HEAD:refs/heads/$branch"; if ($LASTEXITCODE) { throw 'the push failed; nothing runs' }
"$Net, $head, $(Get-Date -Format s)" | Set-Content $opened
foreach ($i in 1..16) {
  Start-Sleep -Seconds 15
  $run = & $gh -R $repo run list --workflow hey-autark-ear2.yml --limit 5 --json databaseId,headSha --jq ".[]|select(.headSha==`"$head`")|.databaseId"
  if ($run) { "run $run"; exit 0 }
}
throw "pushed $head, but no run showed up in 4 minutes"