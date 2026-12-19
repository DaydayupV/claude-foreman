import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { discussion, review } from './fixtures/reports.mjs';
export { MESSAGES } from '../foreman/skills/dispatch/scripts/messages.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BRIDGE = path.join(ROOT, 'foreman/skills/dispatch/scripts/cli.mjs');
// 临时目录一律用真实路径：macOS 的 /var 是 /private/var 的链接，Windows 上可能是 8.3 短名，而子进程报出的当前目录是真实路径。
// 经别名访问的行为由专门的用例自己建链接来测。
const TMP = fs.realpathSync.native(os.tmpdir());
for (const key of process.platform === 'win32' ? ['TEMP', 'TMP'] : ['TMPDIR']) process.env[key] = TMP;
// 起看板服务的测试不读这台机器上真实的桌面版对话列表（APPDATA、LOCALAPPDATA 下的 claude-code-sessions）：
// 有桌面版数据时星图只列桌面版里的对话，测试造的对话就都不见了
const NO_DESKTOP = fs.mkdtempSync(path.join(os.tmpdir(), 'foreman-no-desktop-'));
process.on('exit', () => fs.rmSync(NO_DESKTOP, { recursive: true, force: true }));
// 测试进程直接导入的脚本也用固定语言和隔离后的配置路径。
process.env.FOREMAN_CONFIG = path.join(NO_DESKTOP, 'config.json');
process.env.FOREMAN_LANG = 'zh';
export const boardEnv = (extra = {}) => ({ ...process.env, APPDATA: NO_DESKTOP, LOCALAPPDATA: NO_DESKTOP, XDG_CONFIG_HOME: NO_DESKTOP, ...extra });
export const CODEX = path.join(ROOT, 'tests/fake/codex.mjs');
export const OPENCODE = path.join(ROOT, 'tests/fake/opencode.mjs');
export const PI = path.join(ROOT, 'tests/fake/pi.mjs');
export const AGY = path.join(ROOT, 'tests/fake/agy.mjs');
export const CODEBUDDY = path.join(ROOT, 'tests/fake/codebuddy.mjs');
export const read = (file) => fs.readFileSync(file, 'utf8');
export const json = (file) => JSON.parse(read(file));
// 活动日志可能刚写了一部分，只读取以换行结束的完整记录。
export const lines = (file) => fs.existsSync(file) ? read(file).split('\n').slice(0, -1).filter(Boolean).map(JSON.parse) : [];
export function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
  return file;
}

// GitHub 的机器比开发机慢好几倍，默认的等待上限放宽到三倍；只影响卡住时多久才报失败，用例自己写的时限不变。
const PATIENCE = process.env.CI ? 3 : 1;

export async function poll(check, description, timeout = 12000 * PATIENCE) {
  const deadline = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await pause(25);
  } while (Date.now() < deadline);
  assert.fail(`等待超时：${description}`);
}

// 等子进程启动后再多等一会儿：用例接着记下的开始时间要晚于进程真正的启动时间，而系统时钟有粒度，虚拟机还会校时，
// 不等的话偶尔会早几毫秒，被产品判成进程号已经换了主人。
export async function spawned(child) {
  await once(child, 'spawn');
  await pause(100);
}

export async function stopBoard(h) {
  const file = path.join(h.runs, 'board.lock.json');
  if (!fs.existsSync(file)) return;
  const { pid } = json(file);
  process.kill(pid);
  await poll(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, '看板服务退出');
  fs.rmSync(file, { force: true });
}

const gitName = process.platform === 'win32' ? 'git.exe' : 'git';
const git = (process.env.PATH || '').split(path.delimiter)
  .map((dir) => path.join(dir.replace(/^"|"$/g, ''), gitName)).find(fs.existsSync);
assert.ok(git, '测试需要已有的 Git');

export const baseConfig = () => ({
  dispatch: { watch: { terminal: false, web: false }, timeout_min: 1, stall_min: 0, busy_ask_min: 0 },
  agents: { codex: { type: 'codex cli', bin: CODEX, model: 'fake-codex', max_parallel: 4 } },
  modules: { default: {
    run: { simple: 'claude code', normal: 'claude code', complex: [{ agent: 'codex', effort: 'max' }] },
    review: { simple: [{ agent: 'codex', effort: 'medium' }], normal: [{ agent: 'codex', effort: 'high' }], complex: [{ agent: 'codex', effort: 'max' }], seats: { ...DEFAULT_SEATS.review }, gap: { simple: false, normal: false, complex: true } },
    discuss: { simple: [{ agent: 'codex', effort: 'medium' }], normal: [{ agent: 'codex', effort: 'high' }], complex: [{ agent: 'codex', effort: 'max' }], seats: { ...DEFAULT_SEATS.discuss } },
    image: { generate: null, draw: null },
  } },
});

// 讨论和审查每一级默认的外部席位数（产品默认值见 references/config.md），测试里只在这里写。
export const DEFAULT_SEATS = { discuss: { simple: 2, normal: 4, complex: 8 }, review: { simple: 1, normal: 2, complex: 2 } };

export const apiAgent = (url) => ({
  type: 'api', base_url: url, api_key: 'synthetic-test-key', model: 'fake-api',
});
export const opencodeAgent = () => ({ type: 'opencode cli', bin: OPENCODE, model: 'fake/model' });
export const piAgent = () => ({ type: 'pi cli', bin: PI, model: 'fake/model' });
export const codebuddyAgent = () => ({ type: 'codebuddy cli', bin: CODEBUDDY, model: 'fake-1' });

export function sandbox(t, { config = true } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'foreman-test-'));
  const cwd = path.join(home, 'project');
  const userConfig = path.join(home, '.claude/foreman/config.json');
  const runs = path.join(home, '.claude/foreman/runs');
  fs.mkdirSync(cwd);
  fs.mkdirSync(path.join(home, '.codex'));
  // 只继承系统启动所需变量，PATH 不带 npm、真实 CLI 或用户脚本目录。
  const env = {};
  for (const key of ['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  Object.assign(env, {
    PATH: [path.dirname(git), process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32') : '/usr/bin:/bin'].join(path.delimiter),
    USERPROFILE: home, HOME: home, CODEX_HOME: path.join(home, '.codex'), APPDATA: home,
    LOCALAPPDATA: home, TMP: home, TEMP: home, TMPDIR: home,
    FOREMAN_LANG: 'zh', TZ: 'UTC', CLAUDE_CODE_SESSION_ID: 'test-session', NO_COLOR: '1', TERM: 'dumb',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'), GIT_TERMINAL_PROMPT: '0',
  });
  const active = new Set();
  const stop = (child) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { env, windowsHide: true });
    else { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
  };
  const start = (script, args = [], options = {}) => {
    const child = spawn(process.execPath, [script, ...args.map(String)], {
      cwd: options.cwd || cwd, env: { ...env, ...options.env }, windowsHide: true,
      detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', (s) => { stdout += s; });
    child.stderr.setEncoding('utf8').on('data', (s) => { stderr += s; });
    child.stdin.on('error', () => {});
    let expired = false;
    const timer = setTimeout(() => { expired = true; stop(child); }, options.timeout || 20000 * PATIENCE);
    const done = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        active.delete(handle);
        if (expired) reject(new Error(`子进程超时：${args.join(' ')}\n${stderr}`));
        else resolve({ code, signal, stdout, stderr });
      });
    });
    const handle = { child, done, stop: () => stop(child), get stdout() { return stdout; }, get stderr() { return stderr; } };
    active.add(handle);
    done.catch(() => {});
    // keepStdin：输入一直开着，测试之后再按键（配合 FOREMAN_TEST_KEYS）
    if (!options.keepStdin) child.stdin.end(options.input ?? '合成测试任务');
    return handle;
  };
  const h = {
    home, cwd, userConfig, runs, env, start,
    config(value = baseConfig()) { write(userConfig, value); return value; },
    write(rel, value) { return write(path.join(cwd, rel), value); },
    startBridge(args, options) { return start(BRIDGE, args, options); },
    bridge(args, options) { return start(BRIDGE, args, options).done; },
    hook(name, input = { cwd }, options = {}) {
      return start(path.join(ROOT, 'foreman/hooks', name), [], { ...options, input: JSON.stringify(input) }).done;
    },
    scenario(value = {}, name = 'scenario') {
      const file = path.join(home, `${name}.json`), capture = path.join(home, `${name}.calls.jsonl`);
      write(file, { capture, ...value });
      return { file, capture, env: { FAKE_SCENARIO: file }, calls: () => lines(capture) };
    },
    git(args) {
      const r = spawnSync(git, args, { cwd, env, encoding: 'utf8', windowsHide: true });
      assert.equal(r.status, 0, r.stderr || r.error?.message);
      return r.stdout.trim();
    },
    initGit() {
      h.git(['init', '--quiet']);
      h.git(['config', 'user.name', 'Synthetic Test']);
      h.git(['config', 'user.email', 'test@example.invalid']);
      h.git(['config', 'core.autocrlf', 'false']);
      h.write('source.txt', 'before\n');
      h.git(['add', '.']);
      h.git(['commit', '--quiet', '-m', 'synthetic baseline']);
      return h.git(['rev-parse', 'HEAD']);
    },
    records() {
      if (!fs.existsSync(h.runs)) return [];
      return fs.readdirSync(h.runs).flatMap((id) => {
        const file = path.join(h.runs, id, 'meta.json');
        if (!fs.existsSync(file)) return [];
        try { return [json(file)]; } catch (e) { if (e instanceof SyntaxError) return []; throw e; }
      });
    },
    async running(predicate = () => true) {
      return poll(() => h.records().find((m) => m.status === 'running' && predicate(m)), '任务登记');
    },
    events(id) { return lines(path.join(h.runs, id, 'events.jsonl')); },
    result(id) { return json(path.join(h.runs, id, 'result.json')); },
  };
  const scenario = h.scenario();
  env.FAKE_SCENARIO = scenario.file;
  h.calls = scenario.calls;
  if (config) h.config();
  t.after(async () => {
    const children = [...active];
    for (const handle of children) handle.stop();
    await Promise.allSettled(children.map((handle) => handle.done));
    assert.equal(path.dirname(home), path.resolve(os.tmpdir()));
    assert.ok(path.basename(home).startsWith('foreman-test-'));
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 15, retryDelay: 100 });
  });
  return h;
}

// 旧用例仍验证外部席的行为；只在这里补齐新协议要求的计划和报告。
export function plannedArgs(h, values) {
  const args = values.map(String), cmd = args[0];
  if (!['discuss', 'review', 'resume'].includes(cmd)) return args;
  const opt = (name) => { const i = args.lastIndexOf(`--${name}`); return i < 0 ? null : args[i + 1]; };
  const call = (command) => {
    const r = spawnSync(process.execPath, [BRIDGE, ...command], { cwd: h.cwd, env: h.env, encoding: 'utf8', windowsHide: true, timeout: 20000 });
    return r.status === 0 ? JSON.parse(r.stdout) : null;
  };
  let failedSubmit;
  const submit = (plan) => {
    const file = write(path.join(h.home, `host-${plan.module}.json`), plan.module === 'discuss' ? discussion : review);
    const command = ['submit', '--plan', plan.plan_id, '--report', file];
    if (!call(command)) failedSubmit = command;
  };
  let plan;
  if (cmd === 'resume') {
    const records = h.records(), id = opt('run') === 'last' ? records.map((m) => m.id).sort().at(-1) : opt('run');
    const parent = records.find((m) => m.id === id);
    if (!parent?.plan || parent.participant === 'host') return args;
    const file = path.join(h.runs, 'plans', `${parent.plan}.json`);
    if (!fs.existsSync(file)) return args;
    plan = json(file);
    let done = 0;
    for (let m = parent; m; m = records.find((r) => r.id === m.parent)) if (m.status === 'done') done++;
    const max = json(h.userConfig).dispatch?.discuss_max_rounds ?? 2;
    if (plan.host && plan.module === 'discuss' && done + 1 <= max) {
      while (!failedSubmit && h.records().filter((m) => m.plan === plan.plan_id && m.participant === 'host').length < done + 1) submit(plan);
      args[args.lastIndexOf('--run') + 1] = id;
    }
    return failedSubmit || args;
  }
  if (opt('plan')) {
    const file = path.join(h.runs, 'plans', `${opt('plan')}.json`);
    if (!fs.existsSync(file)) return args;
    plan = json(file);
  }
  else {
    if (!opt('level')) return args;
    const configArgs = ['config', '--cwd', opt('cwd') || h.cwd];
    const url = (name) => pathToFileURL(path.join(ROOT, 'foreman/skills/dispatch/scripts', name)).href;
    const script = `import { loadConfig } from ${JSON.stringify(url('config.mjs'))}; import { adapters } from ${JSON.stringify(url('adapters/index.mjs'))}; console.log(JSON.stringify(loadConfig(process.argv[1], adapters)));`;
    const loaded = spawnSync(process.execPath, ['--input-type=module', '-e', script, opt('cwd') || h.cwd], { cwd: h.cwd, env: h.env, encoding: 'utf8', windowsHide: true, timeout: 20000 });
    if (loaded.status !== 0) return configArgs;
    const cfg = JSON.parse(loaded.stdout), entry = cfg.modules[cmd][opt('level')], candidates = Array.isArray(entry) ? entry : typeof entry === 'object' && entry ? [entry] : [];
    const required = candidates.filter((item) => item.required);
    const agent = opt('agent') || (required.length === 1 ? required[0].agent : candidates.length === 1 ? candidates[0].agent : null);
    if (!agent) return args;
    const planArgs = ['plan', '--cwd', opt('cwd') || h.cwd, '--module', cmd, '--cell', opt('level'), '--group', opt('group') || `test-plan-${h.nextPlan = (h.nextPlan || 0) + 1}`, '--seat', agent];
    const material = new Set(['target', 'file', 'base', 'commit', 'uncommitted']);
    const launch = [cmd];
    for (let i = 1; i < args.length; i++) {
      const key = args[i].slice(2), flag = ['uncommitted', 'no-snapshot'].includes(key), value = flag ? [] : [args[i + 1]];
      if (cmd === 'review' && material.has(key)) planArgs.push(args[i], ...value);
      else if (!['cwd', 'level', 'group', 'agent'].includes(key)) launch.push(args[i], ...value);
      if (!flag) i++;
    }
    plan = call(planArgs);
    if (!plan) return planArgs;
    args.splice(0, args.length, ...launch, '--plan', plan.plan_id, '--seat', '1');
  }
  if (plan.host && !h.records().some((m) => m.plan === plan.plan_id && m.participant === 'host')) submit(plan);
  return failedSubmit || args;
}

export function plannedSandbox(t, options) {
  const h = sandbox(t, options), bridge = h.bridge, startBridge = h.startBridge;
  h.bridge = (args, opts) => bridge(plannedArgs(h, args), opts);
  h.startBridge = (args, opts) => startBridge(plannedArgs(h, args), opts);
  return h;
}

export const hostArgs = (h, plan) => ['submit', '--plan', plan.plan_id, '--report',
  write(path.join(h.home, `host-${plan.module}.json`), plan.module === 'discuss' ? discussion : review)];

export function output(r, code = 0) {
  assert.equal(r.code, code, `stdout: ${r.stdout}\nstderr: ${r.stderr}`);
  return JSON.parse(r.stdout);
}
export function failed(r, message) {
  assert.equal(r.code, 2, r.stdout + r.stderr);
  assert.ok(r.stderr.includes(message), r.stderr);
  assert.equal(r.stdout, '');
}
export function normalize(text, replacements = {}) {
  let result = text.replace(/\r\n/g, '\n').replaceAll('\\', '/');
  for (const [from, to] of Object.entries(replacements).sort(([a], [b]) => b.length - a.length)) {
    result = result.replaceAll(from.replaceAll('\\', '/'), to);
  }
  return result;
}
export function expected(name, actual, replacements = {}) {
  assert.equal(normalize(actual, replacements), read(path.join(ROOT, 'tests/expected', name)).replace(/\r\n/g, '\n'));
}
export const taskArgs = (h, mode = 'run', extra = []) => [mode, '--cwd', h.cwd, '--level', 'complex', '--brief', '-', ...extra];

// 用测试进程自己的进程号假装调度进程还在运行时，开始时间不能早于测试进程启动：脚本核对进程启动时间，晚于任务开始的进程算作复用了进程号。
export const liveStart = (ms) => new Date(Math.max(ms, Math.ceil(performance.timeOrigin))).toISOString();

export function seedRun(h, id, meta = {}, result = null, events = []) {
  const dir = path.join(h.runs, id);
  const ago = Date.now() - 60000;
  const start = meta.status === 'running' && meta.pid === process.pid ? liveStart(ago) : new Date(ago).toISOString();
  write(path.join(dir, 'meta.json'), {
    id, mode: 'run', kind: 'exec', cwd: h.cwd, title: '合成任务', agent: 'codex', agent_type: 'codex cli',
    model: 'fake-codex', level: 'complex', effort: 'high', status: 'done', pid: 0,
    group: null, track: [], scope: [], parent: null, session_id: 'synthetic-session',
    started_at: start, ended_at: start, claude_session: 'test-session', ...meta,
  });
  if (result) write(path.join(dir, 'result.json'), result);
  write(path.join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return dir;
}
