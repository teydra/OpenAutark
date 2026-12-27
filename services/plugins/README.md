# The plugin store's programs

The store is one public repository with one small file per plugin, `plugins/<owner>.<name>.json`, that says where the
plugin lies on GitHub. The programs here answer the requests that add such files, and once a day write the list every
Autark reads. **No server of ours, no secret beside the repository's own token, no person or AI in between**: the same rules
for everyone, and nobody has read an author's code, which the store says to everyone.

They live here and not in the store's repository, so that they have tests beside the app they have to agree with. The
store's workflows take them **at one named commit**: a change here reaches the store only when somebody writes the new commit
into both workflows.

| File | What it does |
|---|---|
| `answer.mjs` | Answers one request: a comment with what to change, or the merge of exactly the commit it checked |
| `run.mjs` | The daily run: heads, changed folders, versions, numbers, the list |
| `comments.mjs` | Writes the comments; started alone, what a run left to say |
| `rules.mjs` | Every rule with its sentence: ids, listing files, paths, folders, titles, owners. Request and run use the same |
| `folder.mjs`, `page.mjs` | What the store says of a folder, read as the app reads it |
| `file-list.mjs` | The file list and the hash that pins a version |
| `source.mjs` | One folder at one commit, read into a version |
| `versions.mjs` | The 7 days, and "undone means gone" |
| `counts.mjs` | Installs and stars from the signed rows |
| `list.mjs`, `state.mjs` | `plugins.json`, and what stays in it when many are gone at once; what is kept between two runs |
| `github.mjs` | The calls, and the difference between "not there" and "no clear answer" |
| `workflows/` | Templates of the store's two workflows. They do nothing in this repository |

## The store's repository

`main` holds the listing files, `out.json` and the workflows; people and `answer.mjs` write to it. The branch `index` is
written by the run alone:

```
plugins.json          the list, format 1: one entry per plugin with its exact commit and hash
files/<hash>.txt      one line per file, "<sha256> <size> <path>"; the hash is the sha256 of this text
state/plugins.json    one row per id that ever came in: the owner's number, versions that wait, the last look
state/signals.json    who used and rated what (keys, no names), and how far the rows are read
```

**Setting it up**

1. `main` gets `out.json` with `{ "v": 1, "out": [] }`, `plugins/.gitkeep` (git keeps no empty folder, and the run stops
   when there is none), and both files of `workflows/` in `.github/workflows/`, under the same names.
2. In both workflows the forty zeros become the commit of this repository to run.
3. Settings › Actions › General: workflow permissions "Read and write". When a rule protects `main`, it has to let
   `github-actions[bot]` merge. Settings › General › Pull Requests: allow squash merging, with the default message "Pull
   request title", so that no text of a stranger gets into the history of `main`.
4. GitHub writes about a failed daily run to one account only: the one that put `run.yml` there, or that changed its
   schedule last. So that commit comes from an account whose mail somebody reads.
5. The first run by hand: `gh workflow run run.yml --repo <the store>`. It makes the branch `index`; only a run that finds
   no such branch starts from nothing.

**Every day**

- *A plugin has to go:* add `{ "id": "someone.bad-one", "why": "harmful", "since": "2027-01-02" }` to `out` in `out.json`
  on `main`. Every Autark reads that file itself; the push also starts a run. The id can not be listed again while it
  stands there. `why` is exactly `harmful`, `broken` or `name`. `harmful` also stops everything new from the same account
  and the same repository, new versions of its other plugins too, for as long as the line stands; those already in the list
  stay as they are and need a line of their own when they have to go.
- *The run is red at "Say when plugins were held":* the list lost more than five plugins and over a fifth, or all of them, so
  the lost ones stand as they stood before; everything else went through. The log of "Write the list" names them. Look why.
  When it is right that they go: `gh workflow run run.yml --repo <the store> -f allow_smaller=true`. The count is made anew
  each day: once the lost ones are five or fewer, because others came back, they go without a red run.
- *A line with `harmful` goes out of `out.json` again:* look at the plugin's newest version first. It went on waiting
  meanwhile, so the next run can already offer it.
- *A run started by hand shows as cancelled:* one run works and one waits, and a newer one takes the place of the one that
  waits. Start it again.
- *The run stops because a file "cannot be read":* put the last good version of that file back. The run never starts from
  nothing by itself, because then it would forget every owner and every wait.
- *A folder rule changes in `rules.mjs`:* count `RULES` up, so that the run looks at every folder again.

## What holds against a stranger

Everything an author controls is data: read through GitHub's API at one commit, never checked out, never run, never in a
shell line. In a comment it stands only as a code span of plain letters. A commit comes only from the head of the
repository's default branch as GitHub names it, because GitHub also serves other people's fork commits under the author's
name. How the times between check and use are closed is said at the top of `answer.mjs` and `run.mjs`.

The 7 days count only while everybody can look. The run looks once a day: it sees a repository that is private or gone at
that moment and lets the days begin anew, but not one that is hidden only between two runs.

Only a clear "not there" ever ends a plugin. A server error, a timeout or a limit leaves its entry as it was.

## Tests

`node --test services/plugins/test/*.test.mjs` needs no network and no packages: `test/fake-github.mjs` stands in for GitHub.
The two tests that run the workflows' git steps need bash and are left out on a Windows PC that does not let git's bash run.

`test/folders/<case>/` are plugin folders with what has to be read from them (`expected.json`). The app's reader runs over
the same folders, so whoever changes how a plugin is read, here or in `apps/desktop/src/runtime/plugins/`, runs both. Their
bytes count: `.gitattributes` there keeps git from changing line ends.
