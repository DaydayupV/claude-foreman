// 公共小工具、语言选择和显示用的模型信息。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLanguage } from './language.mjs';
import { MESSAGES } from './messages.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const resolvedLanguage = resolveLanguage();
const M = MESSAGES[resolvedLanguage.language];
// 启动时和带 --cwd 时各读一次配置，同一条提示在一次运行里只打印一次。
const noticed = new Set();
const notice = (msg) => { if (!noticed.has(msg)) { noticed.add(msg); process.stderr.write(`foreman: ${msg}\n`); } };
// 语言要在提示文字之前确定，所以旧变量名的提示放到这里补上。
if (resolvedLanguage.source === 'env' && resolvedLanguage.detail === 'CODEX_BRIDGE_LANG') notice(M.legacyEnv('CODEX_BRIDGE_LANG', 'FOREMAN_LANG'));

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); }
  catch (e) { die(M.configBadJson(file, e.message)); }
}

function die(msg) {
  process.stderr.write(`foreman: ${msg}\n`);
  process.exit(2);
}

function need(o, key) {
  if (!o[key]) die(M.missingOpt(key));
  return o[key];
}

function resolveDir(p) {
  const dir = path.resolve(p);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) die(M.dirMissing(dir));
  return dir;
}

function readBrief(o, required = true) {
  if (!o.brief) {
    if (required) die(M.missingOpt('brief'));
    return '';
  }
  const file = o.brief === '-' ? null : path.resolve(o.brief);
  if (file && !fs.existsSync(file)) die(M.briefNotFound(file));
  const text = file ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8');
  if (required && !text.trim()) die(M.emptyBrief);
  return text.replace(/^﻿/, '').trim();
}

const MAX_MATERIAL_CHARS = 300000;

function readAttachments(specs, cwd, api) {
  return specs.map((spec) => {
    const match = /:(\d+)-(\d+)$/.exec(spec);
    const range = match ? [Number(match[1]), Number(match[2])] : null;
    if (range && (!range.every(Number.isSafeInteger) || range[0] < 1 || range[1] < range[0])) die(M.badFileRange(spec));
    const file = path.resolve(cwd, match ? spec.slice(0, match.index) : spec);
    if (!fs.existsSync(file)) die(M.fileNotFound(file));
    if (!fs.statSync(file).isFile()) die(M.fileBinary(file));
    const bytes = fs.readFileSync(file);
    if (bytes.includes(0)) die(M.fileBinary(file));
    // 发出去的材料里写项目内的相对路径，不暴露本机目录结构，也省 token。
    const rel = relativePath(cwd, file);
    const attached = { path: file, shown: rel.startsWith('../') || rel === '..' || path.isAbsolute(rel) ? file : rel, range };
    if (!api) return attached;
    const lines = bytes.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    const first = range?.[0] || 1;
    const content = lines.slice(first - 1, range?.[1]).map((line, i) => `${first + i}\t${line}`).join('\n');
    const longest = (content.match(/`+/g) || []).reduce((n, s) => Math.max(n, s.length), 2);
    return { ...attached, content, chars: content.length, fence: '`'.repeat(longest + 1) };
  });
}

// opencode、pi、agy 只能用自己的工具读允许的目录（项目目录，agy 另有 --add-dir）：列出落在这些目录外的附件路径。
// 按真实路径比较，Windows 上不分大小写。
function filesOutside(files, roots) {
  const real = (p) => { let r; try { r = fs.realpathSync.native(p); } catch { r = path.resolve(p); } return process.platform === 'win32' ? r.toLowerCase() : r; };
  const dirs = roots.map(real);
  return files.map((f) => f.path).filter((file) => !dirs.some((dir) => {
    const rel = path.relative(dir, real(file));
    return rel === '' || !rel.startsWith('..') && !path.isAbsolute(rel);
  }));
}

// 按系统查找路径的顺序求真实路径：不先合并 ..（POSIX 上要先跟随链接，再处理 ..）。还不存在的部分，从最近一层存在的目录接上；
// 途中遇到目标不存在的链接，读出它指向哪里接着解析。查不清落点时返回 null。
export function resolveRealPath(target, base) {
  let current = path.isAbsolute(target) ? target : `${base}${path.sep}${target}`;
  for (let hops = 0; hops < 40; hops++) {
    const rest = [];
    let probe = current, next = null;
    for (;;) {
      try { return path.join(fs.realpathSync.native(probe), ...rest.reverse()); }
      catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) return null; }
      let link = null;
      try { if (fs.lstatSync(probe).isSymbolicLink()) link = fs.readlinkSync(probe); } catch { /* 这一层不存在 */ }
      if (link !== null) {
        const tail = [...rest].reverse().join(path.sep);
        next = (path.isAbsolute(link) ? link : `${path.dirname(probe)}${path.sep}${link}`) + (tail ? path.sep + tail : '');
        break;
      }
      const parent = path.dirname(probe);
      if (parent === probe) return null;
      rest.push(path.basename(probe));
      probe = parent;
    }
    current = next;
  }
  return null;
}

const DEFAULT_LINK_SCAN_LIMIT = 100000;
// 记录所有链接但不沿链接往下扫，调用方可以拒绝经由别名写入。列不出的目录和扫满时留下的目录也返回，让调用方封住扫描盲区。
export function scanLinks(root, { limit = DEFAULT_LINK_SCAN_LIMIT, skip = [] } = {}) {
  const absoluteRoot = path.resolve(root), realRoot = fs.realpathSync.native(root);
  const key = (rel) => process.platform === 'win32' ? rel.toLowerCase() : rel;
  const relative = (file) => path.relative(realRoot, file).split(path.sep).join('/') || '.';
  const skipped = new Set(skip.map((dir) => key(path.relative(absoluteRoot, dir))));
  const dirs = [realRoot], links = [], unreadable = [];
  let visited = 0;
  while (dirs.length) {
    const dir = dirs.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { unreadable.push(relative(dir)); continue; }
    for (const entry of entries) {
      if ((process.platform === 'linux' ? entry.name : entry.name.toLowerCase()) === '.git') continue;
      const file = path.join(dir, entry.name);
      if (skipped.has(key(path.relative(realRoot, file)))) continue;
      if (++visited > limit) return { links, unreadable, unscanned: [dir, ...dirs].map(relative), capped: true };
      if (entry.isSymbolicLink()) {
        let outside = false;
        try {
          const rel = path.relative(realRoot, fs.realpathSync.native(file));
          outside = rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel);
        } catch { /* 仍记下目标无法解析的链接，CodeBuddy 不把它当成外链。 */ }
        links.push({ path: relative(file), outside });
      } else if (entry.isDirectory()) dirs.push(file);
    }
  }
  return { links, unreadable, unscanned: [], capped: false };
}

export function outsideLinks(root, limit = DEFAULT_LINK_SCAN_LIMIT, skip = []) {
  const { links, capped } = scanLinks(root, { limit, skip });
  return { links: links.filter((link) => link.outside).map((link) => link.path), capped };
}

function focusFiles(files) {
  return files.length ? `\n\n${M.focusFiles(files.map((f) => `- ${f.shown}${f.range ? M.focusFileRange(...f.range) : ''}`).join('\n'))}` : '';
}

const binCommand = (bin) => /\.[cm]?js$/i.test(bin) ? { file: process.execPath, pre: [bin] } : { file: bin, pre: [] };

function readImages(specs, cwd) {
  return specs.map((spec) => {
    const file = path.resolve(cwd, spec);
    if (/:\d+-\d+$/.test(spec) || !/\.(png|apng|jpe?g|gif|webp)$/i.test(spec)
      || !fs.existsSync(file) || !fs.statSync(file).isFile()) die(M.reviewVisualNotImage(spec));
    const rel = relativePath(cwd, file);
    return { path: file, shown: rel.startsWith('../') || rel === '..' || path.isAbsolute(rel) ? file : rel, range: null };
  });
}

function pathCommand(name, extraDirs = []) {
  // 图形界面的 PATH 可能不含常用安装目录；JS 入口用当前的 node，不依赖 PATH 里有 node。
  const home = os.homedir();
  const dirs = [...(process.env.PATH || '').split(path.delimiter), path.dirname(process.execPath),
    '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'), path.join(home, '.volta', 'bin'), ...extraDirs];
  for (const dir of dirs) {
    if (!dir) continue;
    const file = path.join(dir, name);
    try { fs.accessSync(file, fs.constants.X_OK); } catch { continue; }
    let real = file;
    try { real = fs.realpathSync(file); } catch { /* 用原路径 */ }
    return /\.[cm]?js$/i.test(real) ? binCommand(real) : binCommand(file);
  }
  return binCommand(name);
}

function npmEntry(...parts) {
  const entry = (root) => path.join(root, ...parts);
  let file = entry(path.join(process.env.APPDATA || '', 'npm', 'node_modules'));
  if (!fs.existsSync(file)) {
    // 改过 npm prefix 或用 nvm 时不在默认位置，问 npm 要全局目录。
    const npm = spawnSync('npm root -g', { encoding: 'utf8', shell: true, windowsHide: true, timeout: 30000 });
    file = npm.status === 0 && npm.stdout.trim() ? entry(npm.stdout.trim()) : '';
  }
  return file && fs.existsSync(file) ? file : null;
}

function isGitRepo(cwd) {
  const r = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd, encoding: 'utf8', windowsHide: true });
  return r.status === 0 && r.stdout.trim() === 'true';
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// 没权限探测（EPERM，比如进程在管理员终端里）也算还活着；任务身份另用启动时间核对，不能据此放出名额。
function pidExists(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

// 启动时间用于识别进程号复用；查不到时交给调用方决定，不能据此强行结束进程。
// Windows 上按系统目录里的完整路径调用 PowerShell，PATH 被精简过也查得到。
export const PROFILE = process.env.FOREMAN_PROFILE === '1';
export const profile = (stage, started) => process.stderr.write(`foreman-profile ${stage} ${(performance.now() - started).toFixed(3)}\n`);

function processStartTimes(pids, { timeoutMs = 15000 } = {}) {
  const times = new Map(pids.filter((pid) => Number.isInteger(pid) && pid > 0).map((pid) => [pid, null]));
  // macOS 的进程号最大 99999，ps 遇到更大的会报错、整批都不输出，所以不拿去查。
  const ids = [...times.keys()].filter((pid) => process.platform !== 'darwin' || pid <= 99999).join(',');
  if (!ids) return times;
  const powershell = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    // 缺失进程会使 PowerShell 以 1 退出，显式成功以保留同批其余进程的结果。
    // 直接用 .NET 查：Get-Process 要先加载模块，装了很多模块、又没有缓存的机器上会超过十几秒。
    const began = PROFILE ? performance.now() : 0;
    const r = process.platform === 'win32'
      ? spawnSync(fs.existsSync(powershell) ? powershell : 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `foreach ($id in ${ids}) { try { [Console]::WriteLine(('{0} {1}' -f $id, [Diagnostics.Process]::GetProcessById($id).StartTime.ToUniversalTime().ToString('o'))) } catch {} }; exit 0`], { encoding: 'utf8', windowsHide: true, timeout: timeoutMs })
      : spawnSync('ps', ['-o', 'pid=,lstart=', '-p', ids], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, timeout: timeoutMs });
    if (PROFILE) profile('process-query', began);
    if (r.error || r.signal) return times;
    // ps 在有的进程号已不存在时以非零退出，查到的那几行照样能用。
    for (const line of (r.stdout || '').trim().split(/\r?\n/)) {
      const match = /^\s*(\d+)\s+(.+)$/.exec(line);
      if (!match) continue;
      const pid = Number(match[1]), started = Date.parse(match[2]);
      if (times.has(pid) && Number.isFinite(started)) times.set(pid, started);
    }
  } catch { /* 整批查询失败时保留 null */ }
  return times;
}

function processStartedAt(pid) {
  return processStartTimes([pid]).get(pid) ?? null;
}

// 确认是同一个进程才结束整棵进程树：返回 killed（已发出结束，退没退出由调用方再看）、other（进程号已属于别的程序）或 null（核对不了，没动它）。
// Windows 上在同一次 PowerShell 里先拿住进程句柄再核对、结束，拿住句柄期间进程号不会被复用。
// 其他平台仍有极短竞态；Linux/macOS 按顺序分配进程号，刚退出就被复用的可能极小。
function killTreeIfSame(pid, latestStart) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const latest = Date.parse(latestStart);
    if (!Number.isFinite(latest)) return null;
    if (process.platform === 'win32') {
      const powershell = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const command = `$ErrorActionPreference = 'Stop'; $p = $null
try {
  $p = [Diagnostics.Process]::GetProcessById(${pid})
  $handle = $p.Handle
  if ($null -eq $handle -or $handle -eq [IntPtr]::Zero) { exit 1 }
  $started = [DateTimeOffset]::new($p.StartTime.ToUniversalTime())
  $latest = [DateTimeOffset]::Parse('${new Date(latest).toISOString()}')
  if ($started.ToUnixTimeMilliseconds() -gt $latest.ToUnixTimeMilliseconds()) { [Console]::WriteLine('other'); exit 0 }
  & "$env:SystemRoot\\System32\\taskkill.exe" /pid ${pid} /T /F | Out-Null
  [Console]::WriteLine('killed')
} catch { exit 1 } finally { if ($null -ne $p) { $p.Dispose() } }`;
      const r = spawnSync(fs.existsSync(powershell) ? powershell : 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
      const result = r.stdout?.trim();
      return r.status === 0 && ['killed', 'other'].includes(result) ? result : null;
    }
    const started = processStartedAt(pid);
    if (started === null) return null;
    if (started > latest) return 'other';
    try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* 已经退出 */ } }
    return 'killed';
  } catch { return null; }
}

// 非 Windows：查进程表，列出一个进程的全部后代（不含它自己和当前进程）。查不到时返回空。
function descendantsOf(root) {
  const r = spawnSync('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8', timeout: 5000 });
  const children = new Map();
  for (const line of (r.stdout || '').split('\n')) {
    const [pid, parent, group] = line.trim().split(/\s+/).map(Number);
    if (!Number.isInteger(group) || pid === process.pid) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push({ pid, group });
  }
  const found = [], queue = [root];
  while (queue.length) for (const child of children.get(queue.shift()) || []) { found.push(child); queue.push(child.pid); }
  return found;
}

// 结束自己启动的一个协作方进程和它的全部后代。别拿它去结束调度进程：浏览器也可能是调度进程打开的，会一起关掉。
// 中间进程已经退出、改挂到系统进程下的后台程序找不到，Windows 上 taskkill /T 也一样。
function killTree(pid) {
  if (process.platform === 'win32') { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }); return; }
  // 协作方以独立进程组启动，但它跑的命令可能又开了自己的会话（agy 每条命令都这样），只结束进程组会漏掉。
  // 要在发信号之前查：父进程一退出，后代就改挂到别的进程下面，找不回来了。
  const tree = descendantsOf(pid), own = new Set([pid, ...tree.map((p) => p.pid)]);
  const send = (target) => { try { process.kill(target, 'SIGTERM'); return true; } catch { return false; /* 已退出，或者不是组长 */ } };
  if (!send(-pid)) send(pid);
  // 组长也是后代的，整组结束；组长在外面的（比如和启动它的 shell 同组），只结束它自己。
  for (const group of new Set(tree.map((p) => p.group))) if (group !== pid && own.has(group)) send(-group);
  for (const p of tree) if (!own.has(p.group)) send(p.pid);
}

// ---------- 改动追踪 ----------

function relativePath(cwd, file) {
  return path.relative(cwd, path.resolve(cwd, file.replace(/\\/g, '/'))).replace(/\\/g, '/') || '.';
}

const pathKey = (file) => ['win32', 'darwin'].includes(process.platform) ? file.toLowerCase() : file;

// Codex 断线后自动重连时会发 error 事件（"Reconnecting... 1/5 …"），这只是临时状况，不算失败。
const RECONNECT = /^Reconnecting\.\.\.\s*(\d+)\/(\d+)/;
const isReconnect = (msg) => RECONNECT.test(String(msg ?? ''));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const oneLine = (s) => String(s ?? '').replace(/\r/g, '').split('\n').map((x) => x.trim()).filter(Boolean).join(' ⏎ ');

function looksLikeQuestion(text) {
  // 只认末尾问号或明确请人决定的说法，普通进度说明不算提问。
  return /[?？]$/.test(text.trimEnd()) || /请确定|请确认|请选择|请决定|要不要|是否需要我|你希望|您希望|please confirm|please choose|should I|do you want|would you like|which option/i.test(text);
}

function looksLikeInputPrompt(line) {
  // 只认原始终端输出中明确的确认、按键和输入提示，不用于模型消息。
  return /\(y\/n\)|\[y\/n\]|\(yes\/no\)|press enter|press any key|\b(?:continue|proceed|overwrite|approve|allow)\?|select an option|enter a number|是否继续|请输入|按回车/i.test(line);
}

// 最终回答是不是一个问题，而不是格式不对的报告：看起来像 JSON 的一律当格式问题，照常修复；
// 否则最后一行以问号结尾，或者整段不长、又有明确请人决定的说法，才算问题。
function looksLikeFinalQuestion(text) {
  const t = String(text ?? '').trim();
  if (!t || /^(```|\{)/.test(t)) return false;
  const lastLine = t.split('\n').map((x) => x.trim()).filter(Boolean).pop() || '';
  return /[?？]$/.test(lastLine) || (t.length <= 800 && looksLikeQuestion(t));
}

// 名字写错时找最接近的候选：先看"/"后面那段是否相同（opencode 的提供方前缀写错），再看包含关系，最后按编辑距离。
function closestMatches(name, candidates, limit = 3) {
  const target = String(name ?? '').toLowerCase();
  if (!target) return [];
  const tail = (s) => s.slice(s.lastIndexOf('/') + 1);
  const distance = (a, b) => {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = row;
    }
    return prev[b.length];
  };
  // 只是大小写不同的排在最前面：名字区分大小写，这正是最需要提示的写法。
  const scored = [...new Set(candidates)].filter((c) => c && c !== String(name)).map((c) => {
    const lower = c.toLowerCase();
    if (lower === target) return [c, -1];
    if (tail(lower) === tail(target)) return [c, 0];
    if (lower.includes(target) || target.includes(lower)) return [c, 1];
    const d = distance(lower, target);
    return d <= Math.max(2, Math.floor(target.length * 0.25)) ? [c, 2 + d] : null;
  }).filter(Boolean);
  return scored.sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([c]) => c);
}

const needsDecision = (q) => ['decision_request', 'permission_denied', 'final_question', 'input_prompt'].includes(q.source);

// 按 POSIX shell 规则拆分命令行；引号不配对时返回 null。
function shellSplit(s) {
  const args = [];
  let cur = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (/\s/.test(ch)) { if (cur !== null) args.push(cur); cur = null; continue; }
    cur ??= '';
    if (ch === "'") {
      const j = s.indexOf("'", i + 1);
      if (j < 0) return null;
      cur += s.slice(i + 1, j);
      i = j;
    } else if (ch === '"') {
      for (i++; i < s.length && s[i] !== '"'; i++) {
        if (s[i] === '\\' && '"\\$`'.includes(s[i + 1])) i++;
        cur += s[i];
      }
      if (i >= s.length) return null;
    } else if (ch === '\\' && i + 1 < s.length) {
      cur += s[++i];
    } else cur += ch;
  }
  if (cur !== null) args.push(cur);
  return args;
}

function plainCommand(cmd) {
  // Codex 记录的命令是按 shell 规则转义后的整行，比如 "...powershell.exe" -Command "<实际命令>"。
  // 先按规则还原，再去掉外壳，只留实际命令。
  const args = shellSplit(String(cmd ?? ''));
  if (args?.length >= 3 && /(?:^|[\\/])(?:powershell|pwsh|bash|sh|zsh|cmd)(?:\.exe)?$/i.test(args[0]) && /^(?:-Command|-l?c|\/c)$/i.test(args.at(-2))) return args.at(-1);
  const m = /^"?[^"]*?(?:powershell|pwsh|bash|cmd)(?:\.exe)?"?\s+(?:-Command|-l?c|\/c)\s+([\s\S]*)$/i.exec(cmd);
  let inner = m ? m[1] : cmd;
  if (/^(["'])[\s\S]*\1$/.test(inner)) inner = inner.slice(1, -1);
  return inner.replace(/\\(["\\])/g, '$1'); // 记录里的命令转义过反斜杠和引号
}

// 桌面版的终端面板只接受 ASCII 命令；记录目录路径里有非 ASCII 字符时，实时查看的命令发不出去
const isAscii = (s) => /^[ -~]*$/.test(s);
// 旧记录没有 agent_type 和 model_name，都是 Codex CLI。显示用的模型标签见 format.mjs。
const modelOf = (m) => m?.model || m?.model_name || m?.model_shown || '?';
const agentTypeOf = (m) => ({ codex: 'codex cli', opencode: 'opencode cli', 'openai-compatible': 'api' })[m?.agent_type] || m?.agent_type || 'codex cli';

// Windows 上文件正被别的进程读着或者正在被删（删除挂起）时，改名、新建、读取和删除会短暂报 EPERM / EACCES / EBUSY：
// 稍等 25 毫秒再试，最多重试 80 次（约 2 秒）；一直这样就不是暂时的（比如没有写权限），抛出原错误。
// 给了 when 时，每次尝试前都先确认它还成立，不成立就不做了：等待的这段时间里，文件可能已经被别的进程删掉又重新建过。
function retryBusy(fn, when = () => true) {
  for (let i = 0; when(); i++) {
    try { return fn(); }
    catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code) || i >= 80) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

// 用改名替换文件。目标文件正被别的进程读取时（watch、status、并发登记都会读 meta.json）改名会短暂失败，由 retryBusy 等它读完。
function replaceFile(from, to) {
  return retryBusy(() => fs.renameSync(from, to));
}

// 终端里中日韩字符和全角符号占两格，按显示宽度截断和换行，避免折行错位。
const charWidth = (ch) => (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1);
const textWidth = (s) => [...s].reduce((w, ch) => w + charWidth(ch), 0);

function fitWidth(s, width) {
  if (textWidth(s) <= width) return s;
  let out = '';
  let w = 0;
  for (const ch of s) {
    if (w + charWidth(ch) > width - 1) break;
    out += ch;
    w += charWidth(ch);
  }
  return `${out}…`;
}

const NO_LINE_START = /[、，。．！？：；）】』」》〉’”…—,.!?:;)\]}%]/;
const NO_LINE_END = /[（【『「《〈‘“([{]/;
const WORD = /[A-Za-z0-9_\-./\\]/; // 英文单词、文件名和路径，折行时不拆开

function wrapWidth(s, width) {
  const lines = [];
  for (const para of String(s).replace(/\r/g, '').split('\n')) {
    let line = '';
    let w = 0;
    for (const ch of para) {
      if (w + charWidth(ch) > width) {
        const chars = [...line];
        let k = chars.length;
        if (NO_LINE_START.test(ch)) {
          // 逗号、句号这类标点不放在行首：把上一行末尾的字（连同它后面的标点）一起带到下一行。
          while (k > 0 && NO_LINE_START.test(chars[k - 1])) k--;
          k = k > 1 ? k - 1 : chars.length;
          if (WORD.test(chars[k] || '')) { // 带走的是英文单词的末尾时，整个单词一起带走
            let j = k;
            while (j > 0 && WORD.test(chars[j - 1])) j--;
            if (j > 0 && k - j < width) k = j;
          }
        } else if (WORD.test(ch) && WORD.test(chars[k - 1] || '')) {
          // 英文单词不拆开，整个带到下一行；比一整行还长的单词才在下一行照常截断
          let j = k;
          while (j > 0 && WORD.test(chars[j - 1])) j--;
          if (j > 0 && k - j < width) k = j;
        }
        while (k > 1 && NO_LINE_END.test(chars[k - 1])) k--; // 开引号、开括号不留在行尾
        const carry = chars.splice(k).join('');
        lines.push(chars.join('').trimEnd());
        line = carry;
        w = textWidth(carry);
        if (ch === ' ' && !line) continue; // 行首不留空格
      }
      line += ch;
      w += charWidth(ch);
    }
    lines.push(line);
  }
  return lines;
}

export { retryBusy, replaceFile, HERE, M, notice, isObject, readJson, die, need, resolveDir, readBrief, MAX_MATERIAL_CHARS, readAttachments, readImages, filesOutside, focusFiles, binCommand, pathCommand, npmEntry, isGitRepo, pidAlive, pidExists, processStartTimes, processStartedAt, killTreeIfSame, killTree, relativePath, pathKey, RECONNECT, isReconnect, sleep, clip, oneLine, plainCommand, isAscii, modelOf, agentTypeOf, looksLikeQuestion, looksLikeInputPrompt, looksLikeFinalQuestion, needsDecision, closestMatches, charWidth, textWidth, fitWidth, wrapWidth };
