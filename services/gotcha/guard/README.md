# The brake

The brake leaves headroom for other work in the same Cloudflare account. It watches Worker calls and the rows read and written in all D1 databases together.

It takes GOTCHA's program out of the way of visitors when a count reaches a limit. The files (all texts, how, terms and so on; from stage 2 on the front page too) lie in a bucket and go on answering. **Background jobs still run, and the brake does not switch off any other service.** After midnight UTC the counts begin at 0 and the program comes back by itself once both sets of statistics are available and low enough.

| Today's counts (UTC) | What happens |
|---|---|
| 30,000 of GOTCHA | search, market, desk and writing rest; in stage 1 the front page too, because there it comes from the program |
| 70,000 of all programs together | the same as at 30,000, whoever caused it |
| 3,000,000 rows read or 60,000 rows written across the account | the same as at 30,000, until midnight UTC |
| GOTCHA suddenly grows so fast that a limit would be reached within minutes | the same as at 30,000, until it is over. A few calls are never a surge: it takes at least 500 in one minute |

The numbers stand in `decide.mjs`. The two requests are independent: either can close the place, even when the other fails. If neither calls for closing and a count is missing or invalid, the run reports an error and leaves the switch alone. In stage 1 the third such look in a row closes the place. Through 00:30 UTC an empty day can just mean the statistics are late: the brake waits without opening or counting that as an error. A daily hold lasts until at least midnight, even if a later count falls or a surge passes.

Closing never waits for the bucket. If part of the switch failed, a recorded daily hold makes the next look retry it even on low counts. If the switch is closed (even just one route) but the note is missing or says open, the brake assumes a daily hold until the next UTC midnight **from recovery**. A recorded temporary stop still ends when the surge or counting problem passes. If nothing can record a new hold, for example when a temporary stop becomes a full day and the bucket cannot be written, the timer cannot tell later that the limit was reached.

Which addresses are files stands in `addresses.mjs`, once for both stages.

**The brake looks from time to time, so it always acts a little late.** Each call was already made when it is counted, and the statistics are a moment behind.

- What stage 1 catches: a day that fills up over hours, and visitors who grow over minutes.
- What stage 1 does not catch: a flood so fast that the limit is passed between two looks, and everything that happens while the computer it runs on is off or offline.
- Stage 2 shortens that gap. It runs at Cloudflare, looks every minute, needs no computer of ours, and a rate limit in front of the program slows single callers down.

## Stage 1: without a token from the dashboard

`by-login.mjs` runs on a computer of ours with the login of wrangler. It switches the two routes of the program: a route without a program leads straight to the bucket.

    node guard/by-login.mjs --name gotcha

It ends with 0 (nothing to do), 10 (switched), 12 (closed because it cannot count) or 1 (failed, possibly partly switched). On Windows with Ubuntu, `jobs/pc.sh` starts it there.

One run looks once on a quiet day. While the call counts say that a limit could be reached soon, it looks again about every minute, for at most four minutes, so it ends before the next run begins.

The timer, every 5 minutes and after each sign-in, without a window:

    pwsh -File guard/timer.ps1 -Name gotcha -State <folder> -Wrangler <path> -NodeHome <folder>     makes it
    pwsh -File guard/timer.ps1 -Name gotcha -State <folder> -Off                                    takes it away

`-Wrangler` and `-NodeHome` are paths inside Ubuntu: the program wrangler, and the folder that holds `bin/node`. Without them it takes what is on the PATH.

In the folder: `log.txt` has one line for each run, `state.json` the last good run, and `alarm/` gets a new file when it closed or opened, when two runs in a row failed, or when runs were missing. Somebody has to watch `alarm/`.

Each good run also writes the time into `/a/brake-alive.json`, and the workflow `gotcha-guard-watch.yml` looks at it from outside.

Stage 1 is for the time until stage 2 stands, not instead of it.

## Stage 2: with two tokens

`worker.mjs` is a small program of its own at Cloudflare, `gotcha-guard`. Cloudflare starts it every minute. It switches one redirect rule: everything that is no file goes to `/busy`, before any program runs.

**Why a program of its own:** it holds a token. So it has no address and cannot be called; only the timer starts it, and the token lies in its secret store. It must never move into the program that strangers talk to.

### The two tokens

Names as the dashboard shows them, in brackets as Cloudflare's documentation calls the same right. Checked on 24 December 2026.

**Token 1, `gotcha-guard`: stays, without an end date**

| Scope | Permission | Level | What for |
|---|---|---|---|
| Entire Account (only ours) | Account Analytics | Read | count Worker calls and D1 rows |
| Specified Domains: openautark.com | Dynamic URL Redirects (Single Redirect) | Edit | the switch |

**Token 2, `gotcha-setup`: ends after 7 days, for setting up only**

| Scope | Permission | Level | What for |
|---|---|---|---|
| Specified Domains: openautark.com | Dynamic URL Redirects (Single Redirect) | Edit | makes the switch, switched off |
| Specified Domains: openautark.com | Zone Transform Rules (Transform Rules) | Edit | `/` becomes the file `/home` |
| Specified Domains: openautark.com | Zone WAF Rules (Zone WAF) | Edit | crawlers stay out of the program; the rate limit |
| Specified Domains: openautark.com | Cache Settings (Cache Rules) | Edit | Cloudflare keeps files for two minutes |
| Specified Domains: openautark.com | Config Settings (Config Rules) | Edit | agents without a browser name may come in |

No right for DNS, Workers, databases or buckets in either of them.

Tried on 24 Dec 2026 with the name gotcha-test: these rights are enough for all six rules, and the guard's token alone closes and opens the switch. (Two pages of the documentation, URL rewrite and cache rules, also name account rights; they are not needed.) If a rule ever answers 403, `rules.mjs` says FAILED for it and goes on with the others. The brake needs only the first one, and without the rule for `/` the front page stays with the program.

### Making them, click by click

1. Open https://dash.cloudflare.com and choose the account that holds openautark.com.
2. **Manage account** > **Settings** > **Access management** > **Account API tokens** > **Create token**.
3. Name: `gotcha-guard`. Under **Policies** choose **Start from scratch**.
4. **Start with an Account policy**, scope **Entire Account**: find **Account Analytics**, choose **Read**.
5. Add a second policy, a **Zone policy**, scope **Specified Domains**, `openautark.com` only: find **Dynamic URL Redirects** (search for `Rules`), choose **Edit**.
6. **Token expiration**: **No expiration**. Client IP filter: leave empty, because Cloudflare's own programs have no fixed address.
7. **Continue to summary**. It must show exactly two permissions and one domain. **Create token**.
8. The token is shown once. Put it straight into the secrets catalogue as `gotcha-guard`. Never into a chat, a file or a command line.
9. The same again for `gotcha-setup`: one Zone policy, `openautark.com` only, the five permissions of the table, each **Edit**; expiration **7 days**. Searching for `Rules` shows four of them: **Dynamic URL Redirects**, **Zone Transform Rules**, **Zone WAF Rules** and **Config Settings**. Searching for `Cache` shows the fifth, **Cache Settings**.

### Switching stage 2 on

`RULES_TOKEN` and `GUARD_TOKEN` come from the secrets catalogue into the environment of the command. From Windows into Ubuntu they pass with `WSLENV=RULES_TOKEN:GUARD_TOKEN`.

First on a test name that stands (`jobs/deploy.mjs up --name gotcha-test`). `show` only reads; `on` comes after somebody has read what it says:

    node guard/rules.mjs  show --name gotcha-test       would make / would renew / same / NO ROOM, and how many rules of others stand there
    node guard/rules.mjs  on  --name gotcha-test
    node guard/deploy.mjs try --name gotcha-test --pretend-calls 30000     -> RESTS (changed now)
        /market goes to /busy; /, /home, /7 and /home?x=1 are files; openautark.com answers as always
    node guard/deploy.mjs try --name gotcha-test --pretend-calls 5         -> refused on the same UTC day; still resting
    node guard/deploy.mjs try --name gotcha-test --pretend-calls 5         -> after midnight UTC: open (changed now)
    node guard/rules.mjs  off --name gotcha-test       this also makes room for the one rate limit

Then the real one, for the first time in the order of the next section. Switch stages only while open. Stop the stage 1 timer and let its last run finish before `rules.mjs on`: stage 2 deliberately takes the front page out of its route, which stage 1 would see as a partial closure.

    node guard/rules.mjs  show --name gotcha
    node guard/rules.mjs  on --name gotcha
    node guard/deploy.mjs up --name gotcha
    node guard/rules.mjs  check --name gotcha

After the stage 2 timer has written a fresh timestamp, delete the token `gotcha-setup` in the dashboard.

`rules.mjs` touches only rules that carry our own mark (`ref`). Rules that others made stay as they are. The zone has room for one rate limiting rule, and that one is ours: whoever needs another for openautark.com talks to us first.

That one rule looks only at the path, not the host. So it holds for every site under openautark.com: more than 20 calls in 10 seconds from one address to a path in `FAST` (addresses.mjs) wait 10 seconds. `library.openautark.com/find` is such a path. It gets a few hundred calls a day at most, so this is accepted.

### Opening the real place

`jobs/deploy.mjs up` makes the real address only when the guard has written its sign of life in the last ten minutes. It cannot see whether the rules are right, so:

1. In the dashboard: openautark.com > Security > Security rules > Custom rules. Make the rule `GOTCHA closed`: Hostname equals `gotcha.openautark.com`, action Block. Deploy it. It is on now.
2. Make the bucket `gotcha-pages`, location Western Europe: in the dashboard under R2, or with `wrangler r2 bucket create gotcha-pages --location weur`.
3. `guard/rules.mjs show`, then `on`, then `guard/deploy.mjs up`, each with `--name gotcha`. On a day on which no database of the account was used yet, the guard has nothing to count and writes nothing; step 4 changes that.
4. `jobs/deploy.mjs up --name gotcha`. If it stops with "No address yet", wait until `a/brake-alive.json` in the bucket has a new time every minute, and start the same command again. Do that after any other stop too.
5. `guard/rules.mjs on --name gotcha` once more: only now is there a route of the front page that it can free. Then `check`.
6. Switch the rule `GOTCHA closed` off. That is the opening.

### Taking the whole place down

Switch the rule `GOTCHA closed` on. It blocks files and program alike and stays until somebody switches it off. The rule `gotcha_busy` is no way to do this: the files go on answering, and the guard opens it again after midnight UTC.

## When something is wrong

- **Has the timer stopped?** Both stages write only a timestamp to `/a/brake-alive.json` after a successful run, including a wait for the first counts after midnight. A rehearsal with `guard/deploy.mjs try` never writes it. Watch this file from outside, as `.github/workflows/gotcha-guard-watch.yml` does while the repository variable `GOTCHA_LIVE` is `yes`. If it is missing or 30 minutes old, check the timer. A fresh timestamp does not guarantee that the statistics are current.
- **Is it resting now?** `/a/brake.json` shows the last recorded decision: `open`, since when, until when. After a failed run check the actual routes or rule too: the switch and note can disagree.
- **Let it go by hand:** in stage 1 `node jobs/deploy.mjs check --name gotcha` shows the routes, and the next run of `by-login.mjs` puts them right. If it should open before midnight although the limit was reached, raise the limit in `decide.mjs` and run it once with `--release`. In stage 2 switching the rule `gotcha_busy` off in the dashboard does not cancel a recorded daily hold: the guard will turn it back on.
- **The guard stopped** (Cloudflare shows failed runs of `gotcha-guard`): check the error, both counts, the rule and the note. For an expired or revoked token make a new one and run `guard/deploy.mjs up` again. A stage 1 timer started as an emergency fallback can close both routes until midnight because the front page is already detached. It cannot release the stage 2 rule.
- Setting up a second time never opens a closed brake, in neither stage.

**While it rests in stage 1**, the addresses of the program answer 404; in stage 2 they lead to `/busy`.
