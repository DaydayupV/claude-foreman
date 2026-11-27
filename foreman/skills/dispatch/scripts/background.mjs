// Claude Code 能不能把命令放到后台。关掉后台任务（CLAUDE_CODE_DISABLE_BACKGROUND_TASKS）或在精简模式（CLAUDE_CODE_SIMPLE）下，
// Bash 和 PowerShell 工具都没有 run_in_background，派发命令只能前台运行：钩子放行，开工后也不提醒"别在前台等"。
// 取值和 Claude Code 一样，1、true、yes、on 算开（不分大小写）。Claude Code 内部别的关法（比如 --bare）钩子看不到
const truthy = (value) => ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());

export function backgroundTasksOff(env = process.env) {
  return truthy(env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS) || truthy(env.CLAUDE_CODE_SIMPLE);
}
