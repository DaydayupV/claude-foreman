<div align="center">

# claude-foreman

**讓 Claude Code 成為你手邊 AI 程式開發工具的工頭。**

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · [简体中文](README.zh-CN.md) · **繁體中文** · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

</div>

![用 CC 實現全模型協作：Claude Code 指揮 GPT、Claude、DeepSeek、Gemini 等模型](docs/images/banner.zh.png)

foreman 是一個 Claude Code 外掛。規劃、決策和驗收仍由 Claude Code 負責；實際撰寫程式碼、提供第二意見、審查程式碼這些工作，依照你的設定交給 Codex、opencode、pi、agy、CodeBuddy，或任何相容 OpenAI 介面的模型。你照常和 Claude Code 對話，不必學新指令。

## 功能

- **Claude Code 把關**：協作方交回的每一處修改，它都逐一檢視 diff、執行測試，不對就退回重做。
- **一段對話用上多家模型**：不同廠商的模型一起討論方案、一起審查修改，各自從不同角度切入，每條意見要不要採納由 Claude Code 依論據決定。
- **用你自己的額度**：協作方使用的是你的 Codex 訂閱、opencode 訂閱或 API 餘額，不佔用 Claude Code 的額度。
- **依難度分級**：每一步依 0–3 級評定，小事 Claude Code 自己處理，較大的交給你為這一級選好的協作方。
- **由你掌控**：暫停確認節點決定 Claude Code 何時停下來詢問你，你寫下的各模型專長決定工作交給誰。
- **全程看得見**：每次指派都標明模型和推理強度，網頁看板即時顯示每個模型的進度、用量和費用。

![網頁看板的單一對話畫面：四個模型同時討論，下方是每一席的用量](docs/images/board-conversation.webp)

## 支援的協作方

| 協作方 | 討論和審查 | 實際執行 | 說明 |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ 唯讀 | ✅ | 推薦；產生圖片只能交給它 |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ 唯讀 | ✅ edit 或 shell | 可使用多家廠商的模型 |
| [pi](https://github.com/earendil-works/pi) | ✅ 唯讀 | ✅ edit 或 shell | 可使用多家廠商的模型 |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli)（Google Antigravity） | ✅ 唯讀 | ✅ edit 或 shell | 已在 Windows 11 上驗證 |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ 唯讀 | ✅ edit 或 shell | 已在 Windows 11 + Git for Windows 上驗證 |
| 相容 OpenAI 介面的 API | ✅ | — | DeepSeek、Kimi、MiMo 等 |

一個協作方都不設定也能使用，這時所有事情都由 Claude Code 自己完成。

## 快速開始

**需求**：[Claude Code](https://claude.com/claude-code)、Node.js 18 以上、Git 2.25 以上，再加上任意幾個上述協作方（安裝並登入）。

**1. 安裝**：只有一個外掛 `foreman`，英文和簡體中文都在裡面，語言在設定時選擇。以前裝的是 `foreman-en`？請見[升級到 2.0](docs/guide.zh-CN.md#升级到-20)。

- **Claude 桌面版（推薦）**：從[最新 release](https://github.com/DaydayupV/claude-foreman/releases/latest) 下載 `foreman.plugin`，以外掛形式上傳。
- **外掛市集**：

  ```
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

**2. 設定**：在 Claude Code 中執行 `/foreman:setup`。它會先問你使用哪種語言，再找出你電腦上安裝了哪些工具、提出建議的設定，並列出你可以自行修改的檔案。

**3. 照常工作**：直接告訴 Claude Code 你要做什麼，例如「幫訂單匯出加上日期篩選，並補上測試」。每一步要不要討論、交給誰、要不要審查，它都會自行判斷，最後告訴你每一步是誰完成的。

## 運作方式

每個請求都會經過三類步驟，每一類各自評定等級：

- **討論**：有幾種方案需要權衡時，幾個模型各自獨立提出方案，最後由 Claude Code 拍板。
- **執行**：實際動手，小修改由 Claude Code 自己處理，較大的交給協作方。
- **審查**：交付有風險的修改之前，請其他模型在新的工作階段審查一遍，Claude Code 對照程式碼逐條核實。

每一級交給誰、派幾家、誰必須參與，都寫在你的設定裡。詳見[使用指南](docs/guide.zh-CN.md#工作方式)（簡體中文）。

## 文件

- [使用指南](docs/guide.zh-CN.md)（簡體中文；[English](docs/guide.md)）：各協作方、設定、暫停確認、模型專長文件、網頁看板、安全與升級
- [版本說明](https://github.com/DaydayupV/claude-foreman/releases)
- [介紹影片](https://www.bilibili.com/video/BV13sxL6aE4Z/)（Bilibili）

## 參與貢獻

歡迎提交 issue 和 pull request。skill 說明有英文和簡體中文兩套，放在 `foreman/locales/` 下：修改時兩種語言請在同一個 pull request 裡一起改，送出前先跑一遍 `npm test` 和 `node tools/check-package.mjs`。詳見使用指南的[開發](docs/guide.zh-CN.md#开发)一節和 [tests/README.md](tests/README.md)。

## 授權

[MIT](LICENSE)
