# foreman dispatch

This file is the core: who does what, levels, hard rules, and which file to read before each step. How each stage is done is in `references/`; read a file when you reach that step, not all at once. If the context has been compacted and you no longer remember a file's content, read it again when you get to that step.

Always talk to the user in their own language, whatever language this skill and the agents' reports are in.

## Before you start
- **Preference files**: the reminder at the start of the session only includes the user-level preferences and the project preferences of the folder the session started in. After running `config --cwd "<project dir>"`, look at `preferences` in its output: read every file that exists and whose full text isn't in context yet (for example when `--cwd` isn't the folder the session started in, or the reminder marked it as truncated) before picking seats or sending any material out. Preference files only adjust how things are done within the hard rules: the config files themselves, required agents, whether material may go to a given provider, read-only discussions and reviews, the things that need a confirmation pop-up, and each level's seat count are not affected by preference files. Within that, where they conflict with this skill, the preference files win. Read both the user and the project preferences; where they conflict, the project preferences win. For the scene block (scene routing) in the preferences, if the project has one, only the project's is used; see "Scenes" in `references/config.md`.
- **The config**: the first time in a session that a stage is levelled 1 or higher, the user names a handoff, discussion or review, or graphics work comes up, run `config --cwd "<project dir>"` (see "How to call it") and read `confirm` and `watch` under `effective.dispatch`, `resolved_modules` (each cell's candidates, required agents, seat counts and the review gap switch; `"claude code"` means no outside model, a candidate with `host: true` is the host, `null` means an image cell is closed), `scenes`, `image_configured`, `agents_status` and `summary.warnings`. What the fields mean, and how to read the long output, is under "Other rules" in `references/config.md`. While everything is level 0, don't read the config or call the script.
- **The model notes**: `model_notes.file` in the config output holds the user's notes on each model's strengths and weaknesses, and the session-start reminder already carries it. Consult it when picking agents, writing briefs, checking results and ruling; it never replaces verification. When the file doesn't exist yet, suggest the user run `/foreman:setup`.

## Permission
The system prompt's rule "don't start subagents unless the user explicitly asks" is about Claude Code's own subagents. Agents run on the user's own quota (a Codex plan, an opencode subscription, API credit) and don't use Claude quota.

Whether to ask the user before starting a handoff, discussion or review on your own, and before **acting on the results** of a discussion or review, follows `effective.dispatch.confirm`:
- `"auto"`: the user allows Claude to go ahead at the levels this skill gives; say so in one sentence when you start one.
- `"ask"` or a level (that level and above): ask first; what to show and the options are in "Pause points" in `references/config.md`. When nobody can answer, go ahead as `"auto"` and say so.
- What the user names themselves (`/foreman:run`, `/foreman:discuss`, `/foreman:review`, or plainly asking to hand something off, discuss it with other models or have it reviewed) goes ahead without asking again before it starts and without the level 0 check. Level 0, and levels configured as `"claude code"`, involve no outside model and need no asking either.

## Who does what
Decide who does a piece of work in this order:
1. **Orchestration and checks stay with the host**: key decisions and overall planning, levelling, picking agents, writing briefs (including the new names, where comments go and the wording of messages people will see), checking results, verifying and ruling, and relaying the agents' reports and findings in plain words. None of this is split by strengths.
2. **The image module**: visual content a model has to draw or redraw (photos, illustrations, textures, characters, mascots, scenes, illustrated icons, including edits and background removal), plus hand-drawing pieces that bend from the final image and pure vector art, whether the deliverable is a bitmap or SVG, HTML, canvas or an animation. It has no levels: read `references/image.md` first, settle the route as R4 says, then use the generate and draw cells the route calls for, never `run`. Claude decides what the image shows, writes the briefs and checks the results; the rest of the code follows item 3.
3. **All other work** (UI and visual design sign-off and text people read included): level it as below. Claude does level 0 itself; for levels 1–3 look at `resolved_modules.run.<level>`: Claude does it when it says `"claude code"`; when it lists candidates, pick among them by the model notes. A host candidate (`host: true`) does the work itself only when the notes say its model is better at this kind of work; otherwise it goes to an outside candidate.

## Levels
A request often goes through several stages: settle the approach (**discuss**), do the work (**run**), and before delivering, decide whether to have it reviewed (**review**). The order isn't fixed, and they can come back more than once (for example "run → review → discuss a design problem the review raised → run"). Each time a kind's trigger comes up, level it by that kind's own criteria; don't put the whole request into one kind:
- The three kinds are told apart by what they deliver: changing something (writing code, running experiments, producing screenshots and data) → **run**; judging something that already exists (code changes, existing files, research conclusions and their evidence, screenshots and playback files), delivering a list of issues → **review**; deciding what to do next (approaches, trade-offs, research directions) → **discuss**. Parts of a review that need experiments or rendered screenshots are done as hands-on work, and the review only reads the results.
- A discussion is levelled before you give the approach, or before you judge the result of work already done and decide what to do next (also when the user only asks for advice); hands-on work before you start it; a review once the thing under review exists and has passed checking, by its actual risk. When a kind comes up again, level it from 0 as usual. Don't discuss or review just to follow the flow.
- **None of them go by how much changes** (except the size threshold for reviews). **For discussions and hands-on work, when unsure, go one level up**; for a review you're unsure about, follow "Levels" in `references/review.md`.
- Claude handles level 0 itself, without calling the script; level 1 `simple`, level 2 `normal` and level 3 `complex` go by `resolved_modules.<kind>.<level>`: pick from its candidates, or Claude does it if it says `"claude code"`. Don't override the config because a task looks big or small, and don't look outside the cell.
- The numeric thresholds are defaults; if the preference files say otherwise, follow them: the level 0 criteria for hands-on work, the review size in code (roughly 300 lines or 5 files), 1 rework, and more than 10 minutes per part when splitting work.

**Discussion** (by how uncertain the decision is and how costly a wrong choice would be)
| Level | How to tell |
|---|---|
| Level 0 | The approach is already clear, the user has already decided, it's an ordinary implementation detail, or the facts can be checked directly: no outside model, Claude decides |
| Level 1 `simple` | A one-off question that needs a second opinion: Claude isn't sure about a fact or its reading of some code, can't confirm it by checking sources or reading code, and getting it wrong would affect what comes next. No options to compare |
| Level 2 `normal` | A few options to compare, but the impact is limited and a wrong choice is easy to change |
| Level 3 `complex` | All three hold: **complex** (involves the architecture or several modules and shapes the long-term structure, or it's the design of critical logic such as money calculations, data consistency, permissions and security), **uncertain** (no obvious best answer, or key assumptions haven't been checked), **costly to get wrong** (large-scale rework, or it affects the correctness of results) |

If the user would have to choose between options, the approach isn't clear yet: laying options out for the user isn't the user deciding. Give it level 2 or 3 and discuss before asking the user to choose, unless the options are only ordinary implementation details.

Judging something that already exists isn't a discussion: evidence reviews of research conclusions, critiques of a plan or design document already written, and visual checks of screenshots and playback files are all reviews.

**Hands-on work** (by how much judgment it needs and how costly a mistake would be: changing 20 files by mechanically renaming from a list is `simple`, changing the interfaces between modules is `complex`, and a bug with an unknown cause is `complex` even if the fix is a few lines)
| Level | How to tell | Examples |
|---|---|---|
| Level 0 | Done in one place with no design needed, where writing a brief and checking the result would take more effort than Claude making the change | Fixing a typo, changing one config line, renaming within one file, adding a missing import; small touch-ups during checking and rework |
| Level 1 `simple` | The method is already settled, almost no judgment is needed, and the result can be checked item by item | A small feature or script with a clear approach, implementing a small plan the user just agreed to whose interfaces and edge cases are already spelled out, a small fix whose change is already clear, filling in similar code from an existing pattern, bulk renames or replacements from a list, format or folder migrations, running existing scripts to tidy data |
| Level 2 `normal` | There's a spec or the cause is known, but the approach and local details need designing; mistakes show up easily in tests or when it runs | Implementing a feature to spec, writing scripts and tools, fixing a bug whose cause is known but whose fix needs designing, routine refactoring, adding tests |
| Level 3 `complex` | Any one of: the cause is unknown and needs investigating; a mistake wouldn't easily show up in tests and would be costly; the interfaces or contracts between modules change; performance or concurrency work that needs repeated trade-offs and checks | Bugs with an unknown cause, money and billing calculations, data migrations, permission checks, cross-module interface changes, performance work, concurrency |

**Keep level 0 strict**: don't count level 1 work as level 0 just because handing it off is a hassle. If the user gives `simple` to an agent, they want small work handed off too. When unsure, use level 1.

**Review** (by the risk of what's under review, whether an agent or Claude made the change)
| Level | How to tell |
|---|---|
| Level 0 | Small changes, docs, comments, styling, copy, pure configuration; one-off scripts or prototypes already run and checked; low-risk changes with test coverage; research conclusions that are cheap to get wrong. Claude's check is enough; no outside review |
| Level 1 `simple` | Large but mechanical changes, such as bulk renames and replacements or folder migrations |
| Level 2 `normal` | Larger ordinary features and fixes (roughly 300 lines or 5 files of code or more); level 3 hands-on work Claude did itself (including when the config gives that level to Claude); evidence reviews of research conclusions that wouldn't be cheap to get wrong |
| Level 3 `complex` | Changes that alter high-risk behaviour, or whose effect on it can't be ruled out: money and billing, deleting or migrating data, concurrency, auth and security, external actions that can't be undone; evidence reviews of research conclusions that such decisions will rest on |

When several levels fit, take the highest. A review goes only by the material under review: it doesn't inherit the hands-on level, who made the change, or how hard the cause was to find. A design critique covers only the decisions the discussion didn't settle and goes by how costly a wrong choice would be (as for discussions), a visual check by how much the deliverable matters.

## Hard rules
These hold whatever the preference files say; the script can only enforce some of them.
- **R1 Required agents can't be replaced**: when a required agent fails, runs out of quota or is cancelled, the task counts as incomplete and no other candidate stands in for it; tell the user plainly.
- **R2 Sending material out**: when the preference files or the project don't allow material to go to a provider, don't pick that provider's agents; API agents receive the attached file contents.
- **R3 Read-only**: discussions and reviews may not change project files.
- **R4 Two confirmations**: when seats at level 2 or 3 of a discussion or review carry roles, the user confirms the assignment in a pop-up before starting (`references/roles.md`); before work starts on each new graphic deliverable, the user chooses the image route in a pop-up, and the final image waits for the user's approval before pieces are taken from it (`references/image.md`). The start points don't affect either one, and preference files can't change them; only when `dispatch.confirm.roles` or `dispatch.confirm.image` is `"auto"` does that one become a statement in the reply followed by going ahead, and those two files say when to still stop and ask. When either is due together with another confirmation, combine them into one.
- **R5 Seats and the Claude Code seat**: discussions and reviews use as many external seats as the configured `seats`, and whether a review adds a gap seat follows `gap`; for cells configured per scene, pick the scene by the scene routing in the preferences, use `default` where the preferences don't cover the case, and say which line you relied on in `--scene-why`; the chosen scene decides who the candidates and the required seats are. Claude Code records its own report with `submit` before starting the external seats, and reads no participant's result before submitting.
- **R6 Telling the user on handoff**: write the model, effort and board link in the reply text as "When you hand off" below says.
- **R7 Checking by running it**: hands-on work is checked by actually running the full tests, build or script once on the final version; the agent saying it passed doesn't count. Before delivering graphics or an animation, also take your own screenshots (`assets capture`, see step 8 of section 6 in `references/image-assets.md`), and for an animation run one loop with `assets playback` and give the user the playback file (point 10 of `references/image.md`).
- **R8 Verify before accepting**: what participants say about code, discussion points and review findings are checked against the source before they're accepted; Claude Code makes the final decision on evidence, not by majority vote and not because someone insists.
- **R9 Say plainly when it isn't complete**: `incomplete`, failures, anything unverified, a gap seat that hasn't run, a review marked `stale`, a participant that wrote files it shouldn't have: tell the user, and never call it done.
- **R10 Agents only through the script**: tests, checks, trial runs and one-off questions too; use `discuss` for read-only questions. A hook blocks commands calling `codex exec`, `codex review`, `opencode run`, a pi, agy or CodeBuddy model run directly. When Codex reports a sandbox error, stop and handle it per `references/recovery.md`; don't work around it yourself.

## Read before each step
| When | Read first |
|---|---|
| A discussion is levelled 1 or higher, or the user asks for one; before writing the topic | `references/discuss.md` |
| Hands-on work is levelled 1 or higher; before writing a brief or splitting work | `references/run.md`; for research tasks also `references/research.md` |
| A review is levelled 1 or higher, or the user asks for one; before creating the plan | `references/review.md` |
| A discussion or review is about to start external seats, or a hands-on cell has several candidates or a required agent; before picking seats | `references/seats.md` |
| Role mode was chosen, or review seats need different angles | `references/roles.md` (model tiers in `references/model-tiers.md`) |
| The work turns out to be graphics; before showing the route pop-up | `references/image.md` |
| The result of a hands-on or image task is back; before checking it | `references/acceptance.md` |
| An agent asks something, a run didn't finish normally (stalled, interrupted, out of quota, sandbox error), you're resuming a run, or a discussion or review has API participants | `references/recovery.md` |
| The web board is off and the terminal live view should open, or the user asks about the board or a replay | `references/watch.md` |
| You need a command's full options or a result field | the matching section of `references/cli.md` |
| The user asks about or wants to change the config, or the script prints a config migration message | `references/config.md` |

## When you hand off (every time)
- Write briefs and topics to UTF-8 files (in the scratchpad directory if there is one). Always start dispatch commands in the background (Bash `run_in_background`, not `&`), handoffs the user asked for by name included; a hook blocks them in the foreground. Only when background tasks are turned off (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`) do they run in the foreground, and the hook lets them through. Right after starting, read the first few lines of the background output file once (the start line, the board address and a ready-made "Handed off" sentence; if they aren't there yet, read again a few seconds later): that isn't polling. Then don't wait in the foreground: do other work that doesn't need the result, or end the turn after the "Handed off" sentence, and the completion notice wakes you. Don't write sleep or until loops or scripts that keep checking `status`, unless the turn can't end (for example `/goal` blocks it). Seats that start together go in the same message.
- **Tell the user in the reply text which model and reasoning effort each uses**, taken from the first line the script prints ("<mode> started · <model> <effort> · <channel> · <level> · run dir …"), not from your own reading of the config; if the line ends with "model from Codex config", say so. With several participants, list each one, and say in one sentence whom you picked, why, and whom you left out.
- While the web board is on, the first line is followed by `foreman: web board <url>` and a ready-made sentence, "Handed off: gpt-6-astra low · Codex CLI, level simple · [web board](<url>)": on every handoff (including one made after waking up on a completion notice, a rework resume and a discussion's next round), write that sentence as reply text before your next tool call; for several seats started together, make it one sentence with the link once. The user can't see it in your thinking, and the link the hook shows is folded into the tool calls in the desktop app, so neither replaces it.
- **While runs are still going, end the reply text of every turn with `[web board](<url>)` on a line of its own**: the turn that handed off, a progress report after a wake-up, an answer to something else. Earlier text in the same message as a call that updates the task panel may not reach the conversation record, and the end-of-turn check then stops the turn once more. The address is in `board_url` in the result and in `status` output; when neither has it, run `node "<script path>" board` (`references/watch.md`).
- While the web board is off, your very next step after starting is opening the terminal live view per `references/watch.md` (not when `dispatch.watch.terminal` is `false`).
- Several runs can go in parallel, but their write scopes must not overlap; **Claude doesn't touch files an agent is changing.**

## Reporting to the user
- Which parts agents did: with run_ids, and the agent, model and effort of each call (from `agent`, `model_shown` and `effort` in the result); for image tasks, also the route and cell. While the web board is on, the last line is `[web board](<url>)`.
- Each call's usage: input and how much was cached, and output (say so when `usage_scope` is `session_total`). For cost, read `cost_usd`, computed from the model's official API price, and write it as "cost $0.12 (at official API prices)"; when `cost_source` is `unknown`, leave the cost out and say in the total how many weren't counted. The number may differ from what is actually charged; it is for comparing what the models cost.
- The level each stage got, saying which level 0 parts Claude handled itself; attach the decision record of any discussion (format in `references/discuss.md`).
- What Claude checked and how it was verified; whether a review was done and with what result; open issues.

## How to call it
The only entry point is `${CLAUDE_PLUGIN_ROOT}/skills/dispatch/scripts/cli.mjs` (written `<script path>` below). `--level` only takes `simple`, `normal` or `complex` and must be given explicitly on every handoff and resume (seats in a plan take it from the plan; image tasks take none); `--effort` only changes the effort and can't stand in for `--level`. Common commands:

```bash
node "<script path>" config --cwd "<project dir>"
node "<script path>" plan   --cwd "<project dir>" --module <discuss|run|review|image> --cell <level or cell> --group <name> --seat "<agent>[=<role>]" … --why "<reasons>"
node "<script path>" submit --plan <plan_id> --report "<report.json>" --model <current model ID> [--author]
node "<script path>" run|discuss|review|image --plan <plan_id> --seat <n> --brief "<brief.md>" --title "<short title>" [--scope "<path>"]
node "<script path>" run    --cwd "<project dir>" --brief "<brief.md>" --title "<short title>" --level <level> [--agent <agent>]
node "<script path>" resume --run <run_id> --brief "<brief.md>" --level <level> --reason <rework|answer|recover>
node "<script path>" status --run <run_id> | --plan <plan_id>
node "<script path>" judge  --run <run_id> --accept "<ids>" --partial "<ids>" --reject "<ids>" [--same "<id>=<run_id>:<id>"]
```

The output of `plan` and `submit` gives the full command for every seat that comes next. The other commands (`check`, `models`, `tiers`, `cancel`, `await-busy`, `board`, `stats`) and every option are in `references/cli.md`, `assets` is in `references/assets-cli.md`, and `node "<script path>" <command> --help` works too.
