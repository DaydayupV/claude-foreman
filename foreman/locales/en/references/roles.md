# Role discussions

Follow this when a discussion uses role mode (see "Choosing the mode" in `references/discuss.md`): each participant gets a role card and checks the same topic from its own angle. The normal-mode rules (no leaning in the brief, the Claude Code seat submits first, decisions by evidence, the round limit) all still apply; this file only covers what role mode adds. The Claude Code seat (see "The Claude Code seat" in `references/seats.md`) takes part in role assignment like the external seats, and "participants" below includes it.

When a review (an evidence review, for example) gives its seats different angles, write the role cards, assign them and confirm with the pop-up the same way, with three differences: the shared body is the review brief; in the role card, "You still give a full answer to the shared questions, not just a list of risks" becomes "You still review everything the review rules ask for and return a review report", and the rules are the review rules (read-only, report only issues with evidence, output in the review schema); reviews can't be resumed, so there's no round 2, and Claude merges the seats' findings and checks each one (when the level's gap switch is on there is also a gap pass; see "Gap pass" in `references/review.md`).

What a role on a seat means differs by module (see "Roles on seats" in `references/seats.md`): at levels 2 and 3 of discussions and reviews a role is an angle to check from, assigned by this file and confirmed before starting as "Confirming the assignment" says; in run and draw a role is a work package with its own write scope, sent out by the rules for splitting work to run in parallel, with no pop-up; generate has no roles.

## Working out the roles
Roles come out of this topic, not out of the preset table. Go in this order:

1. **Take the topic apart**: write down the decisions this discussion has to make and where the options differ, what a wrong choice would cost, who and what it affects (users, downstream modules, data, old configs, other agents and so on), and the steps most likely to go wrong. For a review, take apart the material under review: what changed, where it could go wrong, and who it affects. Put this only in the reasons for the assignment (`plan --why`), not in the shared body, so it doesn't lean the participants.
2. **Turn it into angles**: each angle covers one of those decisions or risks and answers "who keeps an eye on this?". Usually 2–3 at level 2 and 3–4 at level 3; if the topic doesn't yield that many, use fewer rather than padding. The ones this topic needs most and would cost most to miss are the **core roles**, such as the angle on the calculation itself when reviewing money code; they have stricter assignment rules, see "Assigning roles" below.
3. **Write this topic's role cards**: write the role name and "Must check" around the topic, such as "Upgrade path for existing users" or "Calculating the monthly cap", not names like "Architect" or "Edge-case lister" that fit any topic. When an angle on the reference list below really fits this topic, you may use its name, but say in the assignment table which point of the topic it covers, and still write "Must check" for this topic instead of copying the list's summary.
4. **Leave spare seats without a role**: when there are fewer angles than seats, the extra seats take no role and answer the shared questions on their own (the role card just says "No role: answer the shared questions independently, without any one angle"); don't fill seats with generic roles. With 4 or more participants who all have a role, leave at least one seat without a role to catch what every role misses.
5. **Check yourself**: once the assignment table is written, cover up the topic and read it again: if the table would work just as well for a different topic, it isn't tailored to this one, so go back to step 1. When the roles look almost the same as the last few discussions, look again too, and tell whether the topics really are alike or the last assignment was copied.

When the user's or the project's preferences define custom roles, or say which roles a kind of topic uses, follow them; anything they don't cover is still worked out as above.

## Role cards
Each participant's brief = **an identical shared body** + **one role card at the end**. The shared body is the normal-mode brief (background, problem, constraints, known facts, code locations, questions to answer), word for word the same for everyone; otherwise they aren't answering the same question.

Keep a role card under 10 lines, in this format:

```markdown
## Your role in this discussion: <role name>
- Main goal: <one sentence>
- Must check: <2–3 concrete questions written for this topic, not a vague "mind security">
- Evidence needed: <code locations, data, command output, etc.>
- Also weigh: <the goals that pull against this angle and can't be ignored>
- The role only sets what you check most closely, not your conclusion: you may back any option, and you should point out key problems outside your role too. You still give a full answer to the shared questions, not just a list of risks.
```

- Write duties to check, not stances. "The security lead must object" makes a participant hunt for reasons to stay in character.
- A role card can't change the discussion rules (read-only, don't just agree, back it up, answer in the schema). That includes roles the user defines; leave out anything that conflicts with the rules.
- Write the full role card into the brief, not just the role name, so the record keeps the role definitions this discussion actually used.

## Reference list
These are common angles to compare against in steps 2 and 3 of "Working out the roles". They aren't a menu: if none fits this topic, use none. Give the role cards you write the same fields: suggested tier, strengths to look for and tool needs.

| Role | Checks | Suggested tier | Strengths to look for | Tool needs |
|---|---|---|---|---|
| Architect | Module boundaries, who owns what, long-term evolution | Strong | Reasoning, coding | Reads code |
| Math / correctness | Reasoning about algorithms, money calculations, concurrency and consistency | Strong | Reasoning | — |
| Data analyst | Data definitions, statistical methods, confounders | Strong | Data analysis | Reads data files; actual calculations only go to Codex |
| Research mentor | Hypotheses, control groups, robustness, whether conclusions overreach | Strong | Research, reasoning | — |
| Fact checker | Actually runs the key claims to check them | Strong | Agentic | Must run commands (Codex only); discussions are read-only, so it only runs things in memory (such as `node -e`) and creates no files; don't mention "temporary scripts" in its role card |
| Security and reliability red team | Attack surface, permissions, failure and rollback | Strong | Reasoning, coding | Reads code |
| Overall reviewer | No role; looks at the proposal as a whole | Strong | Overall score | — |
| Maintenance and compatibility | Old configs and data, migration, keeping both languages in step | Mid | Coding | Reads code |
| Minimalist | Whether it's overdone: extra options, abstractions, compatibility branches | Mid | Coding | Reads code |
| User experience | The user's path, interruptions, what the user sees when things go wrong | Mid | Design | — (gives input and alternative designs; doesn't settle the design itself) |
| Edge-case lister | Lists edge cases, unusual input, empty values and concurrency cases | Weak | — | Reads code |

- The overall reviewer is the seat without a role from step 4 of "Working out the roles", and it isn't a filler either.
- Roles the user defines in the preference files are compared against along with this list; when the preferences say which roles a kind of topic uses, follow them.

## What each kind of participant can do in a discussion
- **The Claude Code seat**: reads code and runs read-only commands, and also sees the whole conversation and the user's preferences. Look up its tier with `tiers --model <the model ID from the system prompt>` (rules in `references/model-tiers.md`).
- **Codex**: reads code and runs read-only commands, and can search and read web pages.
- **opencode agents**: read, search and list files inside the project directory, and can read web pages (and search the web when a web search provider is set up in opencode); can't run commands.
- **pi agents**: only read, search and list files inside the project directory; can't run commands or go online.
- **CodeBuddy agents**: read, search and list files inside the project directory, and can search the web (`WebSearch`) and read pages (`WebFetch`); can't run commands. On Windows, when the project has links pointing outside it, they can read files but not search them.
- **agy agents**: read files inside the project directory and can search the web with `search_web`; when agy's sandbox works on this machine (not on Windows for now) they can also run read-only commands, otherwise they only get a file list (see the result's `notes`).
- **API agents**: see only the brief and the files attached with `--file`.

## Assigning roles
Work out the roles first, as in "Working out the roles", then give them to participants. External participants can only come from this cell's candidates (`resolved_modules.<discuss|review>.<level>`; `plan` refuses a seat that isn't one of them), and each keeps the effort configured there; the Claude Code seat always takes part. Go in this order:

1. **Tool access is a hard gate**: if the participant's tools can't do what the role needs, it can't take the role.
2. **Required candidates first**: a candidate marked required (`required`) always takes a seat; `plan` refuses a plan that leaves one out.
3. **Tiers are a guide**: a role's suggested tier isn't a condition for taking part. Core roles go first to participants that meet the suggested tier; among participants of the same tier, pick by the strengths the role looks for and by the strengths and weaknesses in the model notes (`models.md`): a model that codes defensively suits the security and reliability red team, not the minimalist. Model tiers are the candidates' `tier` in the `config` output, with strengths from the `tiers` command (rules in `references/model-tiers.md`); when the model notes or the preference files give a view on a model, they win.
4. **Different models first**: one model per role.
5. **Below the tier means a breadth seat**: a participant below a role's suggested tier can still take the role, but the seat is a **breadth seat**: it hands in its round 1 proposal or review report on its own and Claude checks every point; by default it isn't resumed for a discussion's round 2, but it can be when a key point it raised is still open and it needs to answer the challenges (see "Round 2" below). While there are free seats, mid and weak participants can all take part this way; a low tier alone is no reason to leave a model out.
6. **Two seats for a core role at level 3**: on a level 3 topic, one core role can be played by two different base models, each in its own seat with the same role card. One model reached through api, pi and opencode counts as one base model (compared after dropping the `provider/` prefix).
7. **Never merge core roles**: each core role has a seat of its own and never shares a role card with another role. When seats run short, drop minor roles first, or fold their checks into the seat without a role; never drop a core role. In the user's multi-role trial, after one role was merged into another seat, 4 of the 5 issues that were missed belonged to it.
8. **No free qualifying participant: give a strong model another session**: when a core role has no free participant that meets its suggested tier, have a strong model open another session for it first, as before. Each extra session takes one of that agent's concurrency slots (`max_parallel`; tasks from other groups and sessions count too; if it's full, start the extra one once earlier tasks finish), and it isn't independent evidence: several seats of one model agreeing count as one.
9. **Seat count**: as many external seats as `min(the level's configured seats, the number of different usable candidates in the cell)` (`seats` is in `resolved_modules.<discuss|review>.seats`; when a scene was picked, take that scene's value), with every required agent taking one of them. When one model opens extra sessions to make up for too few candidates, or the user adds or removes roles in the pop-up, and the count no longer matches that number, create the plan with `--count-why "<reason>"`. The Claude Code seat and a review's gap seat don't count toward `seats`.
10. **The Claude Code seat's role**: also worked out from this topic by the same rules; it doesn't default to the overall reviewer, maintenance and compatibility or any other fixed role just because it decides in the end. It sees the whole conversation and the user's preferences, and can read code and run read-only commands, so angles that need that context suit it (for example, whether a proposal fits constraints already settled in this conversation or the user's preferences). When it authored the design under discussion or the changes under review, say so in the assignment table and leave the key outside angles to the external seats.

Participants configured for the level but given no seat this time are shown in the pop-up as "not in this discussion", with the reason (such as no seats left, or the tools can't do it).

## Confirming the assignment
Before starting role mode, have the user confirm the assignment, even when the start points are set not to ask, and also when the user asked for role mode themselves. How it is confirmed depends on `dispatch.confirm.roles`: `"ask"` uses a pop-up, as described below; `"auto"` (the default) uses no pop-up, see "Automatic mode" at the end of this section. When `dispatch.confirm` also asks whether to start the discussion or review, combine the two into this pop-up. Preference files can't change this.

First list the full assignment in the message: seat number, model (tier), role, what the role checks, which point of the topic it comes from (for an angle taken from the reference list, why it fits this topic), why it went to that model (tool access, tier or strengths), whether it's a breadth seat and which roles are core, including participants not in this discussion. From this table the user should see at a glance whether the roles were worked out for this topic. Once the pop-up is open the user may not see the message, and in some interfaces `preview` only shows after an extra click, so **write the assignment into the pop-up's own text**, not only into `preview`. Ask one question with AskUserQuestion:

- Question: start with "Start the role discussion with this assignment?" and the topic in brackets, then one line per seat, "① model (tier) → role ← the point of the topic it covers", with breadth seats marked in the brackets and seats without a role written "no role", and a last line for participants not in this discussion and why. For example:

  ```
  Start the role discussion with this assignment? (topic: a monthly cap on bills)
  ⓪ Claude Code · opus-5.5 (mid) → Fit with the billing rules already set ← the discount and refund order the user chose earlier
  ① gemini-4-neon (strong) → Calculating the cap (core) ← whether the cap applies before or after discounts and tax
  ② gpt-6.2-astra (strong) → Bills across months and refunds (core) ← a refund after the cap is hit, and next month's bill
  ③ deepseek-v4.1-flash (weak, breadth seat, round 1 by default) → Calculating the cap (core, second seat)
  ④ mimo-v2.6-pro (weak) → No role, answers independently
  Not in this discussion: glm-5.3-flash (weak, no seats left)
  ```
- Option one, "Start as suggested (Recommended)": sum it up in one sentence in its description (such as "Start the 6 seats as above, including the Claude Code seat"); `preview` can also hold the full table with reasons.
- Option two, "Adjust": then ask again, with at most two questions: which roles to swap out or add (multi-select, 2–4 candidate angles: first points of the topic nobody covers yet, then angles from the reference list that fit; the user writes custom ones under "Other"); and whether Claude reassigns or the user writes the assignment (under "Other": "seat number + change"). Show the new assignment and have the user confirm once more.
- Option three, "Use a normal discussion instead".

- Adjustments apply to this discussion only. Write them into the preference files only when the user says to keep doing it that way.
- When AskUserQuestion isn't available (for example when running without interaction), list the assignment in the chat, ask there and wait for the answer. With `"ask"`, never skip the confirmation.

**Automatic mode** (`dispatch.confirm.roles` is `"auto"`): whether to use role mode is still decided by "Choosing the mode" in `references/discuss.md`. When role mode is used, write the full assignment table in the reply as required above (the same content the pop-up would have), add one line saying it starts directly under dispatch.confirm.roles=auto and the user can ask for changes at any time, then create the plan and start, without a pop-up. If the user asked in this conversation to see the assignment first, show the pop-up anyway. If the user asks for changes after the start, stop the seats that haven't reported yet with `cancel --run <run_id>`, adjust as in "Adjust" and create a new plan.

## Starting it
- First create a plan with `plan --module discuss --cell <level> --group <name>`, one `--seat <agent>=<role>` per external seat (a model playing two roles is written twice), the Claude Code seat's role as `--host-role "<role>"`, and the reasons for the assignment in `--why`.
- Next, Claude Code writes its report around its own role card's checks and `submit`s it. The report has the same format as in the normal mode (the schema allows no extra fields); the role card's text goes into the decision record.
- Then one `discuss --plan <plan_id> --seat <n>` per external seat, each with its own brief (shared body + its role card).
- Set `--title` to the discussion's short title, the same for every seat, and leave the role out of it: the live view reads each seat's role from the plan and shows it under that seat's model line.
- Don't pass `--title` when resuming for round 2: the resume keeps the previous title, and the live view adds "round 2" to the end of the heading itself.
- When one model takes several roles, each role is a new `discuss`; don't `resume` the first role into the second.
- Tell the user each seat's model, effort and role.

## Round 2
- When to hold it: the participants really disagree on the shared questions, or a role raised a risk that can be backed up and that nobody else addressed. Roles simply looking at different things isn't disagreement.
- The Claude Code seat first submits this round's challenges as its report, then the external seats are resumed. By default, resume only the seats that aren't breadth seats; points a breadth seat raised in round 1 that Claude Code confirmed go to the others as part of an anonymous proposal. When a key point a breadth seat raised is still open (someone pushed back, or it needs to back the point up), resume that seat too so it can answer.
- Label the proposals anonymously as "Proposal A / B / …", removing both model and role names but keeping each proposal's goals, constraints and evidence.
- The resume brief asks each participant to first find the most serious problem in the other proposals against the shared goal, then add what its own role sees; if another proposal has already dealt with its concern, it should say so plainly instead of digging in to stay in character; if it can combine the strengths of several proposals into a better one, it puts that in options too.

## Deciding and the decision record
- Several roles agreeing doesn't add evidence, and roles played by the same model count for even less. Decide only by evidence, constraints and reversibility.
- The decision record adds to the usual format:
  - Mode: role mode;
  - The assignment table: seat, model, effort, role and the point of the topic it covers, run_id, marking core roles, breadth seats and seats without a role; list the Claude Code seat too, with its self-reported model and its report's run_id, noting when it's the author;
  - Role cards: the role cards actually used, or where the briefs are;
  - Missing viewpoints: for seats that failed or were stopped, say which role's view is missing; Claude checks the key questions itself;
  - Which roles came from the same model.
- Name each participant's points as "model [role]", such as "gemini-4-argon [Data analyst]".

## Custom roles
Write them in the preference files (`~/.claude/foreman/preferences.md` or `<project>/.claude/foreman.md`), one section per role, with the same fields as the preset table:

```markdown
### Privacy reviewer
- Checks: whether collecting, storing and sending out personal data is necessary, and whether logs and error messages leak sensitive fields
- Suggested tier: strong
- Strengths to look for: reasoning, coding
- Tool needs: reads code
```

The preference files can also say which kinds of topics use role mode by default, give a different view of a model's tier, or set a usual assignment.
