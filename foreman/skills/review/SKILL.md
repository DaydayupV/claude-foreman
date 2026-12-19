---
name: review
description: Have a configured agent (such as Codex) independently review code changes, existing files, conclusions and their evidence, or screenshots and playback files
argument-hint: '[--target diff|files|claims|visual] [--file <path>]... [--base <branch> | --commit <sha>] [--level simple|normal|complex] [--effort <effort>] [--model <model>] [--agent <agent>] [focus]'
disable-model-invocation: true
---

The instructions for this command come in two languages. Read only the file for the user's foreman language, then follow it as this command's instructions:

- English: `${CLAUDE_PLUGIN_ROOT}/locales/en/review.md`
- 简体中文: `${CLAUDE_PLUGIN_ROOT}/locales/zh-Hans/review.md`

The language is on the `foreman language:` line at the start of the session-start reminder. If that line isn't in context, or the language was changed in this session, run `node "${CLAUDE_PLUGIN_ROOT}/skills/dispatch/scripts/cli.mjs" language` to get it.

In that file, a path that starts with the plugin folder variable (`CLAUDE_PLUGIN_ROOT`) starts in `${CLAUDE_PLUGIN_ROOT}` (the folder two levels above this skill's base directory), and where it refers to the command's arguments, use the arguments below.

Arguments: $ARGUMENTS
