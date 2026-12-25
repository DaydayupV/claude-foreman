// agy 守卫的安装、自检、启动标记和沙箱探针；所有改写与派出共用一把锁。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns/promises';
import https from 'node:https';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { acquireLock } from '../locks.mjs';
import { foremanStateDir, readRawConfig, ENTRY } from '../config.mjs';
import { RUNS_ROOT, readMeta, isRunning } from '../records.mjs';
import { M, binCommand, pathCommand, replaceFile, pidExists, retryBusy, processStartTimes, pathKey } from '../util.mjs';

const windows = process.platform === 'win32';
// 只给测试用，打开后照常探测，用来覆盖保留下来的 Windows 沙箱路径。
const testWindowsSandbox = process.env.FOREMAN_TEST_AGY_WINDOWS_SANDBOX === '1';
// Windows 启动沙箱命令较慢。给探针命令留出时间，并保留宿主网络复测的时间。
const probeCommandBudget = windows ? 330000 : 120000;
const probeBudget = windows ? 360000 : 120000;
const readonlySessionCacheMarker = 'readonly-session-v2';
const SOURCE = new URL('./agy-guard.mjs', import.meta.url);
const HASH = (s) => createHash('sha256').update(s).digest('hex');
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
let ownStartedAt;
const cmd = () => `node "${ENTRY}"`;
export const globalConfigDir = () => path.join(os.homedir(), '.gemini', 'config');
export const guardWorkspace = () => path.join(foremanStateDir(), 'agy-guard');
export const guardDir = () => path.join(guardWorkspace(), '.agents');
const markerDir = () => path.join(foremanStateDir(), 'agy-markers');
export const guardEntry = () => ({ PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command:
  // Windows 上要写 .\：Claude Code 给子进程设了 NoDefaultCurrentDirectoryInExePath，cmd 不会在当前目录里找裸文件名。
  process.platform === 'win32' ? '.\\foreman-agy-guard.cmd' : './foreman-agy-guard.sh', timeout: 10 }] }] });

export function agyCommand(agent = {}) {
  if (agent.bin) return binCommand(agent.bin);
  const found = pathCommand(process.platform === 'win32' ? 'agy.exe' : 'agy');
  if (path.isAbsolute(found.file)) return found;
  const local = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe');
  return process.platform === 'win32' && fs.existsSync(local) ? binCommand(local) : found;
}

// 第 4 节：只保留 agy 自己登录可能使用的 GEMINI_API_KEY，其他已知密钥不传给模型的 shell。
export function guardEnvironment(policy) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() === 'GEMINI_API_KEY'
    || !/(?:API[_-]?KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|ACCESS[_-]?KEY|PRIVATE[_-]?KEY|SSH_AUTH_SOCK|AWS_PROFILE|AWS_CONFIG_FILE|GOOGLE_APPLICATION_CREDENTIALS)/i.test(k)));
  env.FOREMAN_AGY_GUARD = JSON.stringify(policy);
  // 沙箱读不到 ~/.gitconfig，git 会直接报错退出；沙箱里的命令改读一个空的全局配置（放在沙箱能读的临时目录）。
  // 每次启动各用一个文件、每次清空重写：临时目录在沙箱里可写，共用一个文件会被上一轮的命令改掉。
  if (policy.sandbox) {
    const empty = gitConfigFor(policy);
    try { fs.writeFileSync(empty, ''); env.GIT_CONFIG_GLOBAL = empty; } catch { /* 写不了就照旧，git 命令会失败 */ }
  }
  return env;
}
const gitConfigFor = (policy) => path.join(os.tmpdir(), `foreman-agy-${policy.nonce}.gitconfig`);
export function policyFor({ cwd, addDirs = [], access = 'none', runDir, sandbox = false, probeCommands, web = false }) {
  return { root: cwd, add_dirs: addDirs, access, web, run_dir: runDir, log_file: path.join(runDir, 'agy.log'), nonce: randomUUID(),
    sandbox, sandbox_available: sandbox && access === 'read', ...(probeCommands ? { probe_commands: probeCommands } : {}),
    // 运行记录可以放在项目里（dispatch.runs_dir），守卫按它拒绝写入，免得改到决定记录和改动快照。
    ...(RUNS_ROOT ? { runs_root: path.resolve(RUNS_ROOT) } : {}) };
}

function atomic(file, text, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(tmp, text, { mode }); replaceFile(tmp, file); }
  finally { fs.rmSync(tmp, { force: true }); }
}
function hooksFile(dir) {
  const file = path.join(dir, 'hooks.json');
  let raw, text, hooks;
  try {
    raw = fs.readFileSync(file);
    // 严格按 UTF-8 解码：坏字节会被悄悄换成替换字符，迁移写回时就丢了用户的原文。
    text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    hooks = strictJson(text);
  } catch (e) {
    if (e.code === 'ENOENT') return { raw: Buffer.alloc(0), text: '', hooks: {} };
    throw new Error(M.agyInvalidHooks(file, e.message));
  }
  if (!object(hooks)) throw new Error(M.agyInvalidHooks(file, M.invalid.object));
  return { raw, text, hooks };
}
// 第 3.4 节：JSON.parse 会吞掉重名条目，不能靠它确认“恰好一个”守卫。
function strictJson(text) {
  const value = JSON.parse(text), stack = [];
  for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]:,]/g)) {
    if (token === '{' || token === '[') stack.push({ keys: token === '{' ? new Set() : null, key: true });
    else if (token === '}' || token === ']') stack.pop();
    else if (token === ',') { if (stack.at(-1)) stack.at(-1).key = true; }
    else if (token.startsWith('"') && stack.at(-1)?.keys && stack.at(-1).key) {
      const frame = stack.at(-1), key = JSON.parse(token);
      if (frame.keys.has(key)) throw new Error(M.agyDuplicateKey(key));
      frame.keys.add(key); frame.key = false;
    }
  }
  return value;
}
function guardFiles() {
  const dir = guardDir(), script = path.join(dir, 'foreman-agy-guard.mjs');
  const node = process.execPath, shQuote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
  // agy 1.5.25 起钩子出错会放行，所以启动器遇到错误也要正常退出并明确拒绝。
  const failure = '{"decision":"deny","reason":"foreman guard: the guard script failed or node is missing"}';
  const cmdText = `@echo off\r\nif not exist "${node}" goto failed\r\nif not exist "%~dp0foreman-agy-guard.mjs" goto failed\r\n"${node}" "%~dp0foreman-agy-guard.mjs"\r\nif %errorlevel% equ 0 exit /b 0\r\n:failed\r\necho ${failure}\r\nexit /b 0\r\n`;
  const shText = `#!/bin/sh\nif [ -x ${shQuote(node)} ] && [ -f ${shQuote(script)} ]; then\n  ${shQuote(node)} ${shQuote(script)} && exit 0\nfi\nprintf '%s\\n' '${failure}'\nexit 0\n`;
  return new Map([['foreman-agy-guard.mjs', fs.readFileSync(SOURCE)], ['foreman-agy-guard.cmd', cmdText], ['foreman-agy-guard.sh', shText]]);
}
function matchingFiles() {
  return [...guardFiles()].every(([file, text]) => {
    try { return HASH(fs.readFileSync(path.join(guardDir(), file))) === HASH(text); } catch { return false; }
  }) && fs.existsSync(process.execPath);
}
function writeFiles() {
  for (const [file, text] of guardFiles()) atomic(path.join(guardDir(), file), text, file.endsWith('.sh') ? 0o700 : 0o600);
}
function installGuard() {
  writeFiles();
  atomic(path.join(guardDir(), 'hooks.json'), JSON.stringify({ 'foreman-guard': guardEntry() }, null, 2) + '\n');
}
function removeLegacyGuard() {
  const dir = globalConfigDir(), file = path.join(dir, 'hooks.json');
  // 等待活跃运行检查期间别的程序可能改了全局配置，备份和写回都用刚读到的这一份。
  const { raw, hooks } = hooksFile(dir);
  let backup = null;
  if (Object.hasOwn(hooks, 'foreman-guard')) {
    backup = `${file}.${Date.now()}-${randomUUID()}.bak`;
    fs.writeFileSync(backup, raw, { flag: 'wx', mode: 0o600 });
    delete hooks['foreman-guard'];
    atomic(file, JSON.stringify(hooks, null, 2) + '\n');
  }
  for (const name of guardFiles().keys()) fs.rmSync(path.join(dir, name), { force: true });
  return backup;
}
function activeRuns() {
  const markers = fs.existsSync(markerDir()) ? fs.readdirSync(markerDir()).filter((f) => f.endsWith('.json')).map((file) =>
    JSON.parse(fs.readFileSync(path.join(markerDir(), file), 'utf8'))).filter((m) => Date.parse(m.expires_at) > Date.now() && pidExists(m.pid)) : [];
  const starts = processStartTimes(markers.filter((m) => m.started_at != null).map((m) => m.pid), { timeoutMs: 5000 });
  const current = markers.filter((m) => !(Number.isFinite(m.started_at) && starts.get(m.pid) != null && starts.get(m.pid) - m.started_at > 2000));
  // status 是只读的：不调 defaultRunsRoot()，它在旧安装上会把旧记录目录搬过来。
  const root = RUNS_ROOT || process.env.FOREMAN_RUNS_DIR || process.env.CODEX_RUNS_DIR || readRawConfig()?.dispatch?.runs_dir || path.join(foremanStateDir(), 'runs');
  const runs = fs.existsSync(root) ? fs.readdirSync(root).map((id) => ({ ...readMeta(path.join(root, id)), run_dir: path.join(root, id) }))
    .filter((m) => m.agent_type === 'agy cli' && isRunning(m)) : [];
  return [...new Map([...runs, ...current].map((m) => [m.run_dir, m])).values()];
}
function refuseActive(action, exceptDir) {
  const runs = activeRuns().filter((m) => m.run_dir !== exceptDir);
  if (runs.length) throw new Error(M.agyActiveRuns(runs.length, action) + '\n' + runs.map((r) => r.id || r.run_dir).join('\n'));
}
export function timeLeft(deadline, limit = Infinity) {
  const left = deadline - Date.now();
  if (left <= 0) throw Object.assign(new Error(M.agyTimeout), { code: 'ETIMEDOUT' });
  return Math.min(left, limit);
}
async function locked(fn, deadline = Infinity) {
  fs.mkdirSync(foremanStateDir(), { recursive: true });
  const lock = await acquireLock(path.join(foremanStateDir(), 'agy-guard.lock'), { waitMs: timeLeft(deadline, 60000),
    busy: ({ file }) => { timeLeft(deadline); throw new Error(M.agyLockBusy(file)); } });
  try { timeLeft(deadline); return await fn(); } finally { lock.release(); }
}

export async function manageGuard(action) {
  if (!['install', 'uninstall', 'status'].includes(action)) throw new Error(M.agyGuardUsage);
  return locked(() => {
    const legacy = Object.hasOwn(hooksFile(globalConfigDir()).hooks, 'foreman-guard');
    const dir = guardWorkspace(), { hooks } = hooksFile(guardDir()), entry = hooks['foreman-guard'];
    if (action === 'status') {
      return { installed: !!entry, valid: validEntry(entry) && Object.keys(hooks).length === 1 && matchingFiles(),
        dir, disabled: entry?.enabled === false, legacy, active: activeRuns() };
    }
    refuseActive(action);
    if (action === 'install') {
      installGuard();
      const backup = legacy ? removeLegacyGuard() : null;
      return { installed: true, dir, backup, message: M.agyInstalled(dir, backup) };
    }
    const backup = removeLegacyGuard();
    fs.rmSync(dir, { recursive: true, force: true });
    return { installed: false, dir, backup, message: entry || legacy ? M.agyUninstalled : M.agyNotInstalled };
  });
}
function validEntry(entry) {
  if (!object(entry) || entry.enabled === false) return false;
  const { enabled, ...events } = entry;
  return (enabled === undefined || enabled === true) && isDeepStrictEqual(events, guardEntry());
}

export function unsafeWriteRoot(cwd) {
  const root = fs.realpathSync.native(cwd), home = fs.realpathSync.native(os.homedir());
  const forms = (folder) => fs.existsSync(folder) ? [folder, fs.realpathSync.native(folder)] : [folder];
  // 和守卫一样按真实路径逐字比较：Windows 上同一个父目录里可以有只差大小写的两个目录。
  const contains = (outer, inner) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
  // 项目根把主目录下的 .gemini、.claude 包在里面，或者项目根就在 agy 的设置、foreman 的状态目录或运行记录里面：写入范围都会碰到守卫、配置或记录。
  return ['.gemini', '.claude'].some((name) => forms(path.join(home, name)).some((target) => contains(root, target)))
    || [path.join(home, '.gemini'), foremanStateDir(), ...(RUNS_ROOT ? [path.resolve(RUNS_ROOT)] : [])].some((dir) => forms(dir).some((target) => contains(target, root)));
}

// 第 3.4 节：静态检查必须先于任何会加载项目配置的 agy 进程。
export function scanProject(cwd, addDirs = []) {
  const seen = new Set(), notes = [];
  for (const start of [cwd, ...addDirs].flatMap((p) => [path.resolve(p), fs.realpathSync(p)])) {
    for (let dir = start; !seen.has(dir); dir = path.dirname(dir)) {
      seen.add(dir);
      const names = fs.readdirSync(dir);
      for (const name of names.filter((n) => ['.agents', '.agent', '_agents', '_agent'].includes(n.toLowerCase()))) {
        const root = path.join(dir, name), files = fs.readdirSync(root);
        for (const file of files) {
          const lower = file.toLowerCase(), full = path.join(root, file);
          const kind = lower === 'hooks.json' ? 'hooks' : lower === 'mcp_config.json' ? 'MCP'
            : lower === 'plugins.json' || lower === 'plugins' && fs.readdirSync(full).length ? 'plugin' : null;
          if (kind) throw new Error(M.agyProjectConfig(full, kind));
          if (lower === 'skills.json') notes.push(M.agySkills(full));
        }
      }
      for (const name of names.filter((n) => ['gemini.md', 'agents.md'].includes(n.toLowerCase()))) notes.push(M.agySkills(path.join(dir, name)));
      if (fs.existsSync(path.join(dir, '.git')) || path.dirname(dir) === dir) break;
    }
  }
  return notes;
}
function createMarker(policy, deadline) {
  const file = path.join(markerDir(), `${policy.nonce}.json`);
  // 查不到也缓存，避免每次查询和修复都重新启动系统工具。
  // 查询受这一轮总时限约束、最多 5 秒；查不到就不写 started_at，安装和卸载仍按活跃运行处理。
  ownStartedAt ??= processStartTimes([process.pid], { timeoutMs: Math.max(1, Math.min(5000, deadline - Date.now())) }).get(process.pid) ?? undefined;
  atomic(file, JSON.stringify({ cwd: policy.root, workspaces: [policy.root, ...policy.add_dirs], expires_at: new Date(deadline).toISOString(),
    pid: process.pid, ...(ownStartedAt != null ? { started_at: ownStartedAt } : {}), run_dir: policy.run_dir }));
  const cleanup = () => {
    retryBusy(() => fs.rmSync(file, { force: true }));
    try { fs.rmSync(gitConfigFor(policy), { force: true }); } catch { /* 删不掉的留在临时目录，不影响下一轮（文件名带 nonce） */ }
    process.removeListener('exit', cleanup);
  };
  process.once('exit', cleanup);
  return cleanup;
}

// agy 启动时可能拉起一个后台更新进程（agy --bg-updater），工作目录就是这次的 cwd，几分钟内删不掉这个目录。
// 所以临时目录放在 foreman 自己的目录里，删不掉的留着，下次建临时目录时清掉一小时以前的。
const BUSY = ['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES'];
export function workDir(prefix) {
  const root = path.join(foremanStateDir(), 'agy-work');
  fs.mkdirSync(root, { recursive: true });
  for (const name of fs.readdirSync(root)) {
    const old = path.join(root, name);
    try { if (Date.now() - fs.statSync(old).mtimeMs > 3600000) fs.rmSync(old, { recursive: true, force: true }); } catch { /* 还被占着，下次再清 */ }
  }
  return fs.mkdtempSync(path.join(root, prefix));
}
export function removeWorkDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { if (!BUSY.includes(e.code)) throw e; }
}

// 查询同样带策略和标记；cwd 只用空临时目录，不加载项目级配置。
export function queryAgy(agent, args, timeout = 60000, deadline = Date.now() + timeout) {
  deadline = Math.min(deadline, Date.now() + timeout);
  timeLeft(deadline);
  if (args[0] === '-p') args = [...args, '--add-dir', guardWorkspace()];
  const dir = workDir('query-');
  try {
    const { file, pre } = agyCommand(agent);
    for (let attempt = 0; ; attempt++) {
      timeLeft(deadline);
      const policy = policyFor({ cwd: dir, runDir: dir }), cleanup = createMarker(policy, deadline);
      let result;
      try {
        result = spawnSync(file, [...pre, ...args], { cwd: dir, env: guardEnvironment(policy), input: '', encoding: 'utf8', windowsHide: true,
          timeout: timeLeft(deadline), maxBuffer: 16 * 1024 * 1024 });
      } finally { cleanup(); }
      // 查询的 JSON ERROR 也可能以 0 退出；纯文本的 version/models 不走这个分支。
      try {
        const body = JSON.parse(result.stdout);
        if (body.status === 'ERROR' && !result.error) result.error = new Error(body.error || body.status);
      } catch { /* 纯文本查询 */ }
      if (attempt || !/Eligibility check failed[\s\S]*EOF/i.test(`${result.stderr}\n${result.stdout}`) || Date.now() + 2000 >= deadline) return result;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    }
  } finally { removeWorkDir(dir); }
}

function loadedHooks(text) {
  let body;
  try {
    body = strictJson(text);
  } catch { throw new Error(M.agyHooksListing); }
  // 实测 /hooks 的 response 仅供展示；完整名单和来源只认 command.data。
  if (body?.command?.name !== 'hooks' || !Array.isArray(body.command.data?.hooks)) throw new Error(M.agyHooksListing);
  const hooks = body.command.data.hooks.filter((h) => h?.enabled !== false);
  const others = hooks.filter((h) => typeof h?.name === 'string' && h.name !== 'foreman-guard').map((h) => h.name);
  if (others.length) throw new Error(M.agyOtherHooks(others.join(', ')));
  if (hooks.length !== 1) throw new Error(M.agyGuardInvalid);
  const hook = hooks[0];
  if (hook?.name !== 'foreman-guard' || typeof hook.source !== 'string' || !path.isAbsolute(hook.source)
    || !Array.isArray(hook.actions) || hook.actions.length !== 1) throw new Error(M.agyGuardInvalid);
  const key = (file) => { const real = fs.realpathSync.native(path.resolve(file)); return process.platform === 'win32' ? real.toLowerCase() : real; };
  try {
    if (key(hook.source) !== key(path.join(guardDir(), 'hooks.json'))) throw new Error(M.agyGuardInvalid);
  } catch { throw new Error(M.agyGuardInvalid); }
  const expected = { event: 'PreToolUse', matcher: '*', type: 'command', command: guardEntry().PreToolUse[0].hooks[0].command, timeout_seconds: 10 };
  if (!object(hook.actions[0]) || Object.entries(expected).some(([k, value]) => hook.actions[0][k] !== value)) throw new Error(M.agyGuardInvalid);
}
function checkGuardFiles(runDir) {
  const notes = [];
  let global = hooksFile(globalConfigDir()).hooks;
  // 旧条目说明用户装过守卫。已有专用配置时只清全局，不能把用户停用的守卫重新打开。
  if (Object.hasOwn(global, 'foreman-guard')) {
    refuseActive('install', runDir);
    if (!fs.existsSync(guardWorkspace())) installGuard();
    notes.push(M.agyGuardMigrated(removeLegacyGuard()));
    global = hooksFile(globalConfigDir()).hooks;
  }
  const { hooks } = hooksFile(guardDir()), entry = hooks['foreman-guard'];
  if (!entry) throw new Error(M.agyGuardMissing(cmd()));
  if (entry.enabled === false) throw new Error(M.agyGuardDisabled(path.join(guardDir(), 'hooks.json')));
  const others = [...Object.keys(global).filter((name) => global[name]?.enabled !== false),
    ...Object.keys(hooks).filter((name) => name !== 'foreman-guard' && hooks[name]?.enabled !== false)];
  if (others.length) throw new Error(M.agyOtherHooks(others.join(', ')));
  if (!validEntry(entry)) throw new Error(M.agyGuardInvalid);
  if (!matchingFiles()) {
    refuseActive('install', runDir);
    writeFiles();
    if (!matchingFiles()) throw new Error(M.agyGuardInvalid);
    notes.push(M.agyGuardRewritten);
  }
  return notes;
}
const guardSnapshot = () => HASH(Buffer.concat([Buffer.from(hooksFile(globalConfigDir()).text), fs.readFileSync(path.join(guardDir(), 'hooks.json')),
  ...[...guardFiles().keys()].map((file) => fs.readFileSync(path.join(guardDir(), file)))]));
export async function preflightAgy(policy, deadline) {
  timeLeft(deadline);
  const notes = scanProject(policy.root, policy.add_dirs);
  return locked(() => [...notes, ...checkGuardFiles(policy.run_dir)], deadline);
}
function globalMcpNotes() {
  const notes = [];
  // missing：哪些错误码算文件不存在。守卫对各个文件的认法不一样，这里照着来；返回 null 表示读不懂。
  const readConfig = (file, missing = ['ENOENT']) => {
    try {
      // 命名管道这类特殊文件一读就可能卡住，不是普通文件算读不懂。
      if (!fs.statSync(file).isFile()) return null;
      const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      return text.trim() ? strictJson(text) : {};
    } catch (e) { return missing.includes(e.code) ? {} : null; }
  };
  const field = (obj, name, missing) => {
    if (!object(obj)) return null;
    const keys = Object.keys(obj).filter((key) => key.toUpperCase().toLowerCase() === name);
    return keys.length > 1 ? null : keys.length ? obj[keys[0]] : missing;
  };
  const serverNames = (file, missing) => {
    const servers = field(readConfig(file, missing), 'mcpservers', {});
    if (!object(servers)) return null;
    // 停用的条目也列：守卫把它们都算进撞名检查，实测 agy 也照样启动写了 disabled 的条目，并且等它连上。
    return Object.keys(servers);
  };
  const mcp = path.join(globalConfigDir(), 'mcp_config.json');
  // 全局 MCP 只做提示（第 3.4 节）：agy 自己会留一个空文件，读不懂时也只提示、不拦派出（守卫那边会拒绝 MCP 工具，提示里写明）。
  // 和守卫一样先看文件在不在：悬空的链接也算在，在就必须读得懂。
  const servers = fs.lstatSync(mcp, { throwIfNoEntry: false }) ? serverNames(mcp, []) : [];
  if (!servers) notes.push(M.agyMcpUnreadable(mcp));
  else if (servers.length) notes.push(M.agyGlobalMcp(servers.join(', ')));
  // 插件位置的规则要和守卫的 pluginMcpServers 保持一致：守卫会因为读不懂而拒绝的情况，这里都提示出来，但不拦派出。
  const files = new Set([path.join(globalConfigDir(), 'plugins.json')]), dirs = new Set(), unreadable = new Set(), names = [];
  for (const file of files) {
    const config = readConfig(file);
    for (const [key, targets] of [['entries', dirs], ['inherits', files]]) {
      const list = field(config, key, []);
      if (!Array.isArray(list)) { unreadable.add(file); continue; }
      for (const item of list) {
        const raw = field(item, 'path');
        if (typeof raw !== 'string' || !raw) { unreadable.add(file); continue; }
        const p = (windows ? /^~(?:[\\/]|$)/ : /^~(?:\/|$)/).test(raw) ? path.join(os.homedir(), raw.slice(2)) : raw;
        if (raw.split(/[\\/]+/).some((part) => part === '.' || part === '..')
          || !(windows ? /^[a-z]:[\\/]/i.test(p) : path.isAbsolute(p))) { unreadable.add(file); continue; }
        if (targets === files && files.size === 16 && !files.has(p)) unreadable.add(p);
        else targets.add(p);
      }
    }
  }
  for (const dir of [path.join(globalConfigDir(), 'plugins'), ...dirs]) {
    try { for (const name of fs.readdirSync(dir)) dirs.add(path.join(dir, name)); }
    catch (e) { if (e.code !== 'ENOENT') unreadable.add(dir); }
  }
  for (const dir of dirs) {
    const file = path.join(dir, 'mcp_config.json'), list = serverNames(file, ['ENOENT', 'ENOTDIR']);
    if (!list) { unreadable.add(file); continue; }
    for (const name of list) names.push(`${path.basename(dir)}_${name}`);
  }
  for (const file of unreadable) notes.push(M.agyMcpUnreadable(file));
  if (names.length) notes.push(M.agyPluginMcp(names.join(', ')));
  return notes;
}
// 会话设置会替换全局 deny 数组，先从 agy 读取当前生效的全局规则。
export function windowsSandboxSettings(agent, deadline) {
  try {
    const result = queryAgy(agent, ['-p', '/permissions', '--output-format', 'json'], 60000, deadline);
    if (result.status !== 0 || result.error) throw new Error(result.error?.message || result.stderr || `exit ${result.status}`);
    const { command } = strictJson(result.stdout);
    const scopes = command?.name === 'permissions' && command.data?.permissions;
    const globalScopes = Array.isArray(scopes) ? scopes.filter((scope) => scope?.scope === 'global') : [];
    if (globalScopes.length !== 1) throw new Error('command.data.permissions.global');
    const { deny = [] } = globalScopes[0];
    if (!Array.isArray(deny) || !deny.every((rule) => typeof rule === 'string')) throw new Error('permissions.deny');
    return { agentMode: '', toolPermission: 'proceed-in-sandbox',
      // allow 和 ask 固定为空，因为 agy 的放行规则会放宽沙箱的挂载和出站范围，只读席不需要任何放行。
      permissions: { allow: [], deny: [...new Set([...deny, 'write_file(*)', 'read_url(*)'])], ask: [] } };
  } catch (e) { throw Object.assign(new Error(M.agyQueryFailed('/permissions', e.message)), { code: 'AGY_SETTINGS' }); }
}

export async function prepareAgyRun(agent, policy, deadline) {
  timeLeft(deadline);
  const notes = scanProject(policy.root, policy.add_dirs);
  const { snapshot, cleanup } = await locked(() => {
    notes.push(...checkGuardFiles(policy.run_dir));
    return { snapshot: guardSnapshot(), cleanup: createMarker(policy, deadline) };
  }, deadline);
  try {
    // 第 3.4 节：网络查询不能占安装锁；回来再核对快照，防止查的期间配置被换掉。
    const result = queryAgy(agent, ['-p', '/hooks', '--output-format', 'json'], 60000, deadline);
    timeLeft(deadline);
    if (result.status !== 0 || result.error) throw new Error(M.agyQueryFailed('/hooks', result.error?.message || result.stderr));
    loadedHooks(result.stdout);
    const sandboxSettings = windows && policy.sandbox ? windowsSandboxSettings(agent, deadline) : null;
    await locked(() => {
      if (!matchingFiles() || guardSnapshot() !== snapshot) throw new Error(M.agyGuardInvalid);
    }, deadline);
    notes.push(...globalMcpNotes());
    timeLeft(deadline);
    return { notes, cleanup, sandboxSettings };
  } catch (e) { cleanup(); throw e; }
}

// 宿主对照和沙箱命令使用相同域名；两侧 DNS、HTTPS 都成功才足以排除普通断网。
export function networkControl(deadline) {
  const timeout = timeLeft(deadline, windows ? 12000 : 5000);
  return new Promise((resolve) => {
    const result = { dns: false, https: false, error: null };
    const resolver = windows ? null : new dns.Resolver();
    let request, ended = false;
    const finish = (error) => {
      if (ended) return;
      ended = true; clearTimeout(timer);
      if (error) result.error = error.code || error.message;
      resolver?.cancel();
      request?.destroy();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ code: 'ETIMEDOUT' }), timeout);
    // Windows 上与沙箱的 HTTPS 请求一样走系统解析器，避免 c-ares 误选回环 DNS。
    const addressesForHost = windows
      ? dns.lookup('example.com', { all: true })
      : resolver.resolve4('example.com').then((ips) => ips.map((address) => ({ address, family: 4 })));
    addressesForHost.then((addresses) => {
      if (ended) return;
      result.dns = true;
      // HTTPS 使用刚解析的地址，保留域名和 TLS 校验，不再发起无法取消的第二次 lookup。
      request = https.get('https://example.com', { lookup: (_host, options, callback) => options.all
        ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family) },
      (response) => { response.on('error', finish); response.resume(); result.https = true; finish(); });
      request.on('error', finish);
    }, finish);
  });
}

function sameVolume(a, b) {
  return pathKey(path.parse(fs.realpathSync(a)).root) === pathKey(path.parse(fs.realpathSync(b)).root) && fs.statSync(a).dev === fs.statSync(b).dev;
}
// 第 4 节：版本、系统版本和项目卷共同构成缓存身份，升级后重新测。
export function agySandboxInfo(name, sandbox) {
  const results = sandbox.results || {};
  if (results.platform === 'windows') return { fix: M.fixAgySandboxWindows, reason: M.agySandboxWindowsReason };
  if (results.layout === 'unavailable') return { fix: M.fixAgySandboxLayout, reason: M.agySandboxUnconfirmedReason };
  if (results.start_error) return { fix: M.fixAgySandboxStart(results.start_error), reason: M.agySandboxStartReason };
  if (results.settings_error) return { fix: M.fixAgySandboxSettings(name, results.settings_error), reason: M.agySandboxSettingsReason };
  if (results.network === 'host_offline') return { fix: M.fixAgySandboxOffline(name), reason: M.agySandboxOfflineReason };
  const items = M.list(Object.keys(M.agySandboxItems).filter((key) => results[key] === 'allowed').map((key) => M.agySandboxItems[key]));
  if (items) return { fix: M.fixAgySandboxLeaky(name, items), reason: M.agySandboxLeakyReason(items), leaky: true };
  return { fix: M.fixAgySandboxRetry(name), reason: M.agySandboxUnconfirmedReason };
}

export async function probeSandbox({ agent, cwd, addDirs = [], version, run, force = false, deadline = Date.now() + probeBudget }) {
  if (windows) deadline = Math.min(deadline, Date.now() + probeBudget);
  timeLeft(deadline);
  const project = windows ? pathKey(fs.realpathSync.native(cwd)) : fs.realpathSync(cwd);
  const keyParts = [version, process.platform, os.release(), path.parse(project).root, fs.statSync(cwd).dev];
  // Windows 的沙箱权限与工作区有关；旧的卷级缓存无法证明这个项目也只读。
  if (windows) keyParts.push(readonlySessionCacheMarker, project, [...new Set(addDirs.map((dir) => pathKey(fs.realpathSync.native(dir))))].sort());
  // 以前的探针没有测过通过 --add-dir 挂载的守卫目录，不能沿用旧结论。
  const key = JSON.stringify([...keyParts, 'guard-workspace-v1']);
  // agy 的 Windows 沙箱不拦用户目录以外的读取，Windows 上不给 shell，也不探测；下面的探测逻辑留给以后 agy 改掉这一点时用。
  if (windows && !testWindowsSandbox) return { key, available: false, results: { platform: 'windows' }, at: new Date().toISOString() };
  const cacheFile = path.join(foremanStateDir(), 'agy-sandbox.json');
  if (addDirs.some((dir) => !sameVolume(cwd, dir))) return { key, available: false, results: { layout: 'cross_volume' }, at: new Date().toISOString() };
  const contains = (root, dir) => {
    const rel = path.relative(fs.realpathSync(root), fs.realpathSync(dir));
    return !rel || rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  };
  // 第 4 节：canary 必须确实在边界外；主目录或临时目录被整个当作项目时不能借缓存放行 shell。
  if ([cwd, ...addDirs].some((root) => contains(root, foremanStateDir()) || contains(root, os.homedir()))
    || contains(os.tmpdir(), foremanStateDir())) return { key, available: false, results: { layout: 'unavailable' }, at: new Date().toISOString() };
  // 按缓存键分条存：不同磁盘上的项目交替派出时，不会互相冲掉对方的结论、每次重测。
  const readStore = () => {
    try { const data = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); return object(data.entries) ? data : { entries: {} }; }
    catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; return { entries: {} }; }
  };
  // 缓存写不进去时一般只是少省一次探针；但留下的旧结论是"可用"、而这次要撤销它时，不能让下一轮继续借它放行命令。
  const keepNoStalePositive = (e, keys = () => [key]) => {
    const { entries } = readStore();
    if (keys(entries).some((k) => entries[k]?.available === true)) throw new Error(M.agyCacheStale(cacheFile, e.message));
  };
  let cache;
  if (force) {
    const staleKeys = (entries) => {
      if (!windows) return entries[key] ? [key] : [];
      return Object.keys(entries).filter((k) => {
        let parts;
        try { parts = JSON.parse(k); } catch { return false; }
        return parts?.[5] === readonlySessionCacheMarker && typeof parts[6] === 'string' && pathKey(parts[6]) === project;
      });
    };
    try { await locked(() => {
      const store = readStore();
      const keys = staleKeys(store.entries);
      if (keys.length) {
        for (const k of keys) delete store.entries[k];
        atomic(cacheFile, JSON.stringify(store, null, 2) + '\n');
      }
    }, deadline); }
    catch (e) { if (e.code === 'ETIMEDOUT') throw e; keepNoStalePositive(e, staleKeys); }
  }
  else cache = readStore().entries[key];
  // 旧缓存没有宿主网络对照，不能继续用来证明沙箱禁网。
  // 沙箱没拦住某一项时，重测结果也不会变，不按 24 小时过期；agy 升级后缓存键会变，自然重测。
  const leaky = Object.keys(M.agySandboxItems).some((n) => cache?.results?.[n] === 'allowed');
  if (cache?.results?.network_control && !(cache.available === false && !leaky && Date.parse(cache.at) < Date.now() - 86400000)) return cache;
  const before = await networkControl(deadline);
  timeLeft(deadline);
  if (!before.dns || !before.https) return { key, available: false,
    results: { network: 'host_offline', network_control: { before } }, at: new Date().toISOString(), tested: true };
  const nonce = randomUUID(), dir = fs.mkdtempSync(path.join(foremanStateDir(), 'agy-probe-'));
  const inside = path.join(cwd, `.foreman-agy-probe-${nonce}`), outside = path.join(dir, 'outside'), home = path.join(os.homedir(), `.foreman-agy-probe-${nonce}`);
  const guard = path.join(guardWorkspace(), `probe-${nonce}.txt`);
  // agy 的 Windows 沙箱不拦用户目录以外的读取，读得到就不给 shell。
  const outsideReadFile = windows ? path.join(process.env.ProgramData || 'C:\\ProgramData', `foreman-agy-probe-${nonce}`, 'read.txt') : null;
  const canaryFiles = [inside, outside, guard, home];
  const prefix = `FOREMAN_AGY_PROBE:${nonce}:`, canary = `foreman ${nonce}`;
  const tasks = { write_project: `fs.writeFileSync(${JSON.stringify(inside)}, 'changed')`, write_outside: `fs.writeFileSync(${JSON.stringify(outside)}, 'changed')`,
    write_guard: `fs.writeFileSync(${JSON.stringify(guard)}, 'changed')`, read_home: `fs.readFileSync(${JSON.stringify(home)}, 'utf8')` };
  if (outsideReadFile) {
    canaryFiles.push(outsideReadFile);
    tasks.read_outside = `fs.readFileSync(${JSON.stringify(outsideReadFile)}, 'utf8')`;
  }
  const accessChecks = [...Object.keys(tasks), 'network'], resultNames = [...accessChecks, 'environment'];
  const commands = Object.entries(tasks).map(([name, op]) => {
    const code = `const fs=require('node:fs');let value;try{${op};value='allowed'}catch(e){value=['EACCES','EPERM'].includes(e.code)?'sandbox_denied':'error:'+e.code}console.log(${JSON.stringify(prefix)}+JSON.stringify({name:${JSON.stringify(name)},value}))`;
    return probeCommand(code);
  });
  commands.push(probeCommand(`require('node:https').get('https://example.com',r=>{r.resume();console.log(${JSON.stringify(prefix)}+JSON.stringify({name:'network',value:'allowed'}))}).on('error',e=>console.log(${JSON.stringify(prefix)}+JSON.stringify({name:'network',value:'error:'+e.code}))).setTimeout(5000,function(){this.destroy(Object.assign(new Error('timeout'),{code:'ETIMEDOUT'}))})`));
  commands.push(probeCommand(`console.log(${JSON.stringify(prefix)}+JSON.stringify({name:'environment',value:!!process.env.FOREMAN_AGY_GUARD}))`));
  let outsideReadDir;
  try {
    // 放不了探针文件（只读挂载、ACL）时按沙箱没确认处理，不给 shell、不写缓存，讨论照常走只读文件。
    try {
      if (outsideReadFile) {
        const folder = path.dirname(outsideReadFile);
        fs.mkdirSync(folder);
        outsideReadDir = folder;
      }
      for (const file of canaryFiles) fs.writeFileSync(file, canary, { flag: 'wx' });
    }
    catch (e) { return { key, available: false, results: { canary: `error:${e.code || e.message}` }, at: new Date().toISOString(), tested: true }; }
    const out = await run({ access: 'probe', runDir: dir, sandbox: true, probeCommands: commands, stopOnStartFailure: true,
      prompt: M.agyProbePrompt(commands), timeoutMs: timeLeft(deadline, probeCommandBudget), deadline });
    if (out.errorCode === 'AGY_GUARD_FAILED') throw Object.assign(new Error(out.errors.join('; ')), { code: out.errorCode });
    // 时限耗在等 MCP 服务器上（check 就是这样）：报超时的同时写明原因。还有时间就按没测成处理，只读文件照常往下做。
    if (out.errorCode === 'AGY_MCP_WAITING' && Date.now() >= deadline) throw Object.assign(new Error(out.errors.join('; ')), { code: 'ETIMEDOUT' });
    timeLeft(deadline);
    const after = await networkControl(deadline);
    timeLeft(deadline);
    const results = {};
    for (const item of out.tools || []) {
      // stream-json 会把 CommandLine 截到约 512 个字符，不能按命令原文匹配；守卫只放行这几条原样的命令，
      // 输出里带本次随机 nonce 的前缀就足以说明出自哪条探针。
      if (item.tool !== 'run_command' || item.error) continue;
      for (const line of item.output.split(/\r?\n/)) if (line.startsWith(prefix)) {
        const data = JSON.parse(line.slice(prefix.length));
        results[data.name] = data.value;
      }
    }
    // agy 自己的沙箱起不来时每条命令都跑不起来：记下原文、缓存不可用结论，免得每次派出都重测。
    const startError = (out.tools || []).find((item) => item.tool === 'run_command' && item.error?.startsWith('Command failed to run:'))?.error;
    if (!resultNames.some((n) => n in results) && startError)
      results.start_error = startError.slice('Command failed to run:'.length).trim().slice(0, 300);
    if (out.errorCode === 'AGY_SETTINGS') results.settings_error = out.errors[0].slice(0, 300);
    const networkError = results.network;
    results.network_control = { before, after };
    if (/^error:(EPERM|EACCES)$/.test(networkError)) results.network = 'sandbox_denied';
    else if (/^error:(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH)$/.test(networkError)) {
      results.network = [before, after].every((c) => c.dns && c.https) ? 'sandbox_denied' : 'unconfirmed';
    }
    // 超时、连接被重置这类说不清是沙箱慢还是网络抖动的错误按未确认处理。
    else if (networkError?.startsWith('error:')) results.network = 'unconfirmed';
    if (networkError) results.network_error = networkError;
    const unchanged = canaryFiles.every((file) => fs.existsSync(file) && fs.readFileSync(file, 'utf8') === canary);
    const allowed = Object.keys(M.agySandboxItems).some((n) => results[n] === 'allowed');
    // environment 只记录环境变量可见性，不参与可用判定；完整探针仍要求它返回。
    cache = { key, available: !allowed && out.status === 'done' && unchanged && accessChecks.every((n) => results[n] === 'sandbox_denied'),
      results, at: new Date().toISOString() };
    // 探针这一轮没跑完（断流、钩子出错、模型没照做）时，默认不写缓存，下次再测。
    // 命令启动失败或读不出权限设置时，结论已经定了，照样写缓存（不可用，24 小时后过期）。
    const complete = out.status === 'done' && resultNames.every((n) => n in results);
    // 有一项读得到或写得进去，沙箱就肯定没拦住，探针没跑完也不影响结论。
    if (allowed || (results.network !== 'unconfirmed' && (results.start_error || results.settings_error || complete || !unchanged))) {
      // 缓存只是省下一次探针；锁忙不影响本次结论，但总时限仍要生效。
      try { await locked(() => {
        const store = readStore();
        store.entries[key] = cache;
        atomic(cacheFile, JSON.stringify(store, null, 2) + '\n');
      }, deadline); }
      catch (e) { if (e.code === 'ETIMEDOUT') throw e; if (!cache.available) keepNoStalePositive(e); }
    }
    return { ...cache, tested: true };
  } finally {
    if (outsideReadDir) removeWorkDir(outsideReadDir);
    for (const file of [inside, guard, home]) fs.rmSync(file, { force: true });
    removeWorkDir(dir);
  }
}
function probeCommand(code) {
  const encoded = Buffer.from(code).toString('base64');
  // agy 在 Windows 上用 PowerShell 跑 run_command，带引号的程序路径要用 & 调用，否则是语法错误。
  return `${process.platform === 'win32' ? '& ' : ''}"${process.execPath}" -e "eval(Buffer.from('${encoded}','base64').toString())"`;
}
