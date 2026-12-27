# Configuration reference

The config is JSON. These layers are applied in order, later ones overriding earlier ones:
1. the script's built-in defaults;
2. the user config `~/.claude/foreman/config.json` (the environment variable `FOREMAN_CONFIG` changes the path);
3. the project config `<project dir>/.claude/foreman.json` (it overrides the user config; see "Project config: overrides the user config" at the end).

It has these parts:

| Part | What it answers |
|---|---|
| `language` | Which language foreman uses (see "language" below) |
| `dispatch` | How the plugin hands off work: whether to do it on its own, discussion rounds, time limits and so on |
| `agents` | Which agents there are and how to reach them |
| `modules` | Written by scene: `default` is the default setup, and other scenes list only what they change. In each setup: which candidates each cell of each task type has, who is required, and with what effort; how many seats each discussion and review level uses, and whether a review adds a gap seat |

How to reach an agent goes only in `agents`; who gets what goes only in `modules`.

**Layout**: in `modules`, each candidate goes on one line (`{ "agent": …, "effort": …, "required": true }`), `seats` and `gap` take one line each, other objects of plain values also fit on one line, and the rest is indented as usual. The scripts use this layout whenever they write the config file themselves (migrations, the first-run config); the `layout` command rewrites an existing user or project config this way without changing the content (see `references/cli.md`), and `/foreman:setup` suggests it. Use the same layout when editing by hand, since it is easier to read; a different layout still loads fine.

Example:

```json
{
  "agents": {
    "gpt-6.1-sol": { "type": "codex cli", "model": "gpt-6.1-sol" },
    "gpt-6-astra": { "type": "codex cli", "model": "gpt-6-astra" },
    "glm-5.3":     { "type": "opencode cli", "model": "opencode-go/glm-5.3" },
    "deepseek-v4-pro": { "type": "api", "base_url": "https://api.deepseek.com", "api_key_env": "DEEPSEEK_API_KEY", "model": "deepseek-v4-pro" }
  },
  "modules": {
    "default": {
      "discuss": {
        "simple":  "claude code",
        "normal":  [{ "agent": "gpt-6.1-sol", "effort": "high" }, { "agent": "glm-5.3" }],
        "complex": [{ "agent": "gpt-6-astra", "effort": "max", "required": true }, { "agent": "glm-5.3" }, { "agent": "deepseek-v4-pro", "effort": "max" }],
        "seats":   { "simple": 2, "normal": 4, "complex": 3 }
      },
      "run":    { "simple": "claude code", "normal": "claude code", "complex": [{ "agent": "gpt-6.1-sol", "effort": "max" }] },
      "review": { "simple": [{ "agent": "gpt-6.1-sol", "effort": "medium" }], "normal": [{ "agent": "gpt-6.1-sol", "effort": "high" }], "complex": [{ "agent": "gpt-6-astra", "effort": "max", "required": true }],
                  "seats": { "simple": 1, "normal": 2, "complex": 2 },
                  "gap":   { "simple": false, "normal": false, "complex": false } },
      "image":  { "generate": [{ "agent": "gpt-6.1-sol", "effort": "medium" }], "draw": [{ "agent": "gpt-6-astra", "effort": "max" }] }
    }
  }
}
```

Where the text below says "a cell", "`seats`" or "`gap`", it means what is written in one scene; without scenes, that is what's in `modules.default`.

## language

The top-level `language` sets the language of foreman's instructions, messages, session reminders and web board: `"en"`, `"zh-Hans"` or `"auto"` (follow the system). Only the user config counts; in a project config it is ignored, with a notice. `/foreman:setup` asks for it the first time and writes it; `language --set` changes it (see `references/cli.md`).

The `FOREMAN_LANG` environment variable overrides it. Without the key, for a config that exists but has never had a language chosen, foreman goes by the language `models.md` was created in (its default first heading); after that, and with `"auto"`, by the system language (`LC_ALL`, `LC_MESSAGES`, `LANG`, then the system locale; on Windows that's the regional format), and English if nothing tells. A value it can't read counts as `"auto"` and shows a warning. The labels in the terminal live view and `status` are English in both languages.

## dispatch

| Setting | What it does | Default |
|---|---|---|
| `confirm` | Where Claude stops to ask the user first: before a discussion, handoff or review starts, before acting on the results of a discussion or review, and the two confirmations of hard rule R4 (the role assignment and the image route). The form, values and defaults are in "Pause points" below | see "Pause points" |
| `watch` | The live-view switches, written as `{ "terminal": true, "web": false }`; write both of these, and `web_open` may be added:<br>`terminal`: the terminal live view while the web board is off. With `web` `false` and `terminal` `true`, a terminal tab opens and the terminal panel comes up once work goes to another model (hands-on work, resumes, discussions, reviews) and has started; with `terminal` `false` nothing opens by itself. With `web` `true` only the web board is used, and no terminal live view opens by itself. Either way, `/foreman:watch` shows the terminal view when you want it.<br>`web`: the web board, a star map in the browser of every Claude Code conversation on this computer and its handoffs. When `true`, every handoff first gives a web link in the conversation, then starts the work, and you open the link in your default browser; `/foreman:watch` gives one too. One board server is shared by every conversation on this computer; it starts in the background the first time it's needed, exits after 30 minutes with nobody looking and nothing running, and also when the plugin is removed or updated. It takes about 100–130 MB of memory, and its browser tab about 60–90 MB; `/foreman:setup` decides from the memory (off when under 8 GB in total or under 2 GB available).<br>`web_open`: may be left out, which means `false`. When `web` and it are both `true`, the first handoff of each conversation makes the script open that conversation's board in your default browser; the same conversation doesn't open it again (after closing the tab, use the link in the conversation; a conversation with no handoff for over a week opens it once more on its next one). Only the user config counts; in a project config it has no effect. Versions 1.2.2 and earlier can't read a config with this key, so upgrade every copy of foreman on the machine together.<br>The old form (`watch` as `auto` or `off`, plus a separate `web`) still reads; the first load backs the file up and rewrites it in this form | `{ "terminal": true, "web": false }` |
| `intro` | The first time the live view opens for a newly dispatched conversation, play a short intro first: the model's pixel avatar, "Starting …" and a few jokes, 5 seconds for one model and 10 for a discussion. Any key skips it, and it wraps up at once if the run finishes early. Resumes (the next round of a discussion, a rework) don't get one. The avatar is picked by keywords in the model name (gpt, deepseek, glm, kimi, qwen, mimo, minimax, gemini, claude and so on), with a ??? avatar for anything else. `false` turns it off | `true` |
| `discuss_max_rounds` | The most rounds one discussion can have (round 1 plus later resumes), counted per participant; the script refuses resumes beyond it | `2` |
| `timeout_min` | Total time limit for one run, in minutes | `480` |
| `stall_min` | How long without activity counts as stuck, in minutes (0 turns it off). Codex: no events and no command running; API: no data at all in the stream; opencode: no events at all; pi: no events and no tool running | `40` |
| `busy_ask_min` | Once an API agent has been queued this many minutes because its service is busy, Claude decides whether to stop it (0 turns this off) | `2` |
| `runs_dir` | Run directory (or the environment variable `FOREMAN_RUNS_DIR`). Dispatch plans are kept in its `plans/` folder | `~/.claude/foreman/runs` |

### Pause points
`dispatch.confirm` sets where Claude stops to ask the user first. Only the user config can set it; project configs and preference files can't change it.

```json
"confirm": {
  "discuss": { "start": "auto", "adopt": "complex" },
  "run":     { "start": "auto" },
  "review":  { "start": "auto", "adopt": "normal" },
  "roles": "auto",
  "image": "ask"
}
```

| Point | When it asks | What the pop-up shows | Options |
|---|---|---|---|
| `discuss.start` | Before starting a discussion on its own | The topic, the level, which models and why | Start / Change the models or level / Don't do it |
| `run.start` | Before handing off work | The task, the level, who gets it and why | Start / Change the models or level / Don't do it |
| `review.start` | Before starting a review on its own | What is reviewed, the level, which models and why | Start / Change the models or level / Don't do it |
| `discuss.adopt` | After ruling on a discussion, before acting on the conclusion | Whether each point is adopted and why, and how they will be combined | Combine as shown / I'll change it / Adopt none |
| `review.adopt` | After checking the findings, before fixing or rework | What happens to each finding, and the rework plan | Rework as shown / I'll change it / No rework |
| `roles` | Before starting role mode at level 2 or 3 of a discussion or review | The assignment table, see "Confirming the assignment" in `references/roles.md` | See that section |
| `image` | Before work starts on each new graphic deliverable | The image route; the final image waits for approval, see `references/image.md` | See that file |

**Values**
- The five points: `"auto"` doesn't ask and goes ahead, with one sentence in the reply when it starts; `"ask"` always asks; a level, `"simple"`, `"normal"` or `"complex"`, asks at that level and above (`"complex"` only at level 3).
- `roles` and `image` take only `"ask"` or `"auto"`; they are the two confirmations of hard rule R4.
- The whole setting can be written as `"confirm": "ask"` (ask at every step) or `"confirm": "auto"` (fully automatic), which sets all seven to that value.
- Anything left out uses the set above, in old configs too. The filled-in values live only in memory; the plugin doesn't rewrite the config file in normal use.
- When you run `/foreman:setup`, it uses `confirm --write` to write all seven items into the user config at their effective values, expanding the short form too; the values written are the ones already in effect, so nothing changes in how foreman behaves. The old `dispatch.auto` is no longer used: whether Claude Code asks before starting depends only on the three `start` points, a leftover `dispatch.auto` does nothing, and setup removes it.
- `effective.dispatch.confirm` in the `config` output is the filled-in result; go by it.
- `/foreman:setup` offers three sets: the default (above), fully automatic, and ask at every step.

**When not to ask**
- What the user names themselves (`/foreman:run`, `/foreman:discuss`, `/foreman:review`, or plainly asking to hand something off, discuss it with other models or have it reviewed) isn't asked about again before it starts.
- Level 0 is never asked about: it isn't handed off and has no outside views to combine. A cell set to `"claude code"`, which uses no outside model, isn't asked about before starting or before acting on the results either.
- When nothing is going to be done on the strength of the conclusion (the user only asked for advice, say, so the conclusion is the deliverable), there's nothing to ask about before acting on it. When a level 1 question does lead to work and the point before acting asks, the pop-up gives the gist of the answer and what will be done.

**How to ask**
- "Ask the user" means the host's own way of asking; in Claude Code that is a pop-up (AskUserQuestion). When there is no question tool but the user is in the conversation, set the content out in the reply, ask, and wait for the answer.
- Put what the user needs to see in the pop-up text itself (the user may not see the reply), with the recommended option first.
- Combine whatever is due at the same moment into one pop-up, such as starting a discussion and the role assignment, or the image route and the role assignment.
- When the user changes Claude's conclusions before they are acted on, go with the user's version; "don't give in because someone insists" applies to outside models, not to the user. When the user picks "Adopt none" or "No rework", do that and say so in the report.
- When nobody can answer (an unattended automated run, for example), the five points count as `"auto"`; say in the report which points would have asked and what was done. `roles` and `image` follow those two files.

**Alongside older versions**: 1.2.x only reads `{ "roles": …, "image": … }` and reports a confirm format error on the new form. If an older version of the plugin is still on the same computer (an old package uploaded to the desktop app, for example), upgrade it before changing the form; without new keys, both versions can read the config.

## agents

- Each key is the agent's **ID**, used by `modules` and `--agent`. Naming it after its model works best.
- IDs may only use letters, digits, `.`, `-` and `_`, must start with a letter or digit, and can't be `claude`, `claude code` or `self`.
- `type` decides how it's reached and which settings it takes. There are six types, and you can have several agents of one type, each with a different model.
- Codex isn't required. With no agents at all, Claude does everything itself.

**`type: "codex cli"`** (the Codex CLI on this machine)

| Setting | What it does | Default |
|---|---|---|
| `model` | Model | If not set, uses `~/.codex/config.toml` |
| `bin` | Path to the codex executable or `codex.js` (or the environment variable `CODEX_BIN`) | Found automatically |
| `max_parallel` | How many runs this agent may have going at once, across all groups and sessions (see "Splitting work to run in parallel" in `references/run.md`) | `4` |
| `sandbox` | Sandbox for each of `run` / `review` / `discuss`: `read-only` / `workspace-write` / `danger-full-access`. With `read-only` for discussions and reviews, the OS sandbox blocks writes (the result's `readonly` is `sandbox`); otherwise only the rules and a snapshot comparison afterwards hold it back (`audited`). On Windows, Codex's default elevated read-only sandbox may fail to start even file-reading commands; see below | All `null` (use Codex config) |
| `approval` | Approval policy: `never` or `on-request` | `never` when not set: runs are unattended, so nobody can approve. A command blocked by the sandbox fails straight back to the model; a broken sandbox needs fixing, see "When Codex's sandbox won't start" below |

In discussions and hands-on work (resumes and image tasks included), Codex can search and read web pages: when your `~/.codex/config.toml` doesn't set `web_search`, the script adds `-c web_search="live"` (live search); any value you set (at the top level, in a profile or under `[tools]`) stands, and when it's `"disabled"` the prompt doesn't mention going online either. Reviews don't get it. Web search runs on Codex's servers, so the read-only sandbox doesn't stop it.

### When Codex's sandbox won't start
Symptoms: every command in a task handed to Codex fails with `windows sandbox failed`, `helper_unknown_error`, `setup refresh had errors` or `Failed to create unified exec process`, and `notes` in the result says the sandbox is broken. The most common cause is that Codex's default elevated sandbox on Windows has a broken setup (it needs a one-time setup with administrator rights).

Run `check`: for each sandbox mode the task types actually use, it runs an echo with `codex sandbox`, with no model call and no cost, and fails with the fixes listed if the sandbox is broken. Pick one:
1. On Windows, set `sandbox = "unelevated"` under `[windows]` in `~/.codex/config.toml`. `check` tries this too and says so when it works.
2. Redo the setup per Codex's Windows sandbox instructions (usually needs administrator rights).
3. In the foreman config, set the matching task under `agents.<ID>.sandbox` to `"danger-full-access"`: no sandbox, Codex can read and write the whole machine, held only by the brief and the diff review afterwards.

Don't fix it by changing `approval`. Codex 0.162 has two approval values: `never` (a blocked command's failure goes straight back to the model) and `on-request` (the model decides when to ask for approval). Nobody can approve in a handed-off task, so foreman uses `never` by default; with a broken sandbox neither value can run commands. Also, `workspace-write` has no network access by default, so tasks that install dependencies fail; if needed, turn on `network_access = true` under `[sandbox_workspace_write]` in the Codex config.

**`type: "opencode cli"`** (the Opencode CLI on this machine)

| Setting | What it does |
|---|---|
| `model` | Required, written as `provider/model`, for example `opencode-go/glm-5.3`. Anything `opencode models` lists works |
| `bin` | Optional path to the opencode executable. Found automatically by default |
| `max_parallel` | Optional; `4` by default |
| `run_access` | Optional; lets it do hands-on work: `"edit"` reads and writes files in the project directory only, with no commands; `"shell"` can also run commands. Without it, the agent can't be in a `run` or `draw` cell or be named for hands-on work |

Sign-in and keys are handled by opencode itself (for OpenCode Go, sign in first by running `/connect` in opencode); the plugin doesn't touch them. For discussions and reviews the script gives opencode a read-only agent with the read, search and list tools: it can look through the project's code itself, but can't run commands or change files. In discussions the agent also gets opencode's `webfetch` (read a web page), plus `websearch` (search the web) when you've set up a web search provider in opencode (`"websearch": {"provider": "random"}` in its config, or a provider you name). Without one, `websearch` isn't allowed: opencode would stop to ask which provider to use, a headless run can't answer, and the whole round would fail. The script checks with `opencode debug config` before dispatching. Reviews get none of these. For a review of changes (`diff`), the script works out the changes with git and attaches them; for existing files it only gets the paths and reads them itself.

The injected agents' names get a random suffix on every run (for example `foreman-run-1a2b3c4d`; the report-format repair round in the same run uses the same suffix). So a same-named agent written ahead of time in your own `OPENCODE_CONFIG_CONTENT` or in the project or global config can't override their permissions; entries such as `foreman-discuss` that you write there are kept as they are and have nothing to do with the injected agents.

For hands-on work, the injected agent can write files, and at the `shell` level run commands too; both levels get `webfetch`, and `websearch` when a web search provider is set up. opencode has **no OS sandbox**:
- at the `edit` level it can't write outside the project directory and has no tool for running commands;
- at the `shell` level its commands run with your account's permissions and can reach the whole machine.

opencode decides where a write goes from the path as written, so the write rules injected for hands-on work allow everything first and then forbid these paths one by one:
- symbolic links, and junctions on Windows, wherever they point and whether or not their target exists: no write may go through a link, so to change the files a link points to the agent has to use their real paths. Before handing off the work, the script scans the project for them. Folders that can't be listed, and folders left unscanned once a project passes 300,000 files and folders, are blocked as a whole; when there are too many links to fit in the rules, they're merged into blocking their parent folders. The result's notes say when any of this happens. If the merging would reach the project root, or a link at the project root has a name that can't go into a rule (such as one starting with `~` or containing `$HOME` or braces, which opencode expands or replaces), opencode isn't started. It isn't started either when your own `OPENCODE_CONFIG_CONTENT` plus the injected config would pass the length limit for one environment variable.
- protected folders and files: the `.git`, `.claude`, `.opencode`, `.codebuddy`, `.gemini`, `.agents`, `.agent`, `_agents`, `_agent`, `.pnpm` and `.pnpm-store` folders and `opencode.json` and `opencode.jsonc`, at any depth in the project. The exception is files under `skills/` in `.agents`, `.agent`, `_agents` and `_agent`: a skill's instructions, scripts and references can be written (agy reads a skill as a prompt only when it uses it, and never runs anything there on its own); the folders themselves, files placed directly in them (such as `hooks.json` or `mcp_config.json`), any subfolder other than `skills/` (such as `plugins/` or `rules/`) and any protected folder inside `skills/` stay protected. When a link in a protected location points somewhere else in the project (even to a file that doesn't exist yet), that target is protected too, so the linked config can't be changed through its real path. Also protected are the git metadata and hooks folders git actually uses (found with `git rev-parse` and resolved the way the system does, links first and then `..`; opencode isn't started if that can't be worked out) when they're inside the project, and git worktrees registered inside the project (opencode's `worktree_remove` is checked against the write permission, so turning it off by name doesn't stop it). Writing there would change git hooks, Claude Code's settings or an agent's config, which run later; the two pnpm folders hold hard links into pnpm's global store, so changing them would change the store too.
- paths outside the project directory: absolute paths (starting with `/`) and paths starting with `..`, such as the rest of the repository when the work runs in one of its subfolders. opencode matches rules against paths relative to the project directory, so writing a project file by its absolute path isn't affected. opencode's worktree tools, `worktree_remove` and `worktree_create`, are turned off too.
- on Windows, paths containing `~` or `:`, so 8.3 short names and NTFS stream names can't get around the rules above.

Other hard links, and links created while the work runs, aren't covered; macOS and Linux haven't been checked on a real machine yet.

The `edit` level also turns off opencode's formatters (it injects `formatter: false`, which also covers formatters set in the project's `opencode.json`), because they run commands after each write; the `shell` level keeps them.

Both levels take a change snapshot before starting (`--no-snapshot` isn't allowed), and reviewing the diff afterwards is the check.

**`type: "pi cli"`** (the Pi CLI on this machine, npm package `@earendil-works/pi-coding-agent`)

| Field | Meaning |
|---|---|
| `model` | Required, as `provider/model`, such as `deepseek/deepseek-flash`. Anything `pi --list-models` lists works |
| `bin` | Optional; path to the pi executable or its `cli.js`. Found automatically by default |
| `max_parallel` | Optional, default `4` |
| `run_access` | Optional, as for opencode: `"edit"` or `"shell"`, user config only. Without it, the agent can't be in a `run` or `draw` cell or be named for hands-on work |

Sign-in and keys are handled by pi itself (`/login` inside pi, or the provider's API key environment variable); the plugin doesn't touch them. pi has no permission system of its own, so every call from the script:
- enables only the tools the task needs: read, search and list for discussions and reviews; edit and write added for hands-on work at `edit`; running commands added at `shell`;
- injects foreman's guard extension, so file tools can't reach paths outside the project directory (commands at `shell` aren't limited by it);
- doesn't load your installed extensions, skills, prompt templates, MCP servers or the project's `.pi` settings; the project's AGENTS.md / CLAUDE.md are read as usual;
- keeps sessions in pi's default location, so `/resume` inside pi finds them too.

Like opencode it has no OS sandbox, and both levels take a change snapshot before starting.

**`type: "agy cli"`** (Agy CLI on this machine, that is Google Antigravity CLI, command `agy`)

| Field | What it does |
|---|---|
| `model` | Required, the model family, such as `gemini-3.8-flash`. agy puts the effort in the ID suffix (`gemini-3.8-flash-high`); the plugin splits it off for display and adds it back when dispatching, and the level goes in the cell's `effort`. A full ID with no `effort` still works |
| `bin` | Optional, the path to the agy executable. By default it's looked up on PATH, and on Windows also at `%LOCALAPPDATA%\agy\bin\agy.exe` |
| `max_parallel` | Optional, default `2`: the plan quota is counted in 5-hour windows, and many parallel calls tend to hit the limit together |
| `run_access` | Optional, as for opencode and pi: `"edit"` or `"shell"`, user config only. Without it, the agent can't be in a `run` or `draw` cell or be named for hands-on work |

It takes part in discussions and reviews, and does hands-on work once `run_access` is set. agy handles its own sign-in; the plugin doesn't touch it. agy can't load an extension per call, so the plugin keeps a guard in foreman's own folder, adds it with `--add-dir` every time it starts agy, and controls the tools through that hook:
- A guard must be installed first (`agy-guard install`; `/foreman:setup` asks for the user's consent first): it writes a `hooks.json` (one `foreman-guard` entry), a launcher and the guard script to `agy-guard/.agents/` in the foreman state folder. That folder loads only in agy runs foreman starts, so the user's own agy CLI and the Antigravity desktop app don't run the guard; if the user resumes a conversation foreman created, it loads there too, and with no policy every tool is blocked. An older entry in the global `~/.gemini/config/hooks.json` is backed up and removed at the next agy dispatch or `agy-guard install`. agy 1.5.30 or later is required; older versions aren't dispatched;
- A self-check before every dispatch: if the project (from the working directory up to the repository root, plus each `--add-dir`) has agy hooks, MCP or plugin config in `.agents` or a similar folder, or agy would also load hooks besides foreman's (enabled entries in the global `hooks.json`), agy isn't dispatched and the error names the file; if the guard files don't match the plugin's copy, they're rewritten under a lock;
- The guard allows only file reads (limited to the project directory and `--add-dir` folders) and the task list; when a probe confirms agy's sandbox works on this machine (never on Windows, where it isn't probed: agy's Windows sandbox doesn't block reads outside your user folder), read access also allows commands inside the sandbox: they can't change files inside or outside the project or reach the network, but the system temp folder stays writable. Without the sandbox there's no shell, and discussion material gets a `git ls-files` list instead. When a tool call has an argument the guard doesn't know, it's refused if the name contains something like `path`, `file`, `dir`, `url`, `command` or `sandbox`, and allowed otherwise;
- In discussions and hands-on work the guard also allows web and browser tools; reviews, report-format repairs and the sandbox probe don't get them:
  - `search_web` searches the web on agy's servers; the sources it gives are Google redirect links (`vertexaisearch.cloud.google.com/grounding-api-redirect/…`);
  - reading a page (`read_url_content`) and `open_browser_url`: the guard allows them, but the agy 1.5.16 command line doesn't enable them, so a call reports "not enabled";
  - the browser subagent (`invoke_subagent` with the `browser` type) and what it needs: the chrome_devtools tools, `send_message`, `schedule` and `manage_subagents`. The browser subagent drives the user's own Chrome, the one in use, through Chrome's remote debugging, with the user's sign-ins; it can't connect unless remote debugging is on (`chrome://inspect/#remote-debugging`);
  - arguments are checked by name, at any depth: a name containing `path` or `file` is refused (saving a screenshot, uploading a file and so on), and a name containing `url` or `uri` must hold an http or https URL (an address like `file:///` would let the browser read local files). Project files stay read-only and hands-on work keeps its write limits this way, but the guard can't hold back the browser itself: files it downloads go to Chrome's download folder, it can read tabs the user already has open (local files included), and it can act on websites, local services and intranet systems with the user's sign-ins;
  - tools whose names may come from an MCP server the user configured are refused: agy names preloaded tools `mcp_<server>_<tool>`, so when a server name in `~/.gemini/config/mcp_config.json` collides (one named `chrome-devtools`, say), those browser tools aren't allowed; they aren't allowed either when that file can't be read;
  - MCP servers that come with an agy plugin count too: such a server is named `<plugin folder>_<server>` (a server called `devtools` in a folder called `chrome` becomes `chrome_devtools`, the name of the built-in browser server). The guard reads the `mcp_config.json` of every plugin under `~/.gemini/config/plugins/` and of the plugins in folders listed in the global `plugins.json`, and refuses those tools when a name collides; it also refuses them when one of these files can't be understood, or when `plugins.json` gives a relative path, a path with a `.` or `..` segment, or a network share. Having a plugin with an MCP server whose name doesn't collide leaves the browser tools working;
  - the guard reads plain JSON only: when one of these files (the global or a plugin's `mcp_config.json`, or `plugins.json`) has comments, trailing commas or a repeated key, agy itself can read it, but the guard treats it as unreadable and refuses those tools; the notes before a dispatch name the file;
  - other subagent types, MCP servers the user configured or a plugin brought, and `ask_question` stay blocked;
- For hands-on work it follows `run_access`, with the same two levels as pi and no sandbox (the same on every system, Windows included): `edit` also allows writing files, only inside the project directory (`--add-dir` folders stay read-only, even inside the project), runs no commands, and gets a `git ls-files` list at the end of the brief; `shell` also allows running commands, with **no OS sandbox**: they can reach the whole machine and the network, held back only by the brief. Neither level may write to `.git`, `.claude`, `.gemini`, `.agents`, `.agent`, `_agents` or `_agent` folders in the project (any letter case, checking both the path as written and the real path; when such a folder is a link, or `.git` is a file with a `gitdir:` line, the folder it points to is protected too): writing there would change git's, Claude Code's or agy's config and hooks. The four `.agents`-style folders have the same exception as in the opencode section: only files under `skills/` can be written, and when such a folder at the project root holds links outside `skills/`, their targets inside the project are protected too. Files with other hard links can't be written either, since writing one would change another path too. agy's settings folder, foreman's state folder and the run records can't be written either, even inside the project. Write paths with a `.` or `..` segment, or on Windows a name ending in a dot or space, are refused because it isn't certain where they'd land; paths to a network share outside the project are refused before they're accessed. Hands-on work isn't dispatched when the project directory contains the `.gemini` or `.claude` folder in your home folder (when the project directory is your home folder, say), or is itself inside agy's settings, foreman's state folder or the run records. web and browser tools are allowed as in discussions;
- After a plugin update, when the guard files don't match the plugin's copy, the next agy dispatch or `check` replaces them with the new version (the guard's own `hooks.json` is left alone), so there's nothing to reinstall; if other agy runs are active, they aren't replaced and nothing is dispatched this time (the error names those runs), so dispatch again once they end;
- Secret-like environment variables are removed before starting agy (except `GEMINI_API_KEY`, which agy may use to sign in); during a run, a launch marker in the foreman state folder makes installing or removing the guard wait for the run to end; every guard decision goes to `agy-guard.jsonl` in the `run_dir`, and a round that used tools without any decision record fails. Since agy 1.5.25 a failing hook (a timeout, a crash, invalid output) lets the tool run, so the guard refuses when it can't decide within 8 seconds, the launcher answers with a refusal when the guard fails, and a round whose agy log shows the guard hook failing fails, with its reply discarded;
- The user's own GEMINI.md and skills load as usual, and global MCP servers and the ones plugins bring start but their tools are blocked, and entries marked `disabled` start too, so the notes before a handoff list them as well; when a server starts but never answers, agy loses 5 to 10 minutes before it begins work on every run (5 minutes with agy 1.5.13 and 1.5.30 on macOS, about 10 with 1.6.3 on Windows): the run isn't stopped, it shows which server it's waiting for, and the result's `notes` or `errors` name it; sessions show up in agy's history.

**`type: "codebuddy cli"`** (the CodeBuddy CLI on this machine, that is Tencent Cloud's coding assistant, npm package `@tencent-ai/codebuddy-code`, command `codebuddy` or `cbc`)

| Field | Meaning |
|---|---|
| `model` | Required: a model ID from "Currently supported" in `codebuddy --help`, for example `deepseek-v4.1-flash` |
| `bin` | Optional path to the codebuddy executable, or to `bin/codebuddy` inside the npm package. Found automatically by default |
| `max_parallel` | Optional; `4` by default |
| `run_access` | Optional, same as opencode: `"edit"` or `"shell"`, only in the user config. Without it the agent can only take part in discussions and reviews and can't go in `run` or `draw` cells or be named for hands-on work |
| `config_dir` | Optional: a CodeBuddy config folder just for this agent, as an absolute path (it may start with `~`). By default the `CODEBUDDY_CONFIG_DIR` environment variable is used, or `~/.codebuddy` without it. When your everyday CodeBuddy settings have hooks, plugins or other settings that get refused, give foreman a separate clean folder without changing your own setup; sign in there once |

Signing in and the model list are up to codebuddy's own account (`/login` inside codebuddy); the plugin doesn't touch them. Every call the script makes:
- opens only the tools this task needs: `Read`, `ViewImage` (for images), `Glob` and `Grep` for discussions and reviews; `Write` and `Edit` added for `edit`, plus `Bash` and `PowerShell` for `shell`; discussions and hands-on work also get `WebSearch` and `WebFetch` for the web, reviews don't;
- injects a `PreToolUse` guard hook that checks every file read, search, file write and page fetch:
  - reads and searches stay inside the project;
  - `edit` and `shell` writes stay inside the project too, and can't touch `.git`, `.codebuddy`, `.claude`, the four `.agents`-style folders (only files under `skills/` can be written, as in the opencode section, and targets of links outside `skills/` in those folders at the project root are protected too), foreman's records and settings or CodeBuddy's settings, or write a file that has other hard links;
  - paths starting with `@` or `file:` and `/c/`-style paths (CodeBuddy rewrites them after the hook), paths with `..`, and paths on network shares are refused;
  - `WebFetch` can only fetch http and https pages;
- runs discussions, reviews and `edit` with `dontAsk` and `shell` with `-y`; the guard still blocks writes;
- passes `--strict-mcp-config`, so no MCP servers load, and `--setting-sources user`, so project and local settings and their hooks aren't loaded. The child process also has the "main agent" switch turned off, and drops `CODEBUDDY_PLUGIN_DIRS`, `CODEBUDDY_MCP_CONFIG` and `CODEBUDDY_PROJECT_CONFIG_DIR`, which would point it at other configuration;
- checks CodeBuddy's user settings before starting (`settings.json` in the config folder this agent actually uses: `config_dir` when set, otherwise `CODEBUDDY_CONFIG_DIR`, otherwise `~/.codebuddy`):
  - `permissions.allow`, `permissions.additionalDirectories`, `hooks`, enabled plugins, or an unreadable file refuse the start and name the file;
  - `edit`'s guard approves project writes, which would override the user's rules, so `edit` also refuses `permissions.deny` and `permissions.ask`;
  - `trustedDirectories` in the user settings doesn't affect the boundary;
  - when this happens, use a clean separate CodeBuddy config or another agent; don't change these files for the user;
- on Windows, pins the Git Bash it finds for running hooks and refuses to start without one: without Git Bash, CodeBuddy runs hooks in PowerShell and the guard doesn't work;
- on Windows, where CodeBuddy's Grep and Glob follow links, scans the project before a discussion, review or `edit` run (skipping folders git ignores): if a link points outside the project, that run gets no Grep or Glob, a `git ls-files` list is attached instead, and `notes` say so;
- doesn't support `--add-dir`; put outside material into the brief;
- gets the report through codebuddy's native `--json-schema` structured output (the `StructuredOutput` tool goes into the allowlist only on a round that has to produce a report); if the service still returns an invalid report, the script uses the common one repair round in the same session;
- keeps the session in codebuddy's own history; resume uses `--resume`, and resumed and report-repair calls count only their own tokens, never the cumulative `result.usage`.

Calls the guard or CodeBuddy blocked are listed in the result's `questions` (`permission_denied`, with the tool and the path). Both hands-on levels take a change snapshot before they start; `shell` commands still run with the current account's permissions and have no OS sandbox. All of this was checked on Windows 11 with CodeBuddy 2.185.0; macOS and Linux aren't verified yet.

**`type: "api"`** (models with an OpenAI-compatible API)

| Setting | What it does |
|---|---|
| `base_url` | API address, for example `https://api.deepseek.com`; the script calls `<base_url>/chat/completions` |
| `api_key` | The API key itself. Stored in plain text in the config file and takes effect immediately; only allowed in the user config. An empty `""` means not filled in yet |
| `api_key_env` | Name of the environment variable that holds the API key; after setting it, restart Claude Code so it can see it. If both are set, `api_key` is used; an agent with neither can't take part in discussions or reviews, and listing it in those cells fails at run time |
| `model` | Required, the model |
| `max_parallel` | Optional; `4` by default |
| `extra_body` | Optional parameters merged into the request body as is, for example `{ "max_tokens": 65536 }` |

### What each type can do
`agents_status.<ID>.capabilities` in the `config` output lists what each agent can do, and config checks use it: putting an agent in a cell it can't do is an error.

|  | codex cli | opencode cli | pi cli | agy cli | codebuddy cli | api |
|---|---|---|---|---|---|---|
| Tasks (`modes`) | hands-on work, reviews, discussions | hands-on work (needs `run_access`), reviews, discussions | hands-on work (needs `run_access`), reviews, discussions | hands-on work (needs `run_access`), reviews, discussions | hands-on work (needs `run_access`), reviews, discussions | discussions, reviews (text material only) |
| Isolation (`isolation`) | OS sandbox (`os`), per the sandbox setting | tool permissions only (`tools`) | tool permissions plus a guard extension (`tools`) | a guard hook in foreman's folder, loaded with `--add-dir` (`tools`); read-only commands in discussions and reviews run in agy's sandbox, hands-on work uses none | tool permissions plus a guard hook (`tools`) | none (`none`); text in and out only |
| Reads code itself (`reads_code`) | yes | yes | yes | yes | yes | no; relies on attached files |
| Native report format (`native_schema`) | yes | no; prompt plus one repair | no; same | no; same | yes (`--json-schema`) | no; same |
| Native review (`native_review`) | yes | no | no | no | no | no |
| Images (`images`) | yes | no | no | no | no | no |
| Reads images (`reads_images`), which decides who can do a `visual` review | yes (view_image) | no for now (not verified yet) | no for now (not verified yet) | yes (read_file hands the image itself to the model) | yes (ViewImage; some models, such as deepseek-v4.1-flash, get the image itself, while for others, such as glm-5.3, CodeBuddy has a vision model describe it. ViewImage takes png, jpg, jpeg, webp and gif files of at most 20 MB each, and others are refused before the run starts; when none of the images could be opened, for example because the selected model can't receive images, the seat counts as failed) | no |
| Goes online (in discussions and hands-on work; none of them in reviews; not in `capabilities`) | yes, with Codex's own web search | reads web pages (`webfetch`); searches only with a web search provider set up in opencode | no | searches the web; the browser subagent needs remote debugging on in Chrome | yes: `WebSearch` searches, `WebFetch` reads pages | no |
| How discussions and reviews stay read-only (the result's `readonly`) | `sandbox` (with a `read-only` sandbox) or `audited` | `tools` | `tools` | `tools` | `tools` | `tools` |

## modules

Four modules, split by what they deliver:

| Module | Delivers | Cells |
|---|---|---|
| `discuss` | Options and trade-offs for something not decided yet (read-only) | `simple` / `normal` / `complex` |
| `run` | Changes | `simple` / `normal` / `complex` |
| `review` | A list of problems in something that already exists (read-only) | `simple` / `normal` / `complex` |
| `image` | Bitmaps and vector pieces | `generate` (image generation) and `draw` (hand-drawn vectors), no levels |

There is also a level 0 (below the threshold, not worth an outside model), which Claude always does itself and which isn't in the config. Each cell can be:
- `"claude code"` (discuss, run and review only; `"self"` works too): Claude does hands-on work itself; for reviews and discussions, that cell uses no outside agent.
- A list of candidates: `[{ "agent": "<ID>", "effort": "<effort>", "required": true }, …]`. A single object works the same as a one-item list. Each agent can appear only once per cell.
- Mixed candidates (run only): a list can include `{ "agent": "claude code" }` (or `"self"`) for the host, as a candidate alongside outside agents, such as `[{ "agent": "claude code" }, { "agent": "gpt-6.1-sol", "effort": "max" }]`. Claude picks by the model notes: when they say the host's model is better at this kind of work, Claude does it itself, with no plan and no `run`; when they show no difference, it goes to an outside candidate (see rule 4 in `references/seats.md`).
  - The entry takes only `agent`: effort and model are chosen in Claude Code; to have the host do every task at this level, set the whole cell to `"claude code"`. It can't be marked required either, and a cell can list it only once. When the cell has a required outside agent, the work goes to that agent as usual.
  - A list with only this entry is the same as the whole cell `"claude code"`.
  - In `resolved_modules` it shows as `{ "agent": "claude code", "host": true }`, without tier, effort or model. For a single-seat handoff without `--agent`, "a cell with one candidate uses it" counts only outside candidates; `run --agent` and `plan --seat` can't name the host.
  - Discuss and review lists can't include it: the host always takes the Claude Code seat (seat 0) there. Image cells can't list it either.
- `null` (image only): the cell is closed. With generate closed, no images are generated; with draw closed, Claude draws bending pieces and pure vector work itself. Claude can't produce bitmaps, so image cells can't be `"claude code"`.

`discuss` and `review` also take `seats`, how many external models each level uses; `review` also takes `gap`, whether each level adds a gap seat. All three levels are written in the config file; change them right there. New configs come with both; when a user config lacks some of them, the script fills them in and writes them into the file the first time it reads it. The defaults and rules are under "Candidates and required agents" below; a whole setup per scene is under "Scenes".

What can go in a cell is checked against the capability table: discuss candidates must be able to discuss, review candidates to review; run candidates must be able to do hands-on work, and opencode, pi, agy and CodeBuddy also need `run_access`; generate candidates must be able to generate images (the adapter declares `images` and implements image detection: which images appeared in this round and what each call passed; only codex cli for now); draw takes the same as run.

How image tasks go out: before work starts on each new graphic deliverable, Claude has the user choose the route in a pop-up (with `dispatch.confirm.image` set to `"auto"`, Claude picks it and states it in the reply; ① bitmap, ② bitmap + vector mix, ③ pure vector with a reference image first, ④ pure vector / code), then creates a plan with `plan --module image --cell <generate|draw> --route <route number>` and starts it with `image --plan … --seat …`. The route decides which cells are used, and only those cells get plans, so required agents in an unused cell don't come into play (with route ④, for example, the generate cell's required agent isn't needed). The script checks the answer to the latest route pop-up in this session (in automatic mode `--route-auto` records the reason instead); see "plan, image and status --plan" in `references/cli.md`.

### Candidates and required agents
- When a cell has several candidates, Claude picks by the rules in `references/seats.md` (drop those that can't do it, add every required agent, fill discussion and review seats up to the configured number with different base models, one executor per work package) and says in a sentence whom it picked and why. The script only checks the hard rules a machine can check. For a cell configured per scene, pick the scene first, then pick within that scene's cell by the same rules; see "Scenes".
- `seats` (`discuss` and `review` only): the number of external seats at each level, not counting the Claude Code seat or the gap seat. The defaults (the only place in the plugin that states the numbers; other documents point here):

  | | simple | normal | complex |
  |---|---|---|---|
  | `discuss` | 2 | 4 | 8 |
  | `review` | 1 | 2 | 2 |

  Required agents count toward it, so it can't be lower than the cell's required count, or loading the config fails; it can be higher than the number of candidates, which means all of them take part. To always use a fixed set of agents at some level, list only those and set the seats to their number, or mark them all required. When `plan` creates a discussion or review plan, it checks that the external seats equal `min(seats, usable candidates)` (for a `visual` review only candidates that can read images count); otherwise it needs `--count-why "<reason>"`. Usable candidates are counted by agent ID, so one model reached two ways counts twice. Each level takes a positive integer.
- `gap` (`review` only): whether each review level adds a gap seat, `true` or `false`. All three levels default to `false`. When it's on, the plan must list one gap seat (when the cell still has a suitable candidate); how the gap pass works is under "Gap pass" in `references/review.md`. When it's off, there's no gap pass. Writing it under `discuss` is an error.
- When the user config's `default` leaves out parts of `seats` or `gap`, the first load writes them into the file: missing `seats` levels get the defaults (never less than the cell's required count, so old configs with many required agents keep working); a missing `gap` as a whole, in a config still in the old flat layout, becomes `{ "simple": false, "normal": false, "complex": true }`, the same as before the upgrade, when only level 3 reviews had a gap pass; in a config already written by scene, missing `gap` levels count as the default (off) and the file isn't rewritten. Levels already written stay as they are. The original is backed up as `<file name>.bak` (with a time and process ID appended if that backup exists), the file keeps its permissions, and a notice says what was added; if the file can't be written (read-only, for example, or another process holds the rewrite lock for more than 10 seconds), the values are filled in memory only and a notice says the file wasn't updated. Wrong values (bad format, fewer than the required count) aren't fixed automatically; loading fails as before. Project configs are never rewritten, and levels they leave out follow the user config. Older plugin versions that don't know `seats` or `gap` fail on them, so upgrade every computer. The values in use are in `resolved_modules.<discuss|review>.seats` and `resolved_modules.review.gap` of the `config` output.
- `required: true` means this agent must take part whenever the cell is used; without it the entry is an ordinary candidate that Claude may or may not add. One agent may be required in reviews and only a candidate in discussions, so `required` goes on the cell's entry, not on the agent definition.
- To hand one task to several seats, Claude first creates a dispatch plan (`plan`); the script checks that every required agent has a seat and that a discussion or review has as many external seats as `seats` says, and then each seat is started. A single-seat hands-on handoff is refused when the cell has another required agent. Discussions and reviews always use a plan: it comes with the Claude Code seat, which submits its report with `submit` before the external seats can start.
- When a required agent is at its parallel limit, its dispatch command queues for a slot (see the parallel limit below). When a required agent fails, runs out of quota or is cancelled, the task counts as incomplete; another candidate doesn't stand in for it.
- `run`, `generate` and `draw` hand work to one executor at a time, so each of these cells can have at most one required entry.

### Effort
`effort` can be left out, which means the tool's or model's own default. What it takes depends on the type:
- `codex cli`: `low`, `medium`, `high`, `xhigh`, `max`, `ultra`. Which ones a model supports comes from Codex's own model list (gpt-5.5, for example, goes up to `xhigh`); `check` checks against that list.
- `api`: sent as is as `reasoning_effort` (DeepSeek takes `low` / `high` / `max`), and `null` means don't send it. Use `null` for models with no reasoning effort parameter, such as Xiaomi MiMo (only a thinking on/off switch, on by default).
- `opencode cli`: the model's variant (for example `high`), passed to opencode as `-m model#variant`; `null` means the model's default. Each model has its own variants (the free DeepSeek model, for example, takes `low`, `high` and `max` but not `medium`), and opencode reports an error for a wrong one. `default` is the same as leaving it out. After a change, run `check`: variants missing from opencode's model list are reported at once, and the rest are tried one by one.
- `pi cli`: `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, passed to pi as `--thinking`. Each model supports its own set (deepseek-flash, for example, takes off / low / high / max), as pi's model list says. **pi doesn't report an unsupported level; it quietly switches to the nearest one** (looking upward first, so it may cost more). Always run `check` after a change; it checks against the list.
- `agy cli`: whichever of `minimal`, `low`, `medium`, `high`, `xhigh`, `max` the model has (`models` lists them; gemini-3.8-flash has low / medium / high), sent to agy as `<model>-<level>`. A model with one level uses it when `effort` is left out, a model with none (such as claude-sonnet-4-6) takes no `effort`, and a model with several needs it, or `check` and dispatch report an error. When `model` is already a full ID with a level, `effort` can't be set too.
- `codebuddy cli`: `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, passed to codebuddy as `--effort`. Which ones a model supports varies, but `codebuddy --help` lists models only and not levels, so `models` and `check` can only check against these six; a level the model doesn't really support may be quietly mapped to the nearest one, so follow the model vendor's documentation when unsure.

When reporting to the user, describe a missing or `null` effort as "effort: default".

Run `models` to see which efforts each model takes: for Codex, opencode and pi it reads their built-in model lists; for API agents it can only list model names, so efforts come from the provider's official docs.

An entry can also set `model` to override the agent's model; old configs that do this still work. It isn't recommended for new configs, because the ID and the model actually used drift apart. To use another model, add another agent.

Built-in defaults: no agents, the nine discuss, run and review cells are `"claude code"`, and both image cells are `null`. The real setup comes from the config generated on first run (below).

## The config generated on first run
When there's no user config, the first run of the script (any subcommand) checks the machine before generating one. The `environment` field in the `config` output shows what it finds. It checks these:
- whether a usable Codex exists: it starts and is signed in;
- whether opencode exists: it starts, and how many models `opencode models` lists;
- whether pi exists: it starts, and how many models `pi --list-models` lists;
- whether agy exists: it starts;
- common API key environment variables: `DEEPSEEK_API_KEY`, `KIMI_API_KEY` / `MOONSHOT_API_KEY`, `MIMO_API_KEY`.

What gets generated, all in `modules.default` (every cell is written as a list of candidates, none required):

| Found | What's generated |
|---|---|
| A usable Codex | Two `codex cli` agents, `gpt-6.1-sol` and `gpt-6-astra`. Hands-on work: Claude does simple and normal, complex goes to gpt-6.1-sol at max. Reviews: gpt-6.1-sol medium / high, complex on gpt-6-astra at max. Discussions: gpt-6.1-sol medium / high, complex on gpt-6-astra at max. Images: generate on gpt-6.1-sol at medium, draw on gpt-6-astra at max |
| No usable Codex | The nine discuss, run and review cells are `"claude code"`, and both image cells are `null` |
| API keys | One `api` agent per provider, with `api_key_env` pointing at the variable found and the model name as its ID, **not added to any cell** |
| opencode, pi, agy, CodeBuddy | Nothing added; `/foreman:setup` helps the user pick a model |

Choices that cost money or affect safety (which opencode or pi model to use, letting API models join discussions, who is required) are never made automatically; `/foreman:setup` asks the user. Running setup again later picks up newly installed tools.

## Upgrading an old config
- When upgrading from codex-bridge, the old `~/.claude/codex-bridge.json` is copied to the new location first.
- `dispatch.max_seats` is no longer used; `seats` decides how many agents each level uses. Leaving it in the user config does no harm: it is ignored when the config is read, doesn't show in the `config` output, and the file isn't changed. In a project config it is reported as ignored.
- The first time the script reads a config written with `levels`, it rewrites it as `modules` and backs up the original as `config.json.bak` (with a timestamp added if that already exists):
  - only the structure changes: every cell keeps its agents, efforts and order; single `run` and `review` objects become one-item lists;
  - no entry gets `required`, and no image block is added (run `/foreman:setup` to add it when you need it);
  - **behavior change**: the old discussion lists meant "everyone takes part"; after the rewrite they are "candidates Claude picks from". To keep everyone taking part, mark those entries `"required": true`; `/foreman:setup` can mark them.
  - Every rewritten file (the older formats below included) keeps `levels` as a one-line note (before `modules`); don't delete it. An old version of the plugin only knows `levels`, and reading a config with only `modules` doesn't fail there: it quietly has Claude do every task itself. With the note in place, the old version stops with an error ("Invalid config levels: must be an object"), reminding you to update. The new version skips the note and doesn't treat it as "both levels and modules".
- Older formats are converted in the same pass, with one write and one backup:
  - `type`: `codex` → `codex cli`, `opencode` → `opencode cli`, `openai-compatible` → `api`;
  - `"claude"` in cells → `"claude code"`;
  - agent IDs are renamed after their models, for example `codex` → `gpt-6-astra` and `deepseek` → `deepseek-flash`, and references in the cells (image cells included) are updated too;
  - an entry that overrode the model is split out into its own agent;
  - formats from before 0.10, such as `auto_dispatch` or top-level `model` and `sandbox`.
- The model and effort each cell actually uses stay the same.
- The old-to-new ID mapping is kept in `~/.claude/foreman/agent-aliases.json`. Resuming an old run, an old ID passed to `--agent`, and old IDs in a project config are all mapped to the new ID automatically.
- A file with both `levels` (an object) and `modules` is an error; the script doesn't guess which one counts. The note above doesn't count. `levels` in a project config isn't rewritten on disk; it's read as `modules` in memory, with a notice suggesting the new format.
- `projects` in the user config (overrides keyed by project directory) is no longer used: it has no effect when read, a notice says so on every load, and `summary.warnings` has an `obsolete_projects` entry. Write `.claude/foreman.json` in each project instead (see the end); `/foreman:setup` can move the entries there and delete `projects` from the user config.
- When upgrading from 1.2 or earlier, the project config changes from "can only tighten" to "overrides the user config": loosening settings that used to be ignored (added candidates, more seats, longer time limits and so on) take effect after the upgrade; a project writing `"claude code"` in a cell also no longer stops `--agent` from naming an agent (it used to, and listed the cell in `closed_by_project`, a field that is gone). `config` and `check` list a project config that still has flat modules in `summary.warnings` (`project_modules_flat`), and `/foreman:setup` reminds you to check its loosening settings.
- When upgrading from 1.2 or earlier, UI and visual design sign-off and text people read no longer always stay with Claude; like other implementation, the run cells and the model notes decide. To keep the old split, add `{ "agent": "claude code" }` to the run cells that list outside candidates, and have Claude's section in the model notes say it's good at these (in the default version from `/foreman:setup`, Opus lists only UI and visual design sign-off, so add text people read yourself; setup also asks whether to add the host to the cells). Mixed candidates and the whole-cell `"self"` are new in this version, and older versions of the plugin fail on them: upgrade every computer, and every copy of foreman installed on it (they read the same config).
- The first time the script reads a flat `modules` (with `discuss`, `run`, `review` and `image` directly under it), it moves the whole thing into `modules.default`, backs up the original first, and says what it rewrote; the cells don't change at all. A flat `modules` in a project config isn't rewritten on disk; it's read as `default` in memory, with a notice suggesting the new format. A `modules` with both flat modules and scenes is an error. Older plugin versions that don't know scenes fail on `modules.default`, so upgrade every computer.

## Scenes
The same kind of task often serves different occasions: a review of research evidence should be broad, with more providers and a gap seat; a review of high-risk code should be precise, using only the two strongest at full effort. In that case you can write a whole setup per scene under `modules`. If you don't need this, skip this section; the config then has only `modules.default`.

**1. Define the scenes in a preference file**: the user preferences `~/.claude/foreman/preferences.md` (in the same folder as the user config) or the project preferences `<project dir>/.claude/foreman.md` get a scene block:

```markdown
<!-- foreman:scenes -->
## Scene routing
- **code**: judging or deciding changes to code, interfaces, configs, scripts and tests; reviews with `--target diff` always count as code.
- **research**: research conclusions and evidence, research plans, research reports, research-direction ideas; reviews with `--target claims` always count as research.
- Split work that has both into two plans; use default where nothing here applies.
<!-- /foreman:scenes -->
```

- Each line in the block that starts with `- **<name>**:` defines a scene. Names use only lowercase letters, digits and hyphens, and start with a letter; `default` is reserved and can't be used.
- The rest of the text is routing guidance for Claude Code: which tasks belong to which scene. The script doesn't read it; Claude Code picks by it when handing out work and creating plans.
- When the project preferences have a scene block, only the project's scenes are used: the project can use only the scenes it defines, and the user config's other scene blocks don't apply in this project (`scenes.inactive` in the `config` output lists them, with a notice); an empty scene block means the project doesn't use scenes and everything uses `default`. Scene blocks written in the project config itself must be defined in the project preferences. When the project preferences have no scene block, the user preferences' block is used.
- A file can have only one scene block, and the start and end markers must pair up.

**2. Write scene blocks under `modules`**:

```json
"modules": {
  "default": { "discuss": { … }, "run": { … }, "review": { … }, "image": { … } },
  "code": {
    "review": { "complex": [{ "agent": "gpt-6.1-sol", "effort": "max", "required": true }, { "agent": "gpt-6-astra", "effort": "max" }],
                "seats": { "complex": 2 }, "gap": { "complex": false } }
  },
  "research": {
    "review": { "normal": [{ "agent": "gpt-6.1-sol", "effort": "high", "required": true }, { "agent": "gpt-6-astra", "effort": "high" },
                           { "agent": "deepseek-flash" }, { "agent": "glm-5.3" }],
                "complex": [{ "agent": "gpt-6-astra", "effort": "max", "required": true }, { "agent": "gpt-6.1-sol", "effort": "high" },
                            { "agent": "deepseek-flash" }, { "agent": "glm-5.3" }],
                "seats": { "normal": 3, "complex": 4 }, "gap": { "normal": true, "complex": true } }
  }
}
```

- A scene block only writes what changes; the rest comes from `default`: a cell that is written replaces the whole cell, and `seats` and `gap` override per level. In the example, `code` changes only the complex review; its discussions, hands-on work and images are the same as `default`. `research` changes the normal and complex reviews (an ordinary evidence review is level 2, one behind a high-risk decision is level 3; see review levels in dispatch.md).
- Each scene, once merged, is checked as a whole by the same rules (capabilities, required count not above the seats, at most one required entry per hands-on or image cell, and so on), and an error names the scene.
- Different scenes can have different required agents. Claude Code picks the scene by the routing in the preferences, and the script can't verify that choice, so when the chosen scene leaves out a required agent of the same cell in `default`, the `plan` output says so.
- A scene can change all four modules; the settings in `dispatch` aren't split by scene.
- The user config's `modules` must have `default`, the full default setup. A project config may write only scene blocks and leave out `default`; whatever it doesn't write follows the user config (see the project config below).

**3. Pick the scene when handing out work**:
- The cell to be used counts as "configured per scene" if it differs from `default` in any scene (the cell itself, or that level's `seats` or `gap`). For a cell configured per scene, creating a plan (`plan`) and direct hands-on work (`run --level`) need `--scene <scene>` and `--scene-why "<which line of the preferences it follows>"`; where the preferences don't cover the case, write `--scene default`. Cells not configured per scene don't need them; if you write one anyway it's accepted and only recorded (the `notes` of `plan` say so), the `default` settings are used, and `stats --by scene` counts it under that scene. A cell that differs only in scenes that don't apply (see above) isn't configured per scene.
- Seats started from a plan use the scene recorded in the plan; a resume (`resume`) keeps the original task's scene. Neither takes `--scene` or `--scene-why`.
- Once the scene is chosen, who is picked from that scene's cell, how many seats, and the gap seat work the same as without scenes (see `references/seats.md`).

**When things don't match**:
- A scene defined in the preferences but not written in `modules` is the same as `default`, with a notice.
- `modules` has a scene the preferences don't define (not counting a scene block written only in the user config when the scenes come from the project preferences; see above), or the scene block is written wrong while `modules` still has other scenes: `config` and `check` report it, naming the file the scene blocks are in, and handing out work, creating plans and resuming are all refused until it's fixed. `status`, the board and the Claude Code seat's `submit` work as usual.
- The scenes in effect are in `scenes` of the `config` output: `names` (scene names), `source` (`user` or `project`), `file`, `inactive` (scenes that don't apply in this project), and `problems` (what doesn't match). The cells where each scene differs from `default` are in `resolved_scenes`.

## Project config: overrides the user config
When one project should use a different set of candidates, more or fewer providers, or other time limits, write `<project dir>/.claude/foreman.json` in the project, shaped like the user config:

```json
{
  "dispatch": { "timeout_min": 600 },
  "modules": {
    "default": {
      "review": { "normal": [{ "agent": "a" }, { "agent": "b" }], "seats": { "normal": 3 }, "gap": { "complex": true } },
      "run": { "normal": "claude code" }
    },
    "code": { "review": { "complex": [{ "agent": "a", "effort": "max", "required": true }] } }
  }
}
```

- It can only set `modules` (any scene) and `discuss_max_rounds`, `timeout_min`, `stall_min`, `busy_ask_min` under `dispatch`. `agents`, `confirm`, `watch`, `intro` and `runs_dir` apply to the whole machine or session (and `confirm` decides whether confirmations can be skipped); in a project config they are ignored with a notice (and a `project_ignored_keys` entry in `summary.warnings`). Agents are referenced by the IDs defined in the user config's `agents`.
- It merges the way the user config overrides the defaults: a cell it writes is replaced as a whole (to add a few models to the user config's candidates, list the original ones too), cells it doesn't write keep the user config's value, and `seats` and `gap` override per level. It can add candidates, change required agents, raise seat counts, turn the gap seat on, change efforts and lengthen time limits.
- With scenes, the layers stack: first the user config's result for that scene (the user's `default` plus the user's scene block), then the project config's result for that scene (the project's `default` plus the project's scene block) overrides it. So the project's `default` also overrides the user config's scene blocks.
- A project config may write only scene blocks and no `default` (for example `"modules": { "code": { … } }`). The project's `default` then counts as empty and overrides no cells; each project scene block layers onto the user config's scene of the same name, or onto the user's `default` when the user config has no such scene. There is no error and no notice. Everything the project doesn't write follows the user config.
- The merged config is checked as a whole, and an error names the project config file; errors about seat counts or the gap seat also say when the value comes from the project config. A project config still written flat is read as `default`, with a notice suggesting the new format (and a `project_modules_flat` entry in `summary.warnings`).
- Only the `.claude/foreman.json` in the project directory itself counts: the one in whatever directory `--cwd` names. When it doesn't exist but the old name `.claude/codex-bridge.json` does, the old file is read as usual, with a notice to rename it.
- `project_config` in the `config --cwd` output is `{ "path": "<file path>", "cells": [<the cells, by scene, and time limits it overrides>] }`, or `null` when there's no project config; `check`'s overview lists it too.

## The model notes (models.md)
The user's notes on each model's strengths and weaknesses live next to the user config: `~/.claude/foreman/models.md` (it moves with `FOREMAN_CONFIG` when that's set). It isn't config: the script doesn't parse the judgments in it; only Claude reads them, when picking agents (rules 4 and 6 in `references/seats.md`, `references/roles.md`), turning weaknesses into reminders in a brief (`references/run.md`), checking results against weaknesses (`references/acceptance.md`) and weighing review and discussion points (`references/review.md`, `references/discuss.md`). Where it disagrees with the tiers, it wins (`references/model-tiers.md`).
- **Format**: headings are model names, with anything below. A model has one section whichever CLI or API it runs through.
  - **Fuzzy matching**: a heading is compared with every name of the model: its identity ID, the aliases listed in `scripts/models.json`, and the model name in the config; any one fitting is enough. Both sides are normalized the same way first, so case, provider prefixes and Claude's decimal versions written with hyphens don't matter, and then split into parts at `-` and `_` and where letters meet digits; a run of plain numbers is one version (`claude-opus-4-5` has version 4.5). A section fits a model when every part of its heading appears in the model name in the same order; parts left out can be skipped. Words must be the same, and versions match by whole-part prefix: `claude-opus` fits claude-opus-5-5 and claude-opus-4-8, `claude-opus-5` fits 5.5 but not 4.5, `deepseek-flash` fits deepseek-v4.1-flash, and `glm-flash` doesn't fit glm-5.3-flashx. Display names work too, such as `Claude Opus 5.5`.
  - **Several models in one section**: separate them with commas (`,` or `，`) or `、`, such as `## claude-opus, claude-fable`. Text in parentheses is a note, commas inside it included, and isn't matched.
  - **Several sections fit one model**: read them all; where they disagree, the more specific one wins. A heading that is exactly the model name is the most specific; otherwise the one with more parts wins.
  - **The default version**: one section per model in use, headed with its exact model ID, with a LiveBench line giving only the tier (the leaderboard's own strengths and weaknesses are left out, so they can't contradict the lines below it), then "Strengths" and "Weaknesses" lines. For the GPT Astra and Sol, Gemini 4, Claude Opus and Claude Fable families those two lines carry the plugin's own judgments (matched the same fuzzy way as headings, and ending in "(plugin default, 2026-12; edit freely)"); for other models they're empty. Widen headings or merge sections as you like.
- **Creating it**: `model-notes --write [--host-model <model ID>]`, which `/foreman:setup` runs. It creates the file when it's missing; otherwise it only appends a section at the end for each model in use that no heading fits and never changes a byte of what's already there. "Models in use" are the models of the agents the user config's cells reference (in every scene), plus `--host-model`. When the host is a Claude model without built-in judgments, its section's strengths line carries the plugin's former fixed split of the work: UI and visual design sign-off, text people read. Without `--write` it only reports the state and writes nothing.
- **State**: `model_notes` in the `config` output is `{ "file", "exists", "missing", "unwritten" }`. `missing` lists models in use that no heading fits; `unwritten` lists models that some sections fit, where none of those sections has anything beyond the default lines (the LiveBench line, empty strengths and weaknesses, and plugin default judgments left as they were, earlier versions' included). When the file doesn't exist, `summary.warnings` has a `models_doc_missing` entry.
- **Injection**: the session-start reminder hook injects the whole file after the preference files, with the same length cap; anything beyond it is cut, with a note.
- **Adding to it**: when checking results or reviews shows a model making the same kind of mistake again and again, and the notes don't say so yet, suggest adding it when you report to the user, and change the file only once they agree.
- There's only this user-level file; projects can't have their own.

## Other rules
- Each agent's parallel limit counts its own running runs across all groups and sessions; at the limit, a dispatch queues in arrival order by default: it takes a ticket under `.state/queue/<agent>/` in the runs folder, checks once a second, and starts when it is first in line and a slot is free; stderr shows its place in line and the minutes it may still wait. `--queue-timeout <minutes>` changes the longest wait (60 by default, 1440 at most); 0 doesn't queue and refuses right away, listing the runs holding the slots. A queued process that ends removes its ticket; a ticket left by a killed process is reclaimed by the next checker once its process is gone or the ticket has expired. `status` lists the queued tickets. A dispatch plan itself holds no slot.
- Runs in the same group must not have overlapping write scopes; this only applies to runs that write files (hands-on work), not to discussions and reviews.
- When the sandbox isn't `read-only` / `workspace-write` (for example `danger-full-access`), Codex can write to any directory: `--cwd` only sets where it starts and **doesn't limit what it can write**. The scope is then held only by the brief and by reviewing the diff afterwards.
- The JSON from `config` is long (tens of KB, mostly `summary` and `effective`); before a handoff only the fields the skill lists are needed: `confirm` and `watch` under `effective.dispatch`, `scenes` (the scene definitions and any mismatches), `agents_status` (each agent's capabilities and whether API keys are set), `model_notes` (where the model notes are and which models have none yet) and `summary.warnings` (models in use without a price or tier, plain-text keys and similar). For a laid-out overview use `config --format md` (a few KB), which has everything in `summary` and opens with the current `confirm` settings.
- After the user changes settings, run `config` to confirm:
  - `resolved_modules` shows each cell's final candidates in `default`, with each one's model, effort and whether it's required;
  - `resolved_scenes` lists, per scene, the cells, `seats` and `gap` that differ from `default` (an empty object when there are no scenes);
  - `project_config` is the project config's path and the cells it overrides (with `--cwd`; `null` when there's no project config);
  - `scenes` is the scene definition in effect and anything that doesn't match (see "Scenes");
  - `image_configured` says whether the user config has an image block: when it's `false`, the `null` image cells are just defaults, not something the user turned off;
  - `agents_status` shows each agent's type and capabilities, whether its key is set, and the executable it uses;
  - `summary` is the overview of the whole config: who each cell goes to, the cells each agent is used in, and warnings (unused agents, plaintext keys, shell access for hands-on work or drawing, old IDs in `agent-aliases.json` that point to IDs no longer there). `check` outputs it too, with check results.

## Passing on what the script prints about the config
- When the script prints "First run: created config file", pass on what it found (Codex, opencode, pi, API keys) and who now gets each kind of task, and suggest running `/foreman:setup` to choose models.
- When the script prints that it wrote into the config file whether each review level uses a gap seat, tell the user: the gap seat can now be switched on or off per level; it was written to match the old behavior (only level 3 reviews have a gap pass); to turn it off, or on at another level, change `review.gap`; and where the original was backed up.
- When the script prints that `projects` in the user config is no longer used, tell the user which entries no longer take effect, and suggest running `/foreman:setup` to move them to each project's `.claude/foreman.json`.
- When the script prints that it rewrote `modules` in the config file to the per-scene form, tell the user: the config now uses the per-scene form, the old content was moved unchanged into `modules.default` and works as before; to configure by scene, add scene blocks under `modules` (see "Scenes"); and where the original was backed up.
- When the script prints that scenes defined in the preferences have no scene block in `modules`, tell the user those scenes are now the same as `default`, and to make them differ, add scene blocks under `modules` as in "Scenes". When `scenes.problems` in the `config` output isn't empty, pass on each item: until they're fixed, handing out work, creating plans and resuming are all refused. When the script prints that the project preferences don't define some scenes, tell the user those scenes don't apply in this project because of the project preferences' scene block; to use them here too, add them to that block.
- When `summary.warnings` has `models_doc_missing`, tell the user: there are no model notes yet; who does UI design and text people read now follows the run cells and these notes, instead of always being Claude; suggest running `/foreman:setup` to create the default version and decide whether to add `claude code` to the run cells.
- When `summary.warnings` has `project_modules_flat`, tell the user this project config still uses the old flat format and suggest `{ "modules": { "default": { … } } }`; if they upgraded from 1.2 or earlier, remind them to check its loosening settings (added candidates, more seats, longer time limits), which now take effect. When it has `project_ignored_keys`, tell the user those keys can only be set in the user config and have no effect in the project config.
- When the script prints that it rewrote the config file in the new format, tell the user: the config uses the new format (`type` is now `codex cli` / `opencode cli` / `api`, `"claude"` is now `"claude code"`), agent IDs were renamed after their models (pass on the list the script printed), the models and efforts actually used are unchanged, and where the original was backed up.
- When the script prints that it rewrote levels as modules in the config file, tell the user: the config now uses `modules`, and every cell keeps its agents, efforts and order; one behavior change: the agents at a discussion level used to all take part, and now they are candidates Claude picks from, so to keep everyone taking part, mark them `"required": true`; the config has no image cells yet; `levels` is kept in the file as a one-line note, so an old version of the plugin stops with an error instead of quietly having Claude do everything; and where the original was backed up. Suggest running `/foreman:setup` to mark required agents and add the two image cells. Keep that `levels` note when editing the config.
- **Codex's read-only sandbox on Windows**: the default elevated sandbox may fail to start even file-reading commands in `read-only` mode. Before setting `read-only` for discussions and reviews, run `check`: if the sandbox won't start, follow its `fix` and set `sandbox = "unelevated"` under `[windows]` in `~/.codex/config.toml`. Without a read-only sandbox (`readonly` is `audited`), read-only is held by the rules and a snapshot comparison afterwards, and any write marks the run failed; see "Read-only" in `references/review.md`.
- When the user wants to change settings, edit the relevant JSON file, then run `config` to confirm.
