---
name: dispatch
description: Hand off hands-on coding work to configured agents such as Codex, opencode and pi and check the result, gather other models to discuss complex designs, and have another model review changes independently before delivering them. Load before giving design suggestions or plans, before starting hands-on coding work or graphics (photos, illustrations, characters, scenes, even when they end up as SVG, HTML or an animation), and before delivering changes; also when the user mentions Codex or another agent, asks for a discussion or review, or mentions /foreman:run, /foreman:discuss or /foreman:review.
---

The dispatch instructions come in two languages. Read only the file for the user's foreman language, then follow it as this skill's instructions:

- English: `${CLAUDE_PLUGIN_ROOT}/locales/en/dispatch.md`
- 简体中文: `${CLAUDE_PLUGIN_ROOT}/locales/zh-Hans/dispatch.md`

The language is on the `foreman language:` line at the start of the session-start reminder. If that line isn't in context, or the language was changed in this session, run `node "${CLAUDE_PLUGIN_ROOT}/skills/dispatch/scripts/cli.mjs" language` to get it.

In that file, a path that starts with the plugin folder variable (`CLAUDE_PLUGIN_ROOT`) starts in `${CLAUDE_PLUGIN_ROOT}` (the folder two levels above this skill's base directory), and `references/…` files are in the `references` folder next to it.

**After the conversation has been compacted**, the file you read is gone from context even though this note is still here. Before your next step that sends material to another model, hands work off, resumes a run, acts on discussion or review results, or accepts results, read the file again, and the reference for that stage. Reading again doesn't mean starting over: carry on from the plans, run records and confirmations you already have.

Until you have read it, these always hold:
- Agents (Codex, opencode, pi, agy, CodeBuddy, API models) are called only through the script `${CLAUDE_PLUGIN_ROOT}/skills/dispatch/scripts/cli.mjs`, never directly.
- Discussions and reviews never change project files.
- Whether to ask the user before starting or adopting comes from `effective.dispatch.confirm` in the `config` output.
- Verify what other models report before relying on it; incomplete or failed work is reported as such.
