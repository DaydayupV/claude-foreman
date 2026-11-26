<div align="center">

# claude-foreman

**让 Claude Code 当你手上 AI 编程工具的工头。**

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · **简体中文** · [繁體中文](README.zh-TW.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

</div>

![用 CC 实现全模型协作：Claude Code 指挥 GPT、Claude、DeepSeek、Gemini 等模型](docs/images/banner.zh.png)

foreman 是一个 Claude Code 插件。规划、决策和验收仍由 Claude Code 负责；动手写代码、出第二意见、审查代码这些活，按你的配置交给 Codex、opencode、pi、agy、CodeBuddy，或者任何兼容 OpenAI 接口的模型。你照常和 Claude Code 说话，不用学新命令。

## 功能

- **Claude Code 把关**：协作方交回的每一处改动，它都逐个看 diff、跑测试，不对就打回返工。
- **一个对话里用上多家模型**：不同厂商的模型一起讨论方案、一起审查改动，各看各的角度，每条意见接不接受由 Claude Code 按论据决定。
- **用你自己的额度**：协作方走的是你的 Codex 订阅、opencode 订阅或 API 余额，不占 Claude Code 的额度。
- **按难度分级**：每一步按 0–3 级定级，小事 Claude Code 自己做，大一些的交给你为这一级选好的协作方。
- **你说了算**：暂停确认节点决定 Claude Code 什么时候停下来问你，你写下的各模型特长决定活交给谁。
- **全程看得见**：每次派活都写明模型和推理强度，网页看板实时显示每个模型的进度、用量和费用。

![网页看板的单对话视图：四个模型同时讨论，下方是每一席的用量](docs/images/board-conversation.webp)

## 支持的协作方

| 协作方 | 讨论和审查 | 动手执行 | 说明 |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ 只读 | ✅ | 推荐；出图只能交给它 |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ 只读 | ✅ edit 或 shell | 能用上多家厂商的模型 |
| [pi](https://github.com/earendil-works/pi) | ✅ 只读 | ✅ edit 或 shell | 能用上多家厂商的模型 |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli)（Google Antigravity） | ✅ 只读 | ✅ edit 或 shell | 已在 Windows 11 上验证 |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ 只读 | ✅ edit 或 shell | 已在 Windows 11 + Git for Windows 上验证 |
| 兼容 OpenAI 接口的 API | ✅ | — | DeepSeek、Kimi、MiMo 等 |

一个协作方都不配也能用，这时所有事都由 Claude Code 自己做。

## 快速开始

**前提**：[Claude Code](https://claude.com/claude-code)、Node.js 18 以上、Git 2.25 以上，再加上面任意几个协作方（装好并登录）。

**1. 安装**：只有一个插件 `foreman`，中英文都在里面，语言在设置时选。以前装的是 `foreman-en`？见[升级到 2.0](docs/guide.zh-CN.md#升级到-20)。

- **Claude 桌面版（推荐）**：从[最新 release](https://github.com/DaydayupV/claude-foreman/releases/latest) 下载 `foreman.plugin`，作为插件上传。
- **插件市场**：

  ```
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

**2. 设置**：在 Claude Code 里运行 `/foreman:setup`。它会先问你用哪种语言，再找出你电脑上装了哪些工具、给出建议的配置，并列出你可以自己改的文件。

**3. 照常干活**：直接告诉 Claude Code 你要做什么，比如"给订单导出加一个日期筛选，并补上测试"。每一步要不要讨论、交给谁、要不要审查，它会自己判断，最后告诉你每一步是谁做的。

## 工作方式

每个请求都会经过三类步骤，每一类单独定级：

- **讨论**：有几种方案要权衡时，几个模型各自独立出方案，最后由 Claude Code 拍板。
- **执行**：动手干活，小改动 Claude Code 自己做，大一些的交给协作方。
- **审查**：交付有风险的改动之前，请别的模型在新会话里审一遍，Claude Code 对照代码逐条核实。

每一级交给谁、派几家、谁必须参加，都写在你的配置里。详见[使用指南](docs/guide.zh-CN.md#工作方式)。

## 文档

- [使用指南](docs/guide.zh-CN.md)（[English](docs/guide.md)）：各协作方、配置、暂停确认、模型特长文档、网页看板、安全和升级
- [发布说明](https://github.com/DaydayupV/claude-foreman/releases)
- [介绍视频](https://www.bilibili.com/video/BV13sxL6aE4Z/)（B 站）

## 参与贡献

欢迎提 issue 和 pull request。skill 说明有英文和中文两套，在 `foreman/locales/` 下：改的时候两种语言在同一个 pull request 里一起改，提交前跑一遍 `npm test` 和 `node tools/check-package.mjs`。详见使用指南的[开发](docs/guide.zh-CN.md#开发)一节和 [tests/README.md](tests/README.md)。

## 许可证

[MIT](LICENSE)
