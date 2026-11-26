<div align="center">

# claude-foreman

**Make Claude Code the foreman of your AI coding tools.**

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

**English** · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

</div>

![Claude Code × all models: Claude Code commands GPT, Claude, DeepSeek, Gemini and more](docs/images/banner.en.png)

foreman is a Claude Code plugin. Claude Code keeps planning, deciding and checking every result, while hands-on coding, second opinions and code reviews go to Codex, opencode, pi, agy, CodeBuddy or any model with an OpenAI-compatible API, as your config says. You keep talking to Claude Code as usual; there are no new commands to learn.

## Features

- **Claude Code checks the work.** It reads every diff an agent hands back, runs the tests, and sends the work back if it isn't right.
- **Many models in one conversation.** Models from different providers discuss a design or review a change together, each from its own angle, and Claude Code weighs every point on its merits.
- **Your own quota.** Agents run on your Codex plan, opencode subscription or API credit, not on your Claude Code allowance.
- **Sized to the task.** Each step is levelled 0–3: small things Claude Code does itself, bigger ones go to the agents you chose for that level.
- **You stay in control.** Pause points decide when Claude Code stops to ask you, and your notes on each model's strengths guide who gets what.
- **Visible all the way.** Every handoff names the model and reasoning effort, and a live web board shows each model's progress, usage and cost.

![One conversation on the web board: four models discussing at once, with each seat's usage below](docs/images/board-conversation.webp)

## Supported agents

| Agent | Discussions and reviews | Hands-on work | Notes |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ read-only | ✅ | Recommended; the only agent for image generation |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ read-only | ✅ edit or shell | Reaches models from many providers |
| [pi](https://github.com/earendil-works/pi) | ✅ read-only | ✅ edit or shell | Reaches models from many providers |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli) (Google Antigravity) | ✅ read-only | ✅ edit or shell | Verified on Windows 11 |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ read-only | ✅ edit or shell | Verified on Windows 11 with Git for Windows |
| OpenAI-compatible API | ✅ | — | DeepSeek, Kimi, MiMo and others |

With no agents set up, the plugin still works and Claude Code does everything itself.

## Quick start

**Requirements:** [Claude Code](https://claude.com/claude-code), Node.js 18+ and Git 2.25+, plus any of the agents above, installed and signed in.

**1. Install.** One plugin, `foreman`, in English or Chinese; you choose the language during setup. Coming from `foreman-en`? See [Upgrading to 2.0](docs/guide.md#upgrading-to-20).

- **Claude desktop app (recommended):** download `foreman.plugin` from the [latest release](https://github.com/DaydayupV/claude-foreman/releases/latest) and upload it as a plugin.
- **Marketplace:**

  ```
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

**2. Set up.** Run `/foreman:setup` in Claude Code. It asks which language to use, finds the tools on your machine, suggests a config, and lists the files you can edit yourself.

**3. Work as usual.** Ask Claude Code for what you need, for example "Add a date filter to the order export, and cover it with tests." It decides at each step whether to discuss, hand off or review, and tells you who did what.

## How it works

Every request moves through three kinds of steps, each levelled on its own:

- **Discuss** when there are real options to weigh: several models propose independently, then Claude Code decides.
- **Run** to do the work: small changes Claude Code makes itself, larger ones go to an agent.
- **Review** before delivering a risky change: other models review it in a fresh session, and Claude Code checks each finding against the code.

Which agents take each level, how many join, and who must take part all live in your config. See the [user guide](docs/guide.md#how-it-works) for the details.

## Documentation

- [User guide](docs/guide.md) ([简体中文](docs/guide.zh-CN.md)): agents, configuration, pause points, model notes, the web board, safety and upgrading
- [Release notes](https://github.com/DaydayupV/claude-foreman/releases)
- [Intro video](https://www.bilibili.com/video/BV13sxL6aE4Z/) (Bilibili)

## Contributing

Issues and pull requests are welcome. The skill instructions come in English and Chinese, under `foreman/locales/`: change both in the same pull request, and run `npm test` and `node tools/check-package.mjs` before sending it. See [Development](docs/guide.md#development) in the user guide and [tests/README.md](tests/README.md).

## License

[MIT](LICENSE)
