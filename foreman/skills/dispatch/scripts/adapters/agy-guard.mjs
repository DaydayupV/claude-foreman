// foreman 1.2.0 的 agy 守卫；正文 sha256: 78106f682562f6132a9402a92d4abc4fe17daceed2136643209700d0c12c4b9d
// 只依赖 Node 内置模块，复制到用户目录后仍可独立运行。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { json } from 'node:stream/consumers';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

// 同步系统调用卡住时工作线程会拖住整个进程退出。单独启动检查进程，给 agy 的 10 秒时限留两秒。
const checking = process.argv[2] === '--check', started = Date.now();
let input = {}, policy, checker, answered = false;
const timer = !checking && setTimeout(() => {
  // finish 先输出拒绝再记录，记录写完或到 9.5 秒就退出；检查进程要结束掉，免得它拖住退出。
  finish(deny('the guard took too long to decide'));
  checker?.kill('SIGKILL');
}, 8000);

// read_file 实测会带 StartLine / EndLine 只读一段；agy 1.4.9 起有时还带 ByteOffset（从第几个字节读起）。
const READ_KEYS = ['Path', 'StartLine', 'EndLine', 'ByteOffset'];
const KEYS = { read_file: READ_KEYS, view_file: READ_KEYS, edit_file: ['Path', 'Target', 'Replacement', 'Edits', 'AllowMultiple'],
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
const mcpName = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '_');
// 2026-12-25 在 Windows 的 agy 1.6.3 实测：键名不分大小写，重复的键会合并，也认 BOM、注释和末尾逗号。
// 守卫照着认 BOM 和不分大小写的键。JSON.parse 只保留最后一个重名键，也读不了注释和末尾逗号，
// 这些情况都算读不懂，重复键的检查和 agy-setup.mjs 的 strictJson 一致。
function agyJson(file) {
  // 命名管道这类特殊文件一读就可能卡住，不是普通文件算读不懂。
  if (!fs.statSync(file).isFile()) throw new Error(file);
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  if (!text.trim()) return {};
  const value = JSON.parse(text), stack = [];
  if (!object(value)) throw new Error(file);
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]:,]/g)) {
    if (token === '{' || token === '[') stack.push({ keys: token === '{' ? new Set() : null, key: true });
    else if (token === '}' || token === ']') stack.pop();
    else if (token === ',') { if (stack.at(-1)) stack.at(-1).key = true; }
    else if (token.startsWith('"') && stack.at(-1)?.keys && stack.at(-1).key) {
      const frame = stack.at(-1), key = JSON.parse(token);
      if (frame.keys.has(key)) throw new Error(file);
      frame.keys.add(key); frame.key = false;
    }
  }
  return value;
}
function field(obj, name, file) {
  const keys = Object.keys(obj).filter((key) => key.toUpperCase().toLowerCase() === name);
  if (keys.length > 1) throw new Error(file);
  return keys.length ? obj[keys[0]] : undefined;
}
function mcpServerNames(file) {
  const servers = field(agyJson(file), 'mcpservers', file);
  if (servers === undefined) return [];
  if (!object(servers)) throw new Error(file);
  return Object.keys(servers);
}
function pluginMcpServers() {
  const root = path.join(os.homedir(), '.gemini', 'config');
  const files = new Set([path.join(root, 'plugins.json')]), dirs = new Set(), servers = [];
  for (const file of files) {
    let config;
    try { config = agyJson(file); } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw new Error(file);
    }
    for (const key of ['entries', 'inherits']) {
      const list = field(config, key, file);
      if (list === undefined) continue;
      if (!Array.isArray(list)) throw new Error(file);
      for (const item of list) {
        const raw = object(item) && field(item, 'path', file);
        if (typeof raw !== 'string' || !raw) throw new Error(file);
        // ~\ 只在 Windows 上算主目录的写法，别的系统上它是一个相对路径。
        const p = (process.platform === 'win32' ? /^~(?:[\\/]|$)/ : /^~(?:\/|$)/).test(raw) ? path.join(os.homedir(), raw.slice(2)) : raw;
        // agy 按工作区解析相对路径，守卫不能确定它实际加载了哪个插件。带 . 或 .. 段的也算说不准：插件名取路径的最后一段，
        // 路径经过链接时系统和 path.join 对 .. 的算法也不一样。Windows 上只认带盘符的路径：不带盘符的 /x 落在哪个盘取决于
        // 进程的当前目录，守卫和 agy 的当前目录不同；写成网络共享的路径不去访问（经链接指过去的这里查不出来）。
        if (raw.split(/[\\/]+/).some((part) => part === '.' || part === '..')
          || !(process.platform === 'win32' ? /^[a-z]:[\\/]/i.test(p) : path.isAbsolute(p))) throw new Error(file);
        (key === 'entries' ? dirs : files).add(p);
        if (files.size > 16) throw new Error(p);
      }
    }
  }
  // entries 指向的目录本身也算插件，和默认的 plugins 目录一样只再展开一层。
  for (const dir of [path.join(root, 'plugins'), ...dirs]) {
    try { for (const name of fs.readdirSync(dir)) dirs.add(path.join(dir, name)); }
    catch (e) { if (e.code !== 'ENOENT') throw new Error(dir); }
  }
  for (const dir of dirs) {
    const plugin = path.basename(dir), file = path.join(dir, 'mcp_config.json');
    try {
      for (const server of mcpServerNames(file)) servers.push({ plugin, server, file });
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw new Error(file);
    }
  }
  return servers;
}
// 用户服务器规整后的名称可能与内置服务撞名，预载工具的前缀也可能来自较短的服务器名。
function mcpConfigError(tool, serverName) {
  const preloaded = tool.startsWith('mcp_') ? mcpName(tool) : '';
  const requested = typeof serverName === 'string' ? mcpName(serverName) : undefined;
  const matches = (candidate) => {
    const normalized = mcpName(candidate);
    return preloaded ? preloaded.startsWith(`mcp_${normalized}_`) : normalized === requested;
  };
  try {
    const file = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
    const name = fs.lstatSync(file, { throwIfNoEntry: false }) ? mcpServerNames(file).find(matches) : undefined;
    if (name !== undefined) return `${tool} may belong to the MCP server ${name} configured in agy's mcp_config.json, which agy tasks may not use`;
  } catch {
    return `${tool} is not allowed because agy's mcp_config.json can't be read`;
  }
  try {
    // 2026-12-25 在 Windows 的 agy 1.6.3 实测：注册名是插件文件夹名加下划线和服务器名，与清单里的 name 无关。
    for (const { plugin, server, file } of pluginMcpServers())
      if (matches(`${plugin}_${server}`)) return `${tool} may belong to the MCP server ${server} of the agy plugin ${plugin} (${file}), which agy tasks may not use`;
  } catch (e) {
    return `${tool} is not allowed because agy's plugin config ${e.message} can't be read`;
  }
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
    // Edits 只能在顶层 Path 指定的同一个文件里改多处。
    if (tool === 'edit_file' && Object.hasOwn(args, 'Edits')) {
      if (!Array.isArray(args.Edits)) return deny('unexpected argument Edits for edit_file');
      for (const edit of args.Edits) {
        if (!object(edit)) return deny('unexpected argument Edits for edit_file');
        const key = Object.keys(edit).find((k) => !['Target', 'Replacement', 'AllowMultiple'].includes(k));
        if (key !== undefined) return deny(`unexpected argument ${key} for edit_file`);
      }
    }
    // 新增的普通参数不影响权限。只有顶层已知参数会在后面核对，嵌套的路径、命令等不能漏过。
    const pending = [args];
    while (pending.length) {
      const current = pending.pop();
      for (const [key, value] of Object.entries(current)) {
        if ((current !== args || !KEYS[tool].includes(key)) && /path|file|dir|folder|cwd|url|uri|command|sandbox|bypass/i.test(key))
          return deny(`unexpected argument ${key} for ${tool}`);
        if (value !== null && typeof value === 'object') pending.push(value);
      }
    }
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
      // 真实路径、写出的路径、受保护入口指向的路径分别查段名，以免把不同路径的段拼成 skills 例外。
      // 写出的路径可能经过项目根或子目录的别名（macOS 的 /var 就是 /private/var 的链接），所以从盘符根往下逐层看真实位置在不在项目里，在的话后面的段照原样查。
      const written = [], levels = [normalized];
      while (path.dirname(levels[0]) !== levels[0]) levels.unshift(path.dirname(levels[0]));
      let real = levels[0];
      for (const dir of levels) {
        // 这一层解析不了（还不存在、一时读不了）时，用上一层的真实位置接上这一段，不能跳过。每层只解析一次，路径很深时也不会拖到超时。
        try { real = fs.realpathSync.native(dir); } catch { if (dir !== levels[0]) real = path.join(real, path.basename(dir)); }
        if (within(root, real)) written.push(path.join(path.relative(root, real), path.relative(dir, normalized)));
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

function finish(result) {
  if (answered) return;
  answered = true;
  clearTimeout(timer);
  // 已经回答后若非零退出，启动器会再输出一行，agy 会按非法 JSON 放行。
  process.on('exit', () => { process.exitCode = 0; });
  process.on('uncaughtException', () => process.exit(0));
  const file = policy?.run_dir && path.isAbsolute(policy.run_dir) ? path.join(policy.run_dir, 'agy-guard.jsonl') : null;
  // stream-json 会把 CommandLine 截到约 512 个字符，完整的命令记在这里，验收时对照。
  const tool = input?.toolCall, command = tool?.name === 'run_command' && typeof tool.args?.CommandLine === 'string' ? { command: tool.args.CommandLine } : {};
  const record = () => JSON.stringify({ t: new Date().toISOString(), tool: tool?.name ?? null, decision: result.decision, reason: result.reason ?? null, ...command }) + '\n';
  if (file && result.decision === 'allow') {
    // 写不出决定记录时不能放行。
    try { fs.appendFileSync(file, record()); } catch { result = deny('cannot record the guard decision'); }
    if (result.decision === 'allow') { fs.writeSync(1, JSON.stringify(result) + '\n'); return; }
  }
  // 拒绝先回答再记：记录所在的盘卡住时，不能拖过 agy 的 10 秒时限（1.5.25 起超时会放行）。
  fs.writeSync(1, JSON.stringify(result) + '\n');
  if (!file) return;
  const exit = () => process.exit(0);
  fs.appendFile(file, record(), exit);
  // 记录写完就退出；写不动时到点强制退出（unref：没有别的事要等时不必等到点）。
  setTimeout(exit, Math.max(0, 9500 - (Date.now() - started))).unref();
}

if (checking) {
  let result;
  try {
    const { input, policy } = await json(process.stdin);
    result = decide(input, policy);
  } catch (e) { result = deny(e.message); }
  process.stdout.write(JSON.stringify(result));
} else if (!Object.hasOwn(process.env, 'FOREMAN_AGY_GUARD')) {
  // 提前关管道会让 agy 写入大段输入时出错，按钩子故障放行。
  for await (const _ of process.stdin) { /* 丢弃 */ }
  finish(deny('this agy session was not started by foreman, so the foreman guard blocks its tools; start a new agy session instead of resuming a foreman one'));
} else {
  let payload;
  try {
    input = await json(process.stdin);
    policy = JSON.parse(process.env.FOREMAN_AGY_GUARD);
    // 先准备好发给检查进程的内容：序列化出错时还没有子进程要收拾。
    payload = JSON.stringify({ input: { toolCall: input.toolCall }, policy });
  } catch (e) { finish(deny(e.message)); }
  if (payload !== undefined) try {
    // 检查进程不能持有 agy 的管道，否则即使主进程已退出，agy 也可能一直等不到 EOF。
    checker = spawn(process.execPath, [process.argv[1], '--check'], { stdio: 'pipe', windowsHide: true });
    let output = '';
    checker.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
    checker.stderr.resume();
    checker.stdin.on('error', () => { /* 提前退出时由 close 统一判断 */ });
    checker.stdin.end(payload);
    const [code] = await once(checker, 'close');
    if (code !== 0) throw new Error('the guard check failed');
    const result = JSON.parse(output);
    finish(['allow', 'deny'].includes(result?.decision) ? result : deny('invalid guard decision'));
  } catch (e) {
    // 检查进程可能还在等输入或卡住，结束它，不让它拖住退出。
    finish(deny(e.message));
    checker?.kill('SIGKILL');
    setTimeout(() => process.exit(0), Math.max(0, 9500 - (Date.now() - started))).unref();
  }
}
