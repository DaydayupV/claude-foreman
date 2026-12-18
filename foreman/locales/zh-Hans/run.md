用户要求把下面的任务派给协作方：

$ARGUMENTS

按 `foreman:dispatch` skill 和它的 `${CLAUDE_PLUGIN_ROOT}/locales/zh-Hans/references/run.md` 执行（如果尚未加载，先加载 skill）。用户是明确点名要派出去的，所以不再判断这项工作该由谁做，也不做 0 级判断：

1. 弄清目标、范围和完成标准。缺少关键信息且无法从代码推断时，先问用户。
2. 按 run.md 里的结构写任务说明文件，确定工作目录和任务等级：用户写了 `--level` 就照用，否则按 skill 的"定级"里执行的标准从 1–3 级里判断 `--level`（`--level` 总要写）；用户写的 `--effort`（只换推理强度）和 `--model`（只能换同一个提供方的模型）一起加上。这一级有几个候选时，按 `${CLAUDE_PLUGIN_ROOT}/locales/zh-Hans/references/seats.md` 挑一个；用户点了某个协作方就用它，但只能是这一格的候选。这一级在配置里是 `"claude code"` 时，因为用户点名要派出去，照样派出：加 `--agent <协作方代号>`，选能做执行的（`capabilities.modes` 里有 `run`，见 run.md 的"交给谁"）。涉及命名、注释或提示文字的，在任务说明里提前写好。
3. 用 `cli.mjs run` 在后台运行，并在对话里告诉用户这次用的模型和推理强度（以脚本启动时输出的第一行为准），附上看板链接（见 skill 的"派出时"）；网页看板关着时按 `${CLAUDE_PLUGIN_ROOT}/locales/zh-Hans/references/watch.md` 打开终端实时查看。之后不在前台等结果：没有别的事就结束这一轮，完成通知会叫醒你（见 skill 的"派出时"）。
4. 完成后按 `${CLAUDE_PLUGIN_ROOT}/locales/zh-Hans/references/acceptance.md` 审查 diff、实际运行验证，必要时返工；再按审查的定级判断要不要请人审查，最后向用户汇报。
