# Autark plugins

This is the list behind the plugin store in [Autark](https://openautark.com). A plugin is a folder that adds something to
Autark: a dashboard, a new tool for the agents, an answer to something that happens. Each file in [`plugins`](plugins)
names one plugin and the public GitHub repository it comes from. The plugin itself stays in its author's repository.

**You want to install one?** In Autark, open Settings › Plugins and go to "Search the store".

**Nobody reads the code of these plugins.** A program compares each folder with the rules below, and that is all.
[What that means for you](#can-i-trust-a-plugin)

## List your plugin

If you use Autark, tell your agent: "Put my plugin into the store." It has a page about this. By hand it is three steps.

**1. Put the plugin into a public repository of your own GitHub account.** What you upload on github.com carries your e-mail address
for everybody to see, unless "Keep my email addresses private" is on in your [e-mail settings](https://github.com/settings/emails).
The repository can be `maria-k/my-day`, with these files:

```
index.html
plugin.json
```

`plugin.json` holds what people see in the store. All of it is optional; without a title there, the page's `<title>` counts:

```json
{ "title": "My day", "about": "Shows what is waiting for you today.", "icon": "sun" }
```

When your dashboard is not made for phones, add `"devices": "pc"`; when it is only for phones, `"devices": "phone"`. Without it,
it shows on both.

**2. Add one file to this repository.** [Open a new file in `plugins`](https://github.com/teydra/autark-plugins/new/main/plugins).
GitHub offers you a copy of this repository first (a "fork"); say yes. Call the file
`<your GitHub name>.<plugin name>.json`, all in small letters. Maria's file is `maria-k.my-day.json`, and this is all of it:

```json
{ "repo": "maria-k/my-day", "path": "" }
```

`path` stays empty when the whole repository is the plugin. When the plugin is a folder in it, name the folder:
`"path": "plugins/my-day"`.

**3. Send it as a pull request.** Press "Propose changes", then "Create pull request".

## What happens then

- **Within minutes** a program answers in a comment on your request. Either your plugin is listed, or the comment says
  what to change. When you change the request, the next answer comes by itself. When you changed only your plugin's
  repository, close the request and open it again.
- **Your plugin shows up in Autark** after the next run of the store's program, normally within the hour.
- **For a new version you need no request.** Push it to the default branch of your repository. The store looks once a day
  and offers the new version 7 days after it first saw it. When your repository is private or your file is gone in
  between, the 7 days begin anew. The first version has no wait.
- **To take back a version that still waits,** put your folder back exactly as it was before, for example with
  `git revert`. There is no faster way for a repair either: it waits its 7 days too.
- **When a new version breaks a rule,** people keep getting the last one that fits. You get a comment on the request that
  listed your plugin.
- **To leave,** delete your file in `plugins` with a pull request from the same account. Copies people have installed keep
  working and get no more updates. The name stays yours. A plugin also leaves when its repository is deleted, made private
  or given to another account.

## The rules

The program holds every version against them.

**You**
- The repository belongs to your own account, and the request comes from that account. Organisations cannot list plugins yet.
- Your GitHub account is at least 30 days old.
- You have at most 5 plugins here. The same folder can be listed once.
- While a plugin of yours is out of the store as harmful, nothing new comes in from your account or that repository.

**Your file in `plugins`**
- It holds exactly `repo` and `path`. `repo` is the short name, without `https://` and without `.git`.
- The plugin name has at most 40 characters: `a` to `z`, digits and hyphens.
- A request adds, changes or deletes one file.

**Your title**
- At most 60 characters. The sentence in `about` has at most 200.
- It is not the title of somebody else's plugin here, also not with other capitals, signs or look-alike letters.
- It does not sound as if the plugin came from Autark or Teydra.
- No word mixes Latin letters with Cyrillic, Greek or other letters that look like them. A sign as in `kΩ` or `ΔT` is fine.

**Your folder**
- It has a page (`index.html` or `dashboard.html`), a program (`plugin.ts` or `plugin.js`), or both. A page with another name
  or in a folder is named in `plugin.json`: `"dashboard": "dist/index.html"`.
- It works as it is. Nothing is built and no `npm install` runs when somebody installs it. So built files, such as `dist`,
  belong in the repository, and `node_modules` does not.
- Have it in your own Autark first. Settings › Plugins says there in red what does not work, such as a script that cannot run.
  The store's program does not look for that.
- At most 500 files and 25 MB. The page has at most 8 MB.
- File names use only `a` to `z`, `A` to `Z`, digits, blank, dot, hyphen and underscore. With its folders a name has at
  most 180 characters, and a file lies at most 7 folders deep.
- Some names nobody can use, such as `con`: Windows keeps them for itself. The comment names each one it finds.
- No links, no submodules, no Git LFS, and no two names that differ only in capital letters.

## Can I trust a plugin?

That depends on its author, and only you can decide it. What is true for every plugin here:

- **A plugin with a program can do everything on your PC that your own programs can.** It can open, change and delete your
  files, also the ones with your sign-ins, and send them out. There is no sandbox around it.
- **A plugin with only a page can read what is in Autark,** and it could send out what it reads.
- **Nobody has read the code,** neither a person nor an AI. The store's program looks at names, sizes and the form of the
  files, not at what the code does. Being listed says nothing about whether a plugin is harmless.
- **The 7 days before a new version** give people time to notice a bad one. They help only when somebody does.
- **Installs and stars can be made up.** They are counted under keys that anybody can make.

What Autark does do: before you install, it shows what the plugin can access and links to its code. You get exactly the
files the store's program saw at that version, from the author's repository. No update installs itself.

## Report a plugin

A plugin does harm, does not work or pretends to be somebody else's? [Open an issue](https://github.com/teydra/autark-plugins/issues/new)
with its name, such as `maria-k.my-day`, and what you saw. Everybody can read an issue, so leave out passwords and personal
data. What should not be public, [write to Teydra Lab](https://teydralab.com/kontakt).

Teydra Lab can take a plugin out. Autark looks for that once a day while it runs. It then switches the plugin off on your
PC, keeps its folder and tells you why. It cannot undo what the plugin did before. If you are worried about one now, don't
wait for that: press "Pause" beside it in Settings › Plugins.

For a weakness in the store or in Autark itself, please use
["Report a vulnerability"](https://github.com/teydra/OpenAutark/security) in Autark's own repository.

---

`out.json` names the plugins that were taken out. The branch `index` is written by the program and is what Autark reads. The
program itself is public: [`services/plugins`](https://github.com/teydra/OpenAutark/tree/main/services/plugins).
