---
name: setup
description: Setup guide - choose the language, detect this machine's tools, list the models and efforts available, show the current config and suggested changes, and change the config as you choose
argument-hint: '[optional: a language ("English", "中文"), or just one part, e.g. "add DeepSeek", "use GLM through opencode", "use DeepSeek through pi" or "add a model to discussions"]'
disable-model-invocation: true
---

**If the arguments only name a language** (such as `English`, `en`, `中文`, `简体中文`, `Chinese`, `zh-Hans`, or "follow the system"): run `node "${CLAUDE_PLUGIN_ROOT}/skills/dispatch/scripts/cli.mjs" language --set <en | zh-Hans | auto>`, tell the user in the new language what foreman now uses and that `/foreman:setup` without arguments goes through the whole setup, and stop here.

Otherwise the setup instructions come in two languages. Read only the file for the user's foreman language, then follow it as this command's instructions:

- English: `${CLAUDE_PLUGIN_ROOT}/locales/en/setup.md`
- 简体中文: `${CLAUDE_PLUGIN_ROOT}/locales/zh-Hans/setup.md`

The language is on the `foreman language:` line at the start of the session-start reminder. If that line isn't in context, or the language was changed in this session, run `node "${CLAUDE_PLUGIN_ROOT}/skills/dispatch/scripts/cli.mjs" language` to get it. If the user picks another language during setup, read the other file and carry on from the same step.

In that file, a path that starts with the plugin folder variable (`CLAUDE_PLUGIN_ROOT`) starts in `${CLAUDE_PLUGIN_ROOT}` (the folder two levels above this skill's base directory), and where it refers to the command's arguments, use the arguments below.

Arguments: $ARGUMENTS
