<div align="center">

# claude-foreman

**让 Claude Code 当你手上所有 AI 编程工具的「工头」。**

由 Claude Code 统筹规划、验收把关，把写代码、多模型讨论与独立审查按需分派给 GPT、Gemini、DeepSeek 等模型。

[![Release](https://img.shields.io/github/v/release/DaydayupV/claude-foreman)](https://github.com/DaydayupV/claude-foreman/releases/latest)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/DaydayupV/claude-foreman?style=social)](https://github.com/DaydayupV/claude-foreman/stargazers)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/DaydayupV/claude-foreman/pulls)

[English](README.md) · **简体中文** · [繁體中文](README.zh-Hant.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

</div>

![用 CC 实现全模型协作：Claude Code 指挥 GPT、Claude、DeepSeek、Gemini 等模型](docs/images/banner.zh.png)

**foreman** 是一个开源的 Claude Code 插件。它不是把提示词简单转发给其他模型的路由壳，而是让 **Claude Code 稳坐主驾驶**——规划、定级、验收与拍板始终由它负责；真正耗时的成块编码、多方案讨论、独立代码审查和图像生成，则按你的配置分派给 **Codex、opencode、pi、Agy、CodeBuddy**，或任何兼容 OpenAI 接口的模型。

你只需照常和 Claude Code 对话，无需学习新命令。

## 核心特性

- **Claude Code 严把质量关**：协作方交回的每一处改动，Claude Code 都会逐文件审阅 diff、亲自运行测试，不合格直接打回返工；所有讨论与审查意见均对照源码核实、剔除误报，按论据拍板而非简单投票。
- **单对话多模型协作**：在同一个 Claude Code 会话里，同时调度多家厂商的模型并行讨论设计方案或交叉审查代码——支持按议题动态派生角色、第二轮交叉挑刺，以及高风险审查补漏席。
- **花你已有的额度，省下 Claude 配额**：外派的编码、讨论与审查消耗的是你自己的 Codex 订阅、opencode / pi / Agy / CodeBuddy 账户或各家 API 余额，不占用 Claude Code 额度。
- **0–3 级精细分级与特长路由**：每一步按判断难度与风险单独定级——小改动 Claude Code 直接秒做，成块工作按配置、场景路由和你的「模型特长文档」派给最合适的模型与推理强度，大任务还可并行拆分。
- **控制权与安全边界都在你手里**：支持 7 个可配置的暂停确认节点，由你决定何时先停下来问你；讨论与审查强制只读；执行按沙箱或 `edit` / `shell` 分级授权，并通过独立 git 快照追踪全部改动。
- **全程透明 + 实时可视化看板**：每次派活均写明模型、推理强度与选择理由；自带终端分屏实时查看，并提供「星图 + 单对话」网页看板，实时展示各模型的进度、速度、token 用量与折算费用。

![网页看板的单对话视图：四个模型同时讨论，下方实时展示每一席的速度、token 用量与费用](docs/images/board-conversation.webp)

<details>
<summary>展开查看：网页看板的全局星图视图（多对话实时总览）</summary>

本机最近 24 小时的每个 Claude Code 对话都会化作一片星系，正在派活的协作方绕星系运转，一目了然掌握所有会话的状态与消耗。

![网页看板的星图视图：每个对话一个星系，下方是对话列表、用量与费用统计](docs/images/board-universe.webp)

</details>

## 工作方式

收到需求后，Claude Code 不会套用死板流水线，而是按步骤动态拆解，并在每个节点进入最合适的模块（**讨论**、**执行**、**审查**可按实际需要自由组合与循环，例如「讨论 → 执行 → 审查 → 针对审查发现的设计问题再讨论 → 修复」）：

> 图例：紫色 = Claude Code（规划 / 裁决 / 验收）｜ 绿色 = 外部协作方参与 ｜ 黄色 = 阶段流转与暂停确认

```mermaid
flowchart TD
    User(["你：照常提出需求<br/>不用记任何新命令"]) --> CC["Claude Code（工头 · 全程主控）<br/>拆解步骤，按难度与风险单独定级（0–3 级）"]

    CC -->|"0 级 · 自办"| Self["Claude Code 直接处理<br/>不调用外部模型"]
    CC -->|"1–3 级 · 定方案"| D1
    CC -->|"1–3 级 · 动手做"| R1
    CC -->|"1–3 级 · 控风险"| V1

    subgraph Discuss ["① 讨论 Discuss · 只读"]
        D1["多模型独立出方案<br/>2–3 级支持多角色 & 交叉挑刺"] --> D2["Claude Code 按论据裁决<br/>输出决策记录"]
    end

    subgraph Run ["② 执行 Run · 受控写入"]
        R1["按配置与特长外派协作方<br/>支持并行拆分与出图"] --> R2["Claude Code 看 diff 并实跑测试<br/>不合格则打回返工"]
        R2 -.->|"返工"| R1
    end

    subgraph Review ["③ 审查 Review · 只读新会话"]
        V1["外部模型开新会话独立审查<br/>高风险改动可加补漏席"] --> V2["Claude Code 对照源码核实<br/>剔除误报并修复"]
    end

    Self --> Gate
    D2 --> Gate
    R2 --> Gate
    V2 --> Gate

    Gate{"还有下一步？<br/>（关键节点按配置暂停确认）"}
    Gate -->|"进入下一阶段<br/>（顺序自由组合）"| CC
    Gate -->|"全部完成"| Done(["汇总汇报<br/>各步分工 · 验收结论 · Token 与费用"])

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

### 0–3 级定级速览

定级看的是**判断难度与出错风险**，而不是单纯看改动行数（例如照清单批量改名是 1 级，改跨模块接口或查根因不明的 bug 是 3 级）：

| 等级 | 讨论 Discuss（看方案不确定性） | 执行 Run（看判断与设计难度） | 审查 Review（看改动风险） |
|---|---|---|---|
| **0 级** | 方案明确或你已拍板 → 自办 | 单处小改，写说明比自己改还慢 → 自办 | 文档、样式、小改或低风险改动 → 仅验收 |
| **1 级** `simple` | 需第二意见的一次性问答 | 做法已定、几乎无需判断 | 改动量大但高度机械 |
| **2 级** `normal` | 多方案权衡，影响范围可控 | 有规格，局部细节需自行设计 | 较大的一般功能开发与修复 |
| **3 级** `complex` | 复杂、不确定且选错代价高 | 根因不明、跨模块或出错后果重 | 涉及金额、数据、并发、权限与安全 |

> 每一级派给谁、派几席、谁必须参加、哪些级别由 Claude Code 自己处理，全都在你的配置里自由掌控。

<details>
<summary>展开查看：三个模块的细化流程（含多角色讨论与图像流水线）</summary>

#### ① 讨论（Discuss）

```mermaid
flowchart TD
    D0{"按不确定性与选错代价定级"}
    D0 -->|"0 级"| DSelf["Claude Code 自己定夺"]
    D0 -->|"1 级 simple"| D1["请 1 个模型提供第二意见"]
    D0 -->|"2–3 级 normal / complex"| DMode{"选择讨论模式"}
    DMode -->|"普通模式"| DNorm["同议题并行<br/>各方独立出方案"]
    DMode -->|"多角色模式"| DRole["按议题派生角色<br/>按模型能力分配席位"] --> DCard["各方从角色视角<br/>并行出方案"]
    D1 --> DDecide
    DNorm --> DCross["存在实质分歧时<br/>第 2 轮交叉挑刺"]
    DCard --> DCross
    DCross --> DDecide["Claude Code 核实论据并拍板<br/>（多方讨论附决策记录）"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class D0,DSelf,DMode,DRole,DDecide claude
    class D1,DNorm,DCard,DCross agent
```

#### ② 执行（Run：代码执行与图像流水线）

```mermaid
flowchart TD
    R0{"判断工作类型"}
    R0 -->|"规划 / 验收 / 裁决"| RHost["Claude Code 自己负责"]
    R0 -->|"代码 / 脚本 / 界面 / 文字"| RLevel
    R0 -->|"插画 / 贴图 / 矢量等图形"| IRoute

    subgraph CodeFlow ["代码与常规执行"]
        RLevel{"按判断难度与<br/>出错代价定级"}
        RLevel -->|"0 级"| RZero["Claude Code 直接改"]
        RLevel -->|"1–3 级"| RPick{"按配置与特长文档选人"}
        RPick -->|"选定 Claude Code"| RZero
        RPick -->|"外派协作方"| RRun["派给外部模型执行<br/>大任务可并行拆分"]
        RRun --> RCheck["Claude Code 看 diff<br/>并亲自运行验证"]
        RCheck -.->|"不合格：返工 1 次<br/>再不行由 Claude 接手"| RRun
    end

    subgraph ImgFlow ["图像流水线（不分级）"]
        IRoute["弹窗由你选择路线<br/>位图 / 混合 / 纯矢量 / 代码"] --> IGen["按路线由图像模块生成 / 绘制<br/>（定稿图经你认可后再拆件）"]
        IGen --> IAsset["assets 去背景、切部件<br/>生成清单与对照拼图"]
        IAsset --> ICheck["Claude Code 看拼图并截图<br/>动画完整回放验收"]
        ICheck -.->|"不合格：改后重出<br/>同问题 3 次未改善交你决定"| IGen
    end

    style CodeFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    style ImgFlow fill:transparent,stroke:#94A3B8,stroke-dasharray: 4 3
    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class R0,RHost,RLevel,RZero,RPick,RCheck,IRoute,IAsset,ICheck claude
    class RRun,IGen agent
```

#### ③ 审查（Review）

```mermaid
flowchart LR
    V0{"按改动风险定级"}
    V0 -->|"0 级（低风险）"| VSelf["Claude Code 验收即够<br/>不请外部审查"]
    V0 -->|"1–3 级"| VNew["其他模型开新会话独立审查<br/>复杂改动可加补漏席"]
    VNew --> VFix["Claude Code 对照源码核实<br/>剔除误报 · 修复并重新验证"]

    classDef claude fill:#EDE9FE,stroke:#6D28D9,color:#2E1065,stroke-width:1.5px
    classDef agent fill:#D1FAE5,stroke:#059669,color:#064E3B,stroke-width:1.5px
    class V0,VSelf,VFix claude
    class VNew agent
```

</details>

完整调度机制、角色模式与场景路由，详见[使用指南 · 工作方式](docs/guide.zh-Hans.md#工作方式)。

## 支持的协作方

| 协作方 | 讨论与审查 | 动手执行 | 说明 |
|---|---|---|---|
| [Codex CLI](https://github.com/openai/codex) | ✅ 只读 | ✅ 自带沙箱 | **推荐**；各类任务全能，唯一支持图像生成 |
| [opencode](https://github.com/anomalyco/opencode) 2.x | ✅ 只读 | ✅ `edit` / `shell` | 可接入多家厂商的模型（支持 OpenCode Go 等） |
| [pi](https://github.com/earendil-works/pi) | ✅ 只读 | ✅ `edit` / `shell` | 可接入多家厂商的模型，带项目目录写入守卫 |
| [Agy CLI](https://github.com/google-antigravity/antigravity-cli)（Google Antigravity） | ✅ 只读 | ✅ `edit` / `shell` | 由只在 foreman 运行里加载的守卫钩子控权；需要 agy 1.5.30 以上；已在 Windows 11 上验证 |
| [CodeBuddy CLI](https://cnb.cool/codebuddy/codebuddy-code) | ✅ 只读 | ✅ `edit` / `shell` | 带注入式守卫钩子；已在 Windows 11 + Git for Windows 上验证 |
| 兼容 OpenAI 接口的 API | ✅ | — | 支持 DeepSeek、Kimi、GLM、Qwen、MiMo 等（由 Claude Code 附带相关源码） |

> 同一类协作方可以配置多个不同模型；即使暂未配置任何协作方，插件也能正常工作，此时所有任务由 Claude Code 独立完成。

## 快速开始

**环境要求**：[Claude Code](https://claude.com/claude-code)、Node.js 18+、Git 2.25+，以及上表任意一个或多个已安装并登录的协作方。

### 1. 安装插件

从 1.4 起仅有一个插件 `foreman`，内置简体中文与英文，在设置时选择即可。以前装的是 `foreman-en`？参见[升级到 1.4](docs/guide.zh-Hans.md#升级到-14)。

- **Claude 桌面版（推荐）**：从 [最新 Release](https://github.com/DaydayupV/claude-foreman/releases/latest) 下载 `foreman.plugin`，直接作为插件上传（每次派活后可自动在终端面板打开实时画面）。
- **插件市场 / Claude Code CLI**：

  ```text
  /plugin marketplace add DaydayupV/claude-foreman
  /plugin install foreman@claude-foreman
  ```

### 2. 运行设置向导

在 Claude Code 中运行：

```text
/foreman:setup
```

向导会先请你选择语言，随后自动扫描本机已安装的协作工具、可用模型与推理强度，给出推荐配置与模型特长文档，并列出所有可手动微调的文件路径。

### 3. 照常对话即可

直接像平时一样告诉 Claude Code 你的需求，例如：

> 「给订单导出加一个日期筛选，并补上测试。」

每一步要不要多模型讨论、交给谁执行、要不要独立审查，Claude Code 都会按配置自动判断，并在收尾时完整汇报各步分工、验收结果与费用。

需要手动点名调度时，也随时可以使用 `/foreman:discuss`、`/foreman:run`、`/foreman:review`、`/foreman:watch`、`/foreman:status`、`/foreman:config`。

## 文档与资源

- [完整使用指南](docs/guide.zh-Hans.md)（[English](docs/guide.md)）：各协作方配置细节、暂停确认节点、多角色讨论、按场景路由、模型特长文档、图像流水线、网页看板、安全与升级
- [发布说明（Releases）](https://github.com/DaydayupV/claude-foreman/releases)
- [介绍视频](https://www.bilibili.com/video/BV13sxL6aE4Z/)（B 站）

## 参与贡献

欢迎提交 Issue 和 Pull Request。

Skill 说明文档同时维护英文与简体中文两套，位于 `foreman/locales/` 下：修改时请在同一个 PR 中同步更新两种语言，提交前请运行校验与测试：

```bash
npm test
node tools/check-package.mjs
```

开发细节请查阅使用指南的[开发](docs/guide.zh-Hans.md#开发)一节与 [tests/README.md](tests/README.md)。

## 许可证

[MIT](LICENSE)
