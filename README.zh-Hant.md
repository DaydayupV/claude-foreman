<div align="center">

# claude-foreman

**讓 Claude Code 成為你手邊所有 AI 程式開發工具的「工頭」。**

由 Claude Code 統籌規劃、驗收把關，把寫程式、多模型討論與獨立審查依需求分派給 GPT、Gemini、DeepSeek 等模型。

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · [简体中文](README.zh-Hans.md) · **繁體中文** · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

</div>

![用 CC 實現全模型協作：Claude Code 指揮 GPT、Claude、DeepSeek、Gemini 等模型](docs/images/banner.zh.png)

**foreman** 是一個開源的 Claude Code 外掛。它不是把提示詞簡單轉發給其他模型的路由殼，而是讓 **Claude Code 穩坐主駕駛**——規劃、分級、驗收與拍板始終由它負責；真正耗時的成塊編碼、多方案討論、獨立程式碼審查與圖像生成，則依你的設定分派給 **Codex、opencode、pi、Agy、CodeBuddy**，或任何相容 OpenAI 介面的模型。

你只需照常和 Claude Code 對話，不必學習新指令。

## 核心特色

- **Claude Code 嚴把品質關**：協作方交回的每一處修改，Claude Code 都會逐檔檢視 diff、親自執行測試，不合格直接退回重做；所有討論與審查意見皆對照原始碼核實、剔除誤報，依論據拍板而非單純投票。
- **單一對話多模型協作**：在同一個 Claude Code 工作階段裡，同時調度多家廠商的模型平行討論設計方案或交叉審查程式碼——支援依議題動態派生角色、第二輪交叉挑錯，以及高風險審查補漏席。
- **用你已有的額度，省下 Claude 配額**：外派的編碼、討論與審查消耗的是你自己的 Codex 訂閱、opencode / pi / Agy / CodeBuddy 帳號或各家 API 餘額，不佔用 Claude Code 額度。
- **0–3 級精細分級與專長路由**：每一步依判斷難度與風險單獨評級——小修改由 Claude Code 直接秒改，成塊工作依設定、場景路由與你的「模型專長文件」派給最合適的模型與推理強度，大任務還可平行拆分。
- **掌控權與安全邊界都在你手裡**：支援 7 個可設定的暫停確認節點，由你決定何時先停下來詢問你；討論與審查強制唯讀；執行依沙盒或 `edit` / `shell` 分級授權，並透過獨立 git 快照追蹤全部修改。
- **全程透明 + 即時視覺化看板**：每次指派皆寫明模型、推理強度與選擇理由；內建終端機分割畫面即時追蹤，並提供「星圖 + 單一對話」網頁看板，即時呈現各模型的進度、速度、token 用量與折算費用。

![網頁看板的單一對話畫面：四個模型同時討論，下方即時顯示每一席的速度、token 用量與費用](docs/images/board-conversation.webp)

<details>
<summary>展開檢視：網頁看板的全域星圖畫面（多對話即時總覽）</summary>

本機最近 24 小時的每個 Claude Code 對話都會化作一片星系，正在執行任務的協作方繞著星系運轉，一眼掌握所有工作階段的狀態與消耗。

![網頁看板的星圖畫面：每個對話一個星系，下方是對話列表、用量與費用統計](docs/images/board-universe.webp)

</details>

## 運作方式

收到需求後，Claude Code 不會套用僵化流程，而是依步驟動態拆解，並在每個節點進入最合適的模組（**討論**、**執行**、**審查**可依實際需要自由組合與循環，例如「討論 → 執行 → 審查 → 針對審查發現的設計問題再討論 → 修正」）：

> 圖例：紫色 = Claude Code（規劃 / 裁決 / 驗收）｜ 綠色 = 外部協作方參與 ｜ 黃色 = 階段流轉與暫停確認

```mermaid
flowchart TD
    User(["你：照常提出需求<br/>不必記任何新指令"]) --> CC["Claude Code（工頭 · 全程主控）<br/>拆解步驟，依難度與風險單獨評級（0–3 級）"]

    CC -->|"0 級 · 自辦"| Self["Claude Code 直接處理<br/>不呼叫外部模型"]
    CC -->|"1–3 級 · 定方案"| D1
    CC -->|"1–3 級 · 動手做"| R1
    CC -->|"1–3 級 · 控風險"| V1

    subgraph Discuss ["① 討論 Discuss · 唯讀"]
        D1["多模型獨立提方案<br/>2–3 級支援多角色 & 交叉挑錯"] --> D2["Claude Code 依論據裁決<br/>輸出決策紀錄"]
    end

    subgraph Run ["② 執行 Run · 受控寫入"]
        R1["依設定與專長外派協作方<br/>支援平行拆分與出圖"] --> R2["Claude Code 看 diff 並實跑測試<br/>不合格則退回重做"]
        R2 -.->|"重做"| R1
    end

    subgraph Review ["③ 審查 Review · 唯讀新工作階段"]
        V1["外部模型開新工作階段獨立審查<br/>高風險修改可加補漏席"] --> V2["Claude Code 對照原始碼核實<br/>剔除誤報並修正"]
    end

    Self --> Gate
    D2 --> Gate
    R2 --> Gate
    V2 --> Gate

    Gate{"還有下一步？<br/>（關鍵節點依設定暫停確認）"}
    Gate -->|"進入下一階段<br/>（順序自由組合）"| CC
    Gate -->|"全部完成"| Done(["彙整回報<br/>各步分工 · 驗收結論 · Token 與費用"])

    style Discuss fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    style Run fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    style Review fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3

    classDef io fill:#E0F2FE,stroke:#0284C7,color:#0C4A6E,stroke-width:1.5px
    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F,stroke-width:1.5px

    class User,Done io
    class CC,Self,D2,R2,V2 claude
    class D1,R1,V1 agent
    class Gate gate
```

### 0–3 級評級速覽

評級看的是**判斷難度與出錯風險**，而不是單純看修改行數（例如照清單批次改名是 1 級，修改跨模組介面或排查根因不明的 bug 是 3 級）：

| 等級 | 討論 Discuss（看方案不確定性） | 執行 Run（看判斷與設計難度） | 審查 Review（看修改風險） |
|---|---|---|---|
| **0 級** | 方案明確或你已拍板 → 自辦 | 單處小改，寫說明比自己改還慢 → 自辦 | 文件、樣式、小改或低風險修改 → 僅驗收 |
| **1 級** `simple` | 需要第二意見的一次性問答 | 做法已定、幾乎無須判斷 | 修改量大但高度機械化 |
| **2 級** `normal` | 多方案權衡，影響範圍可控 | 有規格，局部細節需自行設計 | 較大的一般功能開發與修正 |
| **3 級** `complex` | 複雜、不確定且選錯代價高 | 根因不明、跨模組或出錯後果重 | 涉及金額、資料、並發、權限與安全 |

> 每一級交給誰、派幾席、誰必須參與、哪些等級由 Claude Code 自己處理，全都在你的設定裡自由掌控。

<details>
<summary>展開檢視：三個模組的細化流程（含多角色討論與圖像流程）</summary>

#### ① 討論（Discuss）

```mermaid
flowchart TD
    D0{"依不確定性與選錯代價評級"}
    D0 -->|"0 級"| DSelf["Claude Code 自己決定"]
    D0 -->|"1 級 simple"| D1["請 1 個模型提供第二意見"]
    D0 -->|"2–3 級 normal / complex"| DMode{"選擇討論模式"}
    DMode -->|"一般模式"| DNorm["同議題平行<br/>各方獨立提方案"]
    DMode -->|"多角色模式"| DRole["依議題派生角色<br/>依模型能力分配席位"] --> DCard["各方從角色視角<br/>平行提方案"]
    D1 --> DDecide
    DNorm --> DCross["存在實質分歧時<br/>第 2 輪交叉挑錯"]
    DCard --> DCross
    DCross --> DDecide["Claude Code 核實論據並拍板<br/>（多方討論附決策紀錄）"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class D0,DSelf,DMode,DRole,DDecide claude
    class D1,DNorm,DCard,DCross agent
```

#### ② 執行（Run：程式碼執行與圖像流程）

```mermaid
flowchart TD
    R0{"判斷工作類型"}
    R0 -->|"規劃 / 驗收 / 裁決"| RHost["Claude Code 自己負責"]
    R0 -->|"程式碼 / 指令碼 / 介面 / 文字"| RLevel
    R0 -->|"插畫 / 貼圖 / 向量等圖形"| IRoute

    subgraph CodeFlow ["程式碼與一般執行"]
        RLevel{"依判斷難度與<br/>出錯代價評級"}
        RLevel -->|"0 級"| RZero["Claude Code 直接改"]
        RLevel -->|"1–3 級"| RPick{"依設定與專長文件選人"}
        RPick -->|"選定 Claude Code"| RZero
        RPick -->|"外派協作方"| RRun["派給外部模型執行<br/>大任務可平行拆分"]
        RRun --> RCheck["Claude Code 看 diff<br/>並親自執行驗證"]
        RCheck -.->|"不合格：重做 1 次<br/>再不行由 Claude 接手"| RRun
    end

    subgraph ImgFlow ["圖像流程（不分級）"]
        IRoute["彈窗由你選擇路線<br/>點陣 / 混合 / 純向量 / 程式碼"] --> IGen["依路線由圖像模組生成 / 繪製<br/>（定稿圖經你認可後再拆件）"]
        IGen --> IAsset["assets 去背、切部件<br/>產生清單與對照拼圖"]
        IAsset --> ICheck["Claude Code 看拼圖並截圖<br/>動畫完整重播驗收"]
        ICheck -.->|"不合格：改後重出<br/>同問題 3 次未改善交你決定"| IGen
    end

    style CodeFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    style ImgFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class R0,RHost,RLevel,RZero,RPick,RCheck,IRoute,IAsset,ICheck claude
    class RRun,IGen agent
```

#### ③ 審查（Review）

```mermaid
flowchart LR
    V0{"依修改風險評級"}
    V0 -->|"0 級（低風險）"| VSelf["Claude Code 驗收即夠<br/>不請外部審查"]
    V0 -->|"1–3 級"| VNew["其他模型開新工作階段獨立審查<br/>複雜修改可加補漏席"]
    VNew --> VFix["Claude Code 對照原始碼核實<br/>剔除誤報 · 修正並重新驗證"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class V0,VSelf,VFix claude
    class VNew agent
```

</details>

完整調度機制、角色模式與場景路由，詳見[使用指南 · 工作方式](docs/guide.zh-Hans.md#工作方式)（簡體中文；[English](docs/guide.md#how-it-works)）。

## 支援的協作方

| 協作方 | 討論與審查 | 實際執行 | 說明 |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ 唯讀 | ✅ 自帶沙盒 | **推薦**；各類任務全能，唯一支援圖像生成 |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ 唯讀 | ✅ `edit` / `shell` | 可接入多家廠商的模型（支援 OpenCode Go 等） |
| [pi](https://github.com/earendil-works/pi) | ✅ 唯讀 | ✅ `edit` / `shell` | 可接入多家廠商的模型，附帶專案目錄寫入守衛 |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli)（Google Antigravity） | ✅ 唯讀 | ✅ `edit` / `shell` | 由只在 foreman 執行中載入的守衛勾點控權；需要 agy 1.5.30 以上；已在 Windows 11 上驗證 |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ 唯讀 | ✅ `edit` / `shell` | 附帶注入式守衛勾點；已在 Windows 11 + Git for Windows 上驗證 |
| 相容 OpenAI 介面的 API | ✅ | — | 支援 DeepSeek、Kimi、GLM、Qwen、MiMo 等（由 Claude Code 附帶相關原始碼） |

> 同一類協作方可設定多個不同模型；即使暫未設定任何協作方，外掛也能正常運作，此時所有工作皆由 Claude Code 獨立完成。

## 快速開始

**環境需求**：[Claude Code](https://claude.com/claude-code)、Node.js 18+、Git 2.25+，以及上表任意一個或多個已安裝並登入的協作方。

### 1. 安裝外掛

從 1.4 起只有一個外掛 `foreman`，內建英文與簡體中文，在設定時選擇即可。以前裝的是 `foreman-en`？請見[升級到 1.4](docs/guide.zh-Hans.md#升级到-14)（簡體中文；[English](docs/guide.md#upgrading-to-14)）。

- **Claude 桌面版（推薦）**：從 [最新 Release](https://github.com/DaydayupV/claude-foreman/releases/latest) 下載 `foreman.plugin`，直接以外掛形式上傳（每次指派後可自動在終端機面板開啟即時畫面）。
- **外掛市集 / Claude Code CLI**：

  ```text
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

### 2. 執行設定精靈

在 Claude Code 中執行：

```text
/foreman:setup
```

精靈會先請你選擇語言，接著自動掃描本機已安裝的協作工具、可用模型與推理強度，產生建議設定與模型專長文件，並列出所有可手動微調的檔案路徑。

### 3. 照常對話即可

直接像平常一樣告訴 Claude Code 你的需求，例如：

> 「幫訂單匯出加上日期篩選，並補上測試。」

每一步要不要多模型討論、交給誰執行、要不要獨立審查，Claude Code 都會依設定自動判斷，並在收尾時完整回報各步分工、驗收結果與費用。

需要手動點名調度時，也隨時可以使用 `/foreman:discuss`、`/foreman:run`、`/foreman:review`、`/foreman:watch`、`/foreman:status`、`/foreman:config`。

## 文件與資源

- [完整使用指南](docs/guide.zh-Hans.md)（簡體中文；[English](docs/guide.md)）：各協作方設定細節、暫停確認節點、多角色討論、依場景路由、模型專長文件、圖像流程、網頁看板、安全與升級
- [版本說明（Releases）](https://github.com/DaydayupV/claude-foreman/releases)
- [介紹影片](https://www.bilibili.com/video/BV13sxL6aE4Z/)（Bilibili）

## 參與貢獻

歡迎提交 Issue 和 Pull Request。

Skill 說明文件同時維護英文與簡體中文兩套，位於 `foreman/locales/` 下：修改時請在同一個 PR 中同步更新兩種語言，送出前請先執行驗證與測試：

```bash
npm test
node tools/check-package.mjs
```

開發細節請參閱使用指南的[開發](docs/guide.zh-Hans.md#开发)一節（[English](docs/guide.md#development)）與 [tests/README.md](tests/README.md)。

## 授權

[MIT](LICENSE)
