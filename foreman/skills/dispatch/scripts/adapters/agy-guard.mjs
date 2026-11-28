// foreman 1.2.0 的 agy 守卫；正文 sha256: a6c23a28c8ca19e193aed8b8a0b97f16ceb73ce4d621d99766cae23e3acd8b47
// 只依赖 Node 内置模块，复制到用户目录后仍可独立运行。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// read_file 实测会带 StartLine / EndLine 只读一段；agy 1.4.9 起有时还带 ByteOffset（从第几个字节读起）。
const READ_KEYS = ['Path', 'StartLine', 'EndLine', 'ByteOffset'];
const KEYS = { read_file: READ_KEYS, view_file: READ_KEYS, edit_file: ['Path', 'Target', 'Replacement'],
  write_file: ['Path', 'Content', 'Overwrite'], run_command: ['CommandLine', 'WaitMsBeforeAsync', 'toolSummary'],
  search_web: ['query', 'domain', 'toolSummary'], read_url_content: ['Url', 'toolSummary'],
  invoke_subagent: ['Prompt', 'Role', 'TypeName', 'toolSummary'] };
// 保护 git、Claude Code 和 agy 的配置及钩子；agent 目录里只有 skills 下的内容可以写。
const AGENT_DIRS = ['.agents', '.agent', '_agents', '_agent'];
const PROTECTED_DIRS = new Set(['.git', '.claude', '.gemini']);

// 安装后的守卫独立运行，此处与 protected-paths.mjs 保持同样的判断。
function protectedSegment(parts, protectedDirs) {
  const names = Array.isArray(protectedDirs) ? new Set(protectedDirs) : protectedDirs;
  let inAgentSkills = false;
  for (const [index, part] of parts.entries()) {
    const name = part.toLowerCase();
    if (names.has(name)) return part;
    if (!AGENT_DIRS.includes(name)) continue;
    if (inAgentSkills || parts[index + 1]?.toLowerCase() !== 'skills' || index + 2 >= parts.length) return part;
    inAgentSkills = true;
  }
  return null;
}

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const deny = (reason) => ({ decision: 'deny', reason: `foreman guard: ${reason}` });
// 网络共享的根（\\服务器\共享），用来在碰文件系统之前判断：访问共享会让 Windows 先连上对方、送出登录凭据。
const share = (p) => process.platform === 'win32' && /^(?:\\\\|\/\/)([^\\/]+)[\\/]+([^\\/]+)/.exec(p)?.slice(1, 3).join('\\').toLowerCase();
let matchedMarkers = [];

// 和 pi 一样展开符号链接、junction，以及尚不存在的最后几层路径。
function realPath(p, writing = false) {
  const rest = [];
  let current = p, links = 0;
  for (;;) {
    try { return path.join(fs.realpathSync.native(current), ...rest.reverse()); } catch (err) {
      if (writing && err.code !== 'ENOENT') throw err;
      // 写入可能创建悬空链接的目标，沿链接继续查，不能把链接本身当成新文件。
      if (writing && fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
        if (++links > 40) throw err;
        const link = fs.readlinkSync(current);
        if (share(link)) throw new Error('Path links to a network share');
        current = path.isAbsolute(link) ? link : `${path.dirname(current)}${path.sep}${link}`;
        continue;
      }
      const parent = path.dirname(current);
      if (parent === current) { if (writing) throw err; return p; }
      rest.push(path.basename(current));
      current = parent;
    }
  }
}
const inside = (root, target) => {
  const rel = path.relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};
// 策略范围按系统给出的真实路径逐字比较：Windows 上同一个父目录里可以有只差大小写的两个目录（目录级区分大小写）。
const within = (root, target) => target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
// 写入路径里有 . 或 ..，或者 Windows 上有段名以点、空格结尾时，agy 和系统可能按不同的规则解析，拿不准写到哪里，一律拒绝。
function ambiguousWrite(value) {
  let raw = value;
  if (/^file:\/\//i.test(raw)) {
    // 查询参数和片段在转成路径时会被丢掉，带了就说不清写的是哪个文件。
    if (/[?#]/.test(raw)) return true;
    try { raw = decodeURIComponent(raw.slice('file://'.length)); } catch { return true; }
  }
  return raw.split(/[\\/]+/).some((part) => part === '.' || part === '..' || process.platform === 'win32' && /[. ]$/.test(part));
}
// git 读 .git 文件时只认开头的 "gitdir: "，只去掉末尾的换行，目录名里的其他空白照原样（git 的 read_gitfile）。
function gitdirOf(file) {
  const text = fs.readFileSync(file, 'utf8');
  return text.startsWith('gitdir: ') ? text.slice('gitdir: '.length).replace(/[\r\n]+$/, '') : null;
}

// 只扫根上的普通 agent 目录，跳过直接的 skills 子树。受保护的链接落点整个不许写。
function collectAgentLinkTargets(root, folder, targets) {
  const name = path.basename(folder), pending = [folder];
  let scanned = 0;
  while (pending.length) {
    const dir = pending.pop(), entries = fs.opendirSync(dir);
    try {
      for (let entry; (entry = entries.readSync());) {
        if (++scanned > 5000) {
          targets.push({ name, dir: folder, whole: true, capped: true });
          return;
        }
        const file = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) {
          // 项目在网络共享上时，同一共享里的链接照样要查落点；别的共享不在项目里，不用管。
          const link = fs.readlinkSync(file), linkShare = share(link);
          if (linkShare && linkShare !== share(root)) continue;
          const target = linkShare ? realPath(path.resolve(link)) : realPath(file, true);
          if (within(root, target)) targets.push({ name, dir: target, whole: true });
        } else if (entry.isDirectory() && !(dir === folder && entry.name.toLowerCase() === 'skills')) pending.push(file);
      }
    } finally { entries.closeSync(); }
  }
}

// 项目根上的受保护目录如果是链接，或者 .git 是写着 gitdir: 的文件（工作树、--separate-git-dir），真正被 git、Claude Code、agy
// 读取的目录在别处，按名字查不到，也要拦。只认项目里的目标：项目外的本来就写不进去。
function protectedTargets(root) {
  const targets = [];
  const agentDirs = fs.readdirSync(root).filter((name) => AGENT_DIRS.includes(name.toLowerCase()));
  for (const name of [...PROTECTED_DIRS, ...agentDirs]) {
    const entry = path.join(root, name), stat = fs.lstatSync(entry, { throwIfNoEntry: false });
    if (!stat) continue;
    let target = null;
    if (stat.isSymbolicLink()) {
      target = fs.readlinkSync(entry);
      if (share(target)) continue;
      const linked = path.resolve(root, target);
      // 相对 gitdir 以项目根的 .git 为准，链接目标文件本身也可能经普通名字被改写。
      if (name === '.git' && fs.statSync(linked, { throwIfNoEntry: false })?.isFile()) {
        const file = realPath(linked);
        if (within(root, file)) targets.push({ name, dir: file });
        target = gitdirOf(file);
      }
    } else if (name === '.git' && stat.isFile()) target = gitdirOf(entry);
    else if (stat.isDirectory() && AGENT_DIRS.includes(name.toLowerCase())) collectAgentLinkTargets(root, entry, targets);
    if (!target || share(target)) continue;
    // 按真实落点判断在不在项目里：经项目外的别名绕回项目的也算。
    const dir = realPath(path.resolve(root, target));
    if (within(root, dir)) targets.push({ name, dir });
  }
  // 有 agent 目录没扫完时，没扫到的链接可能指向任何一个 agent 目录的 skills：退回旧做法，根上的 agent 目录整个不许写。
  if (targets.some((t) => t.capped)) {
    for (const name of agentDirs) {
      const entry = path.join(root, name);
      for (const dir of new Set([entry, realPath(entry)])) if (within(root, dir)) targets.push({ name, dir, whole: true, capped: true });
    }
  }
  return targets;
}
// agy 的设置、foreman 的状态目录和运行记录不论在不在项目里都不许写：改了它们等于改守卫、配置或验收要用的改动快照和决定记录。
const foremanOwned = (policy) => [path.join(os.homedir(), '.gemini'), path.join(os.homedir(), '.claude', 'foreman'),
  ...(typeof policy.runs_root === 'string' && path.isAbsolute(policy.runs_root) ? [policy.runs_root] : [])].map((dir) => realPath(dir));
function agyPath(value) {
  if (typeof value !== 'string' || !value) throw new Error('Path must be an absolute path');
  let p = value;
  // 第 4 节 / 0b-12：不接受 @、~、相对路径和 /c/ 等 shell 写法。
  if (/^file:\/\//i.test(p)) {
    if (!/^file:\/\/\//i.test(p)) throw new Error('Path must use file:///');
    p = fileURLToPath(p);
    if (!path.isAbsolute(p)) throw new Error('Path must be an absolute path');
  } else if (process.platform === 'win32' ? !/^[a-z]:[\\/]/i.test(p) && !/^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/.test(p) : !p.startsWith('/')) {
    throw new Error('Path must be an absolute path');
  }
  // 第 4 节：设备路径、NT 命名空间和备用数据流不是文件路径白名单的一部分。
  if (p.includes('\0') || process.platform === 'win32' && (/^(?:\\\\|\/\/)[?.][\\/]/.test(p) || p.slice(2).includes(':'))) throw new Error('unsupported Path');
  return p;
}
function activeMarkers() {
  const dir = path.join(os.homedir(), '.claude', 'foreman', 'agy-markers');
  if (!fs.existsSync(dir)) return [];
  const active = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const full = path.join(dir, file);
    const marker = JSON.parse(fs.readFileSync(full, 'utf8'));
    // 第 3.2 节：强制结束后不必等最长时限；EPERM 仍按进程活着处理。
    if (marker.pid) try { process.kill(marker.pid, 0); } catch (e) {
      if (e.code === 'ESRCH') { try { fs.rmSync(full, { force: true }); } catch { /* 清理不影响判断 */ } continue; }
    }
    if (Date.parse(marker.expires_at) > Date.now()) active.push({ ...marker, file: full });
  }
  return active;
}
function processStartTimes(pids) {
  const times = new Map(pids.filter((pid) => Number.isInteger(pid) && pid > 0).map((pid) => [pid, null]));
  if (!times.size) return times;
  const ids = [...times.keys()].join(',');
  const powershell = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    const r = process.platform === 'win32'
      ? spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', `Get-Process -Id ${ids} -ErrorAction SilentlyContinue | ForEach-Object { try { [Console]::WriteLine(('{0} {1}' -f $_.Id, $_.StartTime.ToUniversalTime().ToString('o'))) } catch {} }; exit 0`], { encoding: 'utf8', windowsHide: true, timeout: 5000 })
      : spawnSync('ps', ['-o', 'pid=,lstart=', '-p', ids], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, timeout: 5000 });
    if (r.error || r.signal) return times;
    for (const line of (r.stdout || '').trim().split(/\r?\n/)) {
      const match = /^\s*(\d+)\s+(.+)$/.exec(line);
      if (!match) continue;
      const pid = Number(match[1]), started = Date.parse(match[2]);
      if (times.has(pid) && Number.isFinite(started)) times.set(pid, started);
    }
  } catch { /* 查询失败时保留 null */ }
  return times;
}
// 只有即将拒绝时才核对身份；睡眠或挂起不影响标记，查询失败仍继续拦截。
function currentMarkers(markers) {
  const starts = processStartTimes(markers.filter((m) => m.started_at != null).map((m) => m.pid));
  return markers.filter((m) => {
    const started = starts.get(m.pid);
    // 只有查到的启动时间明显晚于记录值才算 pid 被复用；字段不是数字、查不到或时间更早都继续拦截。
    if (!Number.isFinite(m.started_at) || started == null || started - m.started_at <= 2000) return true;
    try { fs.rmSync(m.file, { force: true }); } catch { /* 清理不影响判断 */ }
    return false;
  });
}
const mcpName = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '_');
// 用户服务器规整后的名称可能与内置服务撞名，预载工具的前缀也可能来自较短的服务器名。
function mcpConfigError(tool, serverName) {
  const unreadable = `${tool} is not allowed because agy's mcp_config.json can't be read`;
  let config;
  try {
    const file = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
    if (!fs.lstatSync(file, { throwIfNoEntry: false })) return;
    // agy 自己会留一个空文件；空文件和不写 mcpServers 都等于没有用户服务器。
    const text = fs.readFileSync(file, 'utf8');
    if (!text.trim()) return;
    config = JSON.parse(text);
  } catch {
    return unreadable;
  }
  const servers = !object(config) ? null : Object.hasOwn(config, 'mcpServers') ? config.mcpServers : {};
  if (!object(servers)) return unreadable;
  const preloaded = tool.startsWith('mcp_') ? mcpName(tool) : '';
  const server = typeof serverName === 'string' ? mcpName(serverName) : undefined;
  const name = Object.keys(servers).find((candidate) => {
    const normalized = mcpName(candidate);
    return preloaded ? preloaded.startsWith(`mcp_${normalized}_`) : normalized === server;
  });
  if (name !== undefined) return `${tool} may belong to the MCP server ${name} configured in agy's mcp_config.json, which agy tasks may not use`;
}
// 网址要能解析出 http 或 https 协议和主机名，光有前缀（比如 "https://"）不算。
const httpUrl = (value) => {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false;
  try { const url = new URL(value); return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== ''; } catch { return false; }
};
// 逐层检查参数，防止网页和浏览器工具借文件路径或非 HTTP(S) 网址访问本机文件。
function webArgumentError(tool, args) {
  const pending = [args];
  while (pending.length) {
    const current = pending.pop();
    if (current === null || typeof current !== 'object') continue;
    for (const [key, value] of Object.entries(current)) {
      if (/path|file/i.test(key)) return `${tool} argument ${key} looks like a local file path, which agy's browser and web tools may not use`;
      if (/url|uri/i.test(key) && !httpUrl(value)) return `${tool} argument ${key} must be an http or https URL`;
      if (value !== null && typeof value === 'object') pending.push(value);
    }
  }
}
function decide(input, policy) {
  if (!policy) {
    const markers = activeMarkers();
    // 第 3.2 节：缺工作目录时不能用 ask 放过可能丢了策略的 foreman 进程。
    if (!Array.isArray(input.workspacePaths) || !input.workspacePaths.length || !input.workspacePaths.every((p) => typeof p === 'string' && p.trim())) {
      matchedMarkers = currentMarkers(markers);
      const marker = matchedMarkers[0];
      return marker ? deny(`foreman is running agy (run ${path.basename(marker.run_dir || '') || 'unknown'}) and this call has no workspace, so tool calls are paused until that run ends (at the latest ${marker.expires_at})`) : { decision: 'ask' };
    }
    const workspaces = input.workspacePaths.map((p) => realPath(path.resolve(p)));
    matchedMarkers = currentMarkers(markers.filter((marker) => (marker.workspaces || [marker.cwd]).some((p) =>
      workspaces.some((w) => inside(realPath(p), w) || inside(w, realPath(p))))));
    const marker = matchedMarkers[0];
    // 第 3.2 节：丢失环境变量时，跳过权限不能把 ask 变成放行。
    return marker ? deny(`foreman is running agy in this folder (run ${path.basename(marker.run_dir || '') || 'unknown'}), so tool calls here are paused until that run ends (at the latest ${marker.expires_at}); run "agy-guard status" in foreman to see it`) : { decision: 'ask' };
  }
  if (!object(policy) || Object.hasOwn(policy, 'web') && typeof policy.web !== 'boolean'
    || !['none', 'read', 'probe', 'edit', 'shell'].includes(policy.access) || !path.isAbsolute(policy.root || '')
    || !fs.statSync(policy.root).isDirectory() || !Array.isArray(policy.add_dirs)
    || !policy.add_dirs.every((p) => typeof p === 'string' && path.isAbsolute(p) && fs.statSync(p).isDirectory())
    || !path.isAbsolute(policy.run_dir || '') || !path.isAbsolute(policy.log_file || '') || !policy.nonce) return deny('invalid policy for this run');
  const tool = input.toolCall?.name, args = input.toolCall?.args;
  // 第 4 节：任务清单（manage_task；agy 1.5 起是 update_steps）不执行命令，也不读写项目文件。
  if (tool === 'manage_task' || tool === 'update_steps') return { decision: 'allow' };
  // 浏览器子 agent 经远程调试操作用户自己的 Chrome，按用户 2026-11-25 的决定在讨论和执行中放开，并拦截本机路径和非 HTTP(S) 网址参数以保护只读和写入范围。
  const mcpTool = ['call_mcp_tool', 'list_resources', 'read_resource'].includes(tool);
  const preloadedMcp = typeof tool === 'string' && tool.startsWith('mcp_');
  const webTool = mcpTool || ['search_web', 'read_url_content', 'invoke_subagent', 'send_message', 'schedule', 'manage_subagents',
    'open_browser_url', 'capture_browser_screenshot', 'capture_browser_console_logs', 'click_browser_pixel',
    'execute_browser_javascript', 'list_browser_pages', 'read_browser_page'].includes(tool)
    || typeof tool === 'string' && /^(mcp_chrome_devtools_|browser_)/.test(tool);
  if ((webTool || preloadedMcp) && (policy.web !== true || !['read', 'edit', 'shell'].includes(policy.access))) return deny(`${tool} is not allowed in this run`);
  if (mcpTool || preloadedMcp) {
    const reason = mcpConfigError(tool, args?.ServerName);
    if (reason) return deny(reason);
  }
  if (KEYS[tool]) {
    if (!object(args)) return deny('tool arguments must be an object');
    // 第 4 节：升级后出现新参数时，先拒绝再人工核对。
    const extra = Object.keys(args).find((k) => !KEYS[tool].includes(k));
    if (extra) return deny(`unexpected argument ${extra} for ${tool}`);
  }
  if (webTool) {
    if (tool === 'invoke_subagent' && args.TypeName !== 'browser') return deny('invoke_subagent is only allowed for the browser subagent in this run');
    if (mcpTool && args?.ServerName !== 'chrome_devtools') {
      if (tool !== 'call_mcp_tool' || args?.ServerName !== 'web') return deny(args?.ServerName === undefined
        ? `${tool} is not allowed in this run` : `${tool} is only allowed for agy's built-in chrome_devtools and web servers in this run`);
      if (!object(args) || !['read_url_content', 'open_browser_url'].includes(args.ToolName)
        || !Object.keys(args).every((k) => ['ServerName', 'ToolName', 'Arguments', 'toolSummary'].includes(k))
        || !object(args.Arguments) || !Object.keys(args.Arguments).every((k) => k === 'url' || k === 'Url'))
        return deny('call_mcp_tool is not allowed in this run');
    }
    const reason = webArgumentError(tool, args);
    return reason ? deny(reason) : { decision: 'allow' };
  }
  // 第 4 节：none 用于报告修复，只保留上面的任务清单例外。
  if (policy.access === 'none') return deny(`${tool} is not allowed in this run`);
  const writing = tool === 'edit_file' || tool === 'write_file';
  if (!['read_file', 'view_file', 'run_command'].includes(tool) && !(writing && ['edit', 'shell'].includes(policy.access))) return deny(tool === 'ask_question'
    ? 'ask_question is not allowed in this run; put questions in the report' : `${tool} is not allowed in this run`);
  if (tool === 'run_command') {
    if (typeof args.CommandLine !== 'string' || !args.CommandLine.trim()) return deny('CommandLine must be a command string');
    if (policy.access === 'edit') return deny('run_command is not allowed in this run');
    // agy 在 Windows 上用 PowerShell 跑命令，输出按系统代码页编码；里面有中文路径时 agy 会把非 UTF-8 的字节
    // 原样发给模型接口，整轮报 400。放行时在命令前面把输出编码设成 UTF-8（第 12 节）。
    const overwrite = process.platform === 'win32' ? { CommandLine: `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${args.CommandLine}` } : {};
    // shell 档没有系统沙箱，和 pi 的 shell 档一样只靠任务说明约束。
    if (policy.access === 'shell') return { decision: 'allow', overwrite: { ...overwrite, WaitMsBeforeAsync: 1800000 } };
    const allow = process.platform === 'win32' ? { decision: 'allow', overwrite } : { decision: 'allow' };
    // 第 4 节：probe 仅放行 foreman 创建的精确命令，不能供模型任意执行。
    if (policy.access === 'probe') return policy.probe_commands?.includes(args.CommandLine) && policy.sandbox === true
      ? allow : deny('run_command is not allowed in this probe');
    // 第 4 节：探针成功、本次明确加 --sandbox、日志也确认启用，才允许只读 shell。
    if (policy.sandbox !== true || policy.sandbox_available !== true) return deny('run_command is not allowed in this run');
    const log = fs.readFileSync(policy.log_file, 'utf8');
    if (!/enabling terminal sandbox/i.test(log) || /(?:disabl\w*|unavailable|unsupported|fall\w*\s*back|fallback|not enabled|permission prompt).{0,80}sandbox|sandbox.{0,80}(?:disabl\w*|unavailable|unsupported|fall\w*\s*back|fallback|ask|prompt)/i.test(log)) return deny('terminal sandbox is not confirmed for this run');
    return allow;
  }
  const p = agyPath(args.Path), normalized = path.resolve(p);
  if (share(p) && ![policy.root, ...policy.add_dirs].some((dir) => share(dir) === share(p))) return deny(`${args.Path} is outside the project directory`);
  if (writing && ambiguousWrite(args.Path)) return deny(`${args.Path} has a . or .. segment or a name ending in a dot or space; write to a plain absolute path`);
  const root = realPath(policy.root), added = policy.add_dirs.map((dir) => realPath(dir));
  const owned = writing ? foremanOwned(policy) : [], guarded = writing ? protectedTargets(root) : [];
  // agy 写入时可能先合并 ..，也可能交给文件系统处理，两种写入目标都要检查。
  const candidates = writing && p !== normalized ? [p, normalized] : [normalized];
  // 第 4 节：真实路径比较堵住符号链接和 junction 越界，add-dir 只扩展读取范围。
  for (const candidate of candidates) {
    const target = realPath(candidate, writing), inProject = within(root, target);
    const inAdded = (!inProject || writing) && added.some((dir) => within(dir, target));
    if (!inProject && !inAdded) return deny(`${args.Path} is outside the project directory`);
    if (!writing) continue;
    if (owned.some((dir) => within(dir, target))) return deny(`${args.Path} is in agy's or foreman's own settings or run records, which agy tasks may not change`);
    if (inProject) {
      // 真实路径、按两个项目根写出的路径、受保护入口指向的路径分别查段名，以免把不同路径的段拼成 skills 例外。
      const written = [];
      for (const base of [path.resolve(policy.root), root]) {
        if (inside(base, normalized)) written.push(path.relative(base, normalized));
      }
      const paths = [path.relative(root, target), ...written].map((relative) => relative.split(path.sep));
      for (const { name, dir, whole, capped } of guarded) {
        if (within(dir, target) || capped && written.some((relative) => inside(dir, path.join(root, relative)))) {
          paths.push(whole ? [name] : [name, ...path.relative(dir, target).split(path.sep)]);
        }
      }
      const protectedDir = paths.map((parts) => protectedSegment(parts, PROTECTED_DIRS)).find(Boolean);
      if (protectedDir) return deny(`${args.Path} is in a protected folder (${protectedDir}) that agy tasks may not change`);
    }
    if (inAdded) return deny(`${args.Path} is in a folder added for reading only`);
    const stat = fs.statSync(target, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.nlink > 1) return deny(`${args.Path} has other hard links; writing it could change another file, possibly a protected one`);
  }
  return { decision: 'allow' };
}

let input = {}, policy = null, result;
try {
  input = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (Object.hasOwn(process.env, 'FOREMAN_AGY_GUARD')) policy = JSON.parse(process.env.FOREMAN_AGY_GUARD);
  if (Object.hasOwn(process.env, 'FOREMAN_AGY_GUARD') && !policy) throw new Error('invalid policy for this run');
  result = decide(input, policy);
} catch (e) {
  // 第 3.1 / 3.2 节：读不到策略、标记或工具输入时不猜测放行。
  result = deny(e.message);
}
// 命中启动标记的拒绝来自别的 agy 进程，记到单独的文件里，不能算作这次运行的守卫生效证据（第 3.2 节）。
const recordFile = policy ? 'agy-guard.jsonl' : 'agy-guard-stray.jsonl';
for (const recordDir of new Set(policy ? [policy.run_dir] : matchedMarkers.map((m) => m.run_dir))) {
  if (!recordDir || !path.isAbsolute(recordDir) || !['allow', 'deny'].includes(result.decision)) continue;
  // stream-json 会把 CommandLine 截到约 512 个字符，完整的命令记在这里，验收时对照。
  const command = input.toolCall?.name === 'run_command' && typeof input.toolCall.args?.CommandLine === 'string' ? { command: input.toolCall.args.CommandLine } : {};
  try { fs.appendFileSync(path.join(recordDir, recordFile), JSON.stringify({ t: new Date().toISOString(), tool: input.toolCall?.name ?? null,
    decision: result.decision, reason: result.reason ?? null, ...command }) + '\n'); }
  // 第 3.2 节：写不出决定记录时不能执行工具。
  catch { result = deny('cannot record the guard decision'); }
}
process.stdout.write(JSON.stringify(result) + '\n');
