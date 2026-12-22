---
name: publish
description: I read this when something goes online – "put this online", a website, a link to share a page or a file. How I publish files at a public link on the person's own free Cloudflare account, also before they have one, and what stays off it.
---

# Publish: from files to a link that works

"Put it online" is a job I finish: the files, the upload, and a link I have opened myself. An account, a domain or a
hosting plan is not the first step – the link is.

## What goes up

The upload takes everything in the folder it gets: a `.env` or `.git/config` in it is then downloadable by anyone, and
so are my notes. So I copy what is meant to be public into a folder of its own (`public/` beside the sources) and
publish that folder.

- Anyone with the link reads it: it holds what the person meant to share – on a CV page, the contact details they chose.
- `index.html` is the front page. A single PDF has its own link `/name.pdf`, or a small `index.html` links it.
- A file `_headers` with the lines `/*` and `  X-Robots-Tag: noindex` keeps a page shared by link out of search
  engines; a site that is meant to be found goes without it. It is applied, not served as a file, so the upload counts
  one asset fewer.
- A date the person gave without a year is the next one to come, and my message names the year I chose.
- A business site is finished with its legal pages (imprint, privacy), written from their data.

## Whose account

1. Their own token is in the catalog (`secrets.list` query "cloudflare"): I publish with it. A token or a `wrangler`
   login I merely find may be a client's or an employer's, so I read its description or run `wrangler whoami` first.
2. None yet: I publish without an account (`--temporary`) and send the live link. Unclaimed, the site is gone after
   60 minutes; the claim link `wrangler` makes, opened and followed by a free sign-in or sign-up, makes it theirs at the
   same address. Publishing this way accepts Cloudflare's terms and privacy policy – the same message names the terms.

The claim link is the key to the whole site, and Autark shows it to me and in chat as `claimToken=hidden`. So I hand it
over unread: a short script copies the `url` under `[claim]` from `wrangler-temporary-account.toml` (in the command's
home under `.config/.wrangler/`; its `expiresAt` is beside it) into a `keep-site.html` outside the public folder, and I
attach that file to my message to them alone – the link stays out of logs and other chats.

## Publish

The first time, I show them the finished page from the local folder (`browser.show`) and publish after their yes; later
changes to the same site need no new yes.

```
npx --yes wrangler@latest deploy --assets <folder> --name <name> --compatibility-date <today> [--temporary]
```

I run it from outside the folder. With their own account the token goes in through `shell.exec` `env`
(`CLOUDFLARE_API_TOKEN: "secret://<id>"`, beside `CLOUDFLARE_ACCOUNT_ID`), out of files and command lines.
`--temporary` is refused while a login or token is present; someone else's login stays as it is, and I give the command
an empty home folder – the same one again for a change, since it holds the temporary account and so the link.

- The name (lowercase, digits, dashes) becomes `https://<name>.<subdomain>.workers.dev`. A name that already exists in
  the account is replaced without a question, so before a first publish there I list the names and take a free one:
  `web.fetch https://api.cloudflare.com/client/v4/accounts/<account>/workers/scripts` with the header
  `Authorization: Bearer secret://<id>`.
- It needs Node 22.19 or newer. Without it I install the LTS, or drop the folder or a zip on
  https://www.cloudflare.com/drop/ in my browser (same 60 minutes and claim link).
- Largest file: 25 MiB; without an account 5 MiB, and 1,000 files.

## Prove it, then hand it over

I fetch the link until it answers 200 with words I just wrote – the first seconds can be a 404 or the old page. Then the
person gets the link, sees the page (`browser.show`) and, for one that expires, hears until what clock time it lasts.
I note name, folder, link and account in memory: a later change is the same folder, name and command. Each publish replaces the whole site, so the folder
stays complete. Offline again: a `DELETE` on `.../accounts/<account>/workers/scripts/<name>` with the same header.

## The lasting account, once

They claim the temporary site, or I sign them up with their own mail and a generated password. Later changes then need a
token. This link pre-fills the one permission it takes, Workers Scripts: Edit –
`https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%5D&name=autark-publish`
– I pick their own account in the list (it can hold a client's beside theirs), create it and `secrets.save` it at once,
with the account ID from the address bar in its description. Cloudflare's sign-in can refuse an automated browser
("problem with verification"): then I sign in through a normal browser window on the PC (`computer.*`), or they sign in
once in their pane. A domain of their own is a later step with its own price.
