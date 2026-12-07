// Codex CLI：参数、进程事件、会话用量、生成图片和环境检查。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { SCHEMA, DISCUSS_SCHEMA, REVIEW_SCHEMA } from '../config.mjs';
import { newRunDir } from '../records.mjs';
import { execute, eventWriter, imageScanner, watchCancellation, spawnCli, validateSchema } from '../runner.mjs';
import { readImageCalls, missingReferences, readViewedImages } from '../image-calls.mjs';
import { M, die, isObject, binCommand, pathCommand, npmEntry, killTree, isReconnect, readAttachments, readImages, focusFiles, closestMatches, pathKey, notice } from '../util.mjs';

const capabilities = { modes: ['run', 'review', 'discuss'], isolation: 'os', reads_code: true, reads_images: true, native_schema: true, native_review: true, images: true, resume: true, command_start_events: true };

// 模型、推理强度、沙箱、审批这几项 exec / resume / review 都接受 -m 和 -c。
function codexOptions(agent, { model, effort, mode, webSearch }) {
  const args = [];
  if (model) args.push('-m', model);
  if (effort != null) args.push('-c', `model_reasoning_effort="${effort}"`);
  // Windows SSH 的只读策略不依赖桌面转发能否启用。
  const fallback = mode === 'review' || mode === 'discuss' ? 'read-only' : null;
  const sshPolicy = windowsSsh() && !agent.sandbox?.[mode] ? codexConfigValue('sandbox_mode') || fallback : null;
  const policy = agent.sandbox?.[mode] || (sshPolicy === 'read-only' ? sshPolicy : null);
  if (policy) args.push('-c', `sandbox_mode="${policy}"`);
  args.push('-c', `approval_policy="${agent.approval ?? 'never'}"`);
  if ((mode === 'discuss' || mode === 'run') && webSearch === null) args.push('-c', 'web_search="live"');
  return args;
}

function codexCommand(agent) {
  if (process.env.CODEX_BIN || agent?.bin) return binCommand(process.env.CODEX_BIN || agent.bin);
  if (process.platform !== 'win32') return pathCommand('codex');
  // Windows 的 npm 包装不能直接 spawn，改用包内入口，避开 shell 引号问题。
  return binCommand(npmEntry('@openai', 'codex', 'bin', 'codex.js') || 'codex.exe');
}

// 读 Codex 的 config.toml 里的一个字符串值：不给表名时只看第一个 [表] 之前的顶层键。读不到返回 null。
function codexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

function codexConfigValue(key, table = null) {
  const file = path.join(codexHome(), 'config.toml');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const escaped = table == null ? null : table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const part = escaped == null ? text.split(/^\s*\[/m)[0] : (text.split(new RegExp(`^\\s*\\[${escaped}\\]\\s*(?:#.*)?$`, 'm'))[1] || '').split(/^\s*\[/m)[0];
  return new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm').exec(part)?.[1] || null;
}

// 用于 check 提示：识别 ChatGPT 登录且 provider 未显式指定 CODEX_API_KEY 的情况，不修改环境变量。
function codexUsesChatgptAuth() {
  const provider = codexConfigValue('model_provider');
  if (provider) {
    const envKey = codexConfigValue('env_key', `model_providers.${provider}`);
    if (envKey && envKey.toUpperCase() === 'CODEX_API_KEY') return false;
  }
  try {
    const auth = JSON.parse(fs.readFileSync(path.join(codexHome(), 'auth.json'), 'utf8'));
    if (auth?.auth_mode === 'chatgpt') return true;
    if (auth?.tokens?.access_token && !auth?.OPENAI_API_KEY) return true;
  } catch { /* 没有 auth.json 或读不到，不给提示 */ }
  return false;
}

function hasEnvCodexApiKey() {
  return Object.keys(process.env).some((k) => k.toUpperCase() === 'CODEX_API_KEY' && process.env[k]);
}

const CODEX_AUTH_ERROR = /\b(?:401\s+Unauthorized|status(?:\s+code)?(?:\s*:\s*|\s+)401|auth error:\s*401)\b|invalid_api_key|incorrect api key|authentication_error|认证失败|未加载所选\s*ChatGPT\s*账号|not logged in|token.?expired/i;

function windowsSsh() {
  return process.platform === 'win32' && (process.env.SSH_CONNECTION || process.env.SSH_CLIENT);
}

let signedInDesktop;
function useDesktopRelay() {
  if (!windowsSsh() || process.env.FOREMAN_WINDOWS_SSH_DESKTOP_RELAY !== '1') return false;
  if (signedInDesktop === undefined) {
    const quser = path.join(process.env.SystemRoot, 'System32', 'quser.exe');
    signedInDesktop = spawnSync(quser, [os.userInfo().username], {
      windowsHide: true, stdio: 'ignore', timeout: 2000,
    }).status === 0;
  }
  return signedInDesktop;
}

// 这类任务要不要走桌面转发，check 和实际派发共用。哪里都没写沙箱时，讨论和审查按只读算。
function relayed(agent, mode) {
  if (!useDesktopRelay()) return false;
  const fallback = mode === 'review' || mode === 'discuss' ? 'read-only' : null;
  return (agent.sandbox?.[mode] || codexConfigValue('sandbox_mode') || fallback) === 'read-only';
}

// SSH 服务会话里 Windows 的只读沙箱起不了命令（0xC0000142），只读任务转到同一用户已登录的桌面会话运行。
function commandForSandbox(agent, mode) {
  const command = codexCommand(agent);
  if (mode !== 'read-only' || !useDesktopRelay()) return command;
  const script = fileURLToPath(new URL('./codex-ssh-readonly.mjs', import.meta.url));
  return { file: process.execPath, pre: [script, JSON.stringify(command)] };
}

const codexConfigFile = () => path.join(codexHome(), 'config.toml');

function codexWebSearch() {
  let text;
  try { text = fs.readFileSync(codexConfigFile(), 'utf8'); } catch { return null; }
  // 跳过注释和字符串里的示例，只认赋值前的完整键。任何一处明确禁用都优先。
  const tokens = /#[^\r\n]*|"""(?:\\[\s\S]|[^"\\]|"{1,2}(?!"))*"{3,5}|'''(?:[^']|'{1,2}(?!'))*'{3,5}|"(?:\\.|[^"\\\r\n])*"|'[^'\r\n]*'|[\w-]+/g;
  let result = null;
  for (const { 0: key, index } of text.matchAll(tokens)) {
    if (!['web_search', '"web_search"', "'web_search'"].includes(key)) continue;
    const rest = text.slice(index + key.length);
    if (!/^[ \t]*=/.test(rest)) continue;
    if (/^[ \t]*=[ \t]*(?:false|"disabled"|'disabled'|"""(?:\r?\n)?disabled"""|'''(?:\r?\n)?disabled''')[ \t]*(?:[#\r\n,}]|$)/.test(rest)) return 'disabled';
    result = 'set';
  }
  return result;
}

// 续接的 -c 会覆盖整个数组，先读出用户配的可写目录；不解析 profile。
// 没配这一项返回空数组；配了但读不懂返回 null，调用方这时不能再用 -c 覆盖它。
function codexWritableRoots() {
  let text;
  try { text = fs.readFileSync(codexConfigFile(), 'utf8'); }
  catch (e) { return e.code === 'ENOENT' ? [] : null; }
  const name = (word) => `(?:${word}|"${word}"|'${word}')`;
  const table = name('sandbox_workspace_write'), key = name('writable_roots');
  // 顶层的点号键写法（sandbox_workspace_write.writable_roots = …），或者 [sandbox_workspace_write] 表里的键。
  const top = text.split(/^\s*\[/m)[0];
  const dotted = new RegExp(`^[ \\t]*${table}[ \\t]*\\.[ \\t]*(?=${key}[ \\t]*=)`, 'm').exec(top);
  const header = new RegExp(`^[ \\t]*\\[[ \\t]*${table}[ \\t]*\\][ \\t]*(?:#.*)?$`, 'm').exec(text);
  const part = dotted ? top.slice(dotted.index + dotted[0].length)
    : header ? text.slice(header.index + header[0].length).split(/^\s*\[/m)[0] : null;
  const assign = part && new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*`, 'm').exec(part);
  if (!assign) return [];
  let rest = part.slice(assign.index + assign[0].length);
  if (rest[0] !== '[') return null;
  rest = rest.slice(1);
  const trim = (s) => s.replace(/^(?:\s+|#[^\n]*(?:\n|$))*/, '');
  const roots = [];
  try {
    for (;;) {
      rest = trim(rest);
      if (rest[0] === ']') return roots;
      if (rest.startsWith('"""') || rest.startsWith("'''")) return null;
      const token = /^(?:"(?:\\.|[^"\\\r\n])*"|'[^'\r\n]*')/.exec(rest)?.[0];
      if (!token) return null;
      // TOML 的八位 Unicode 转义先转成 JSON 可读的字符串片段，转义过的反斜杠保持原样。
      roots.push(token[0] === "'" ? token.slice(1, -1) : JSON.parse(token.replace(/\\(?:U([\da-fA-F]{8})|.)/g,
        (escape, point) => point ? JSON.stringify(String.fromCodePoint(parseInt(point, 16))).slice(1, -1) : escape)));
      rest = trim(rest.slice(token.length));
      if (rest[0] === ']') return roots;
      if (rest[0] !== ',') return null;
      rest = rest.slice(1);
    }
  } catch { return null; }
}

// 没配置模型时从 Codex 的配置读出实际模型名，只用于显示，让用户知道用的是哪个模型。
const codexConfigModel = () => codexConfigValue('model');

function readonlyLevel(agent, kind) {
  // 只按这次实际生效的沙箱分级，未声明时不能假定 Codex 会启用只读沙箱。
  return (agent.sandbox?.[kind] || codexConfigValue('sandbox_mode')) === 'read-only' ? 'sandbox' : 'audited';
}

// Codex 的沙箱启动不了命令时的报错（Windows 沙箱设置坏了最常见）。沙箱坏了时命令根本没跑起来，输出只有这条报错，
// 所以只认失败命令输出的第一行、报错写在行首：命令打印出的文件内容（这份源码、文档、测试）里出现这些字样不算。
// 进程起不来（Failed to create unified exec process）要原因提到沙箱才算，命令行太长之类的原因换个写法重试就行。
const SANDBOX_ERROR = /^(?:error:\s*)?(?:windows sandbox failed|helper_unknown_error|setup refresh had errors|sandbox (?:setup )?(?:failed|error)|failed to create unified exec process:.*(?:sandbox|helper_unknown_error|setup refresh))/i;
const SANDBOX_MARK = 'foreman-sandbox-ok';

// 用 codex sandbox 跑一条输出标记的命令，不调用模型。ok 为 null 表示这个版本的 Codex 没法这样探测。
function probeSandbox(agent, mode, cwd, extra = [], relay = false) {
  const { file, pre } = commandForSandbox(agent, relay ? mode : null);
  const ssh = windowsSsh();
  const command = ssh
    ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', 'Get-Location -ErrorAction Stop | Out-Null; Write-Output ' + SANDBOX_MARK]
    : process.platform === 'win32' ? ['cmd', '/c', 'echo', SANDBOX_MARK] : ['echo', SANDBOX_MARK];
  const r = spawnSync(file, [...pre, 'sandbox', ...extra, '-c', `sandbox_mode="${mode}"`, '--', ...command],
    { encoding: 'utf8', windowsHide: true, timeout: 60000, cwd: ssh ? cwd : os.tmpdir() });
  if (r.status === 0 && (r.stdout || '').includes(SANDBOX_MARK)) return { ok: true, error: null };
  const error = r.error?.message || (r.stderr || '').trim().split(/\r?\n/).pop() || `exit ${r.status}`;
  return { ok: /unrecognized subcommand|unexpected argument|invalid value/i.test(error) ? null : false, error };
}

// 这个协作方在各类任务里实际用的沙箱：foreman 配置里写了就用它，否则用 Codex 自己的 sandbox_mode。
// danger-full-access 不进沙箱，不用探测；都没写时按只读探测，沙箱本身坏了任何模式都起不来。
function checkSandbox(agent, modes, cwd) {
  const configured = codexConfigValue('sandbox_mode');
  const byMode = new Map();
  for (const mode of modes) {
    const value = agent.sandbox?.[mode] || configured || null;
    if (value === 'danger-full-access') continue;
    const key = JSON.stringify([value || 'read-only', relayed(agent, mode)]);
    byMode.set(key, [...(byMode.get(key) || []), mode]);
  }
  if (!byMode.size) return null;
  const checked = [...byMode].map(([key, used_in]) => {
    const [mode, relay] = JSON.parse(key);
    return { mode, used_in, ...probeSandbox(agent, mode, cwd, [], relay) };
  });
  const windows = process.platform === 'win32' ? codexConfigValue('sandbox', 'windows') : null;
  // Windows 默认的 elevated 沙箱要先以管理员身份完成设置，坏了的时候 unelevated 往往还能用，顺带试一下。
  const unelevated = process.platform === 'win32' && windows !== 'unelevated' && checked.some((c) => c.ok === false)
    ? probeSandbox(agent, checked.find((c) => c.ok === false).mode, cwd, ['-c', 'windows.sandbox="unelevated"'],
      checked.find((c) => c.ok === false).used_in.some((m) => relayed(agent, m))).ok : null;
  return { checked, windows_sandbox: windows, unelevated_ok: unelevated };
}

// Codex 内置 image_gen 出的图存在 <CODEX_HOME>/generated_images/<会话 id>/ 下，按生成先后返回完整路径。
function generatedImages(sessionId) {
  if (!sessionId) return [];
  const dir = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'generated_images', sessionId);
  try {
    return fs.readdirSync(dir).map((f) => path.join(dir, f))
      .map((file) => [file, fs.statSync(file).mtimeMs]).sort((a, b) => a[1] - b[1]).map(([file]) => file);
  } catch { return []; }
}

// 出图参数和参考图告警属于 Codex 会话格式，由适配器统一提供。
const images = {
  list: generatedImages,
  calls({ sessionId, startedAt, prompt }) {
    const file = sessionFile(sessionId, startedAt);
    const calls = file ? readImageCalls(file, startedAt - 2000) : [];
    const warnings = /referenced_image_paths["'`]?\s*(?::|=|设为|改为|传入|为|set to|to)?\s*\[\s*["'`]/i.test(prompt) && missingReferences(calls) ? [M.imageRefsMissing] : [];
    return { calls, warnings };
  },
};

function runCodex({ agent, args, cwd, prompt, runDir, timeoutMin, stallMin, sessionId, onSession }) {
  return new Promise((resolve) => {
    const sandbox = args.find((arg) => arg.startsWith('sandbox_mode="'));
    const enforced = sandbox ? sandbox === 'sandbox_mode="read-only"' : codexConfigValue('sandbox_mode') === 'read-only';
    const { file, pre } = commandForSandbox(agent, args.includes('sandbox_mode="read-only"') ? 'read-only' : null);
    // 追加写：开工前 runner 已经记下了拍快照的事件，不能清掉
    const events = fs.createWriteStream(path.join(runDir, 'events.jsonl'), { flags: 'a' });
    const errLog = fs.createWriteStream(path.join(runDir, 'stderr.log'));
    const event = eventWriter(runDir, events);
    const out = { code: null, sessionId: null, usage: null, errors: [], warnings: [], notes: [], sandboxError: null, fileChanges: new Set(), images: [], imageCalls: [], viewedImages: [], quotaExhausted: false, authFailed: false, timedOut: false, stalled: false, cancelled: false, commands: 0, messages: [], questions: [] };
    const startedAt = Date.now();
    let initializationFailures = 0;
    const runningCommands = new Set();
    let lastEventAt = Date.now();
    const scanner = imageScanner({ images, previousSessionId: sessionId, emit: (ev) => { lastEventAt = Date.now(); event(ev); } });
    let viewedFile = sessionId && sessionFile(sessionId, startedAt), viewedCount = 0;
    const viewedState = { offset: 0 };
    const usageState = { offset: 0, buffer: '', decoder: new TextDecoder('utf-8'), responses: new Set() };
    if (viewedFile) {
      try { usageState.offset = viewedState.offset = fs.statSync(viewedFile).size; } catch { /* 会话文件暂时读不到，稍后再扫 */ }
    }
    const child = spawnCli(file, [...pre, ...args], {
      cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32',
    }, {
      busy: () => runningCommands.size > 0,
      onInput: (line, min) => {
        out.needsInput = true;
        out.questions.push({ source: 'input_prompt', question: line });
        out.errors.push(M.inputWaitDetected(min, line));
      },
    });

    const onSignal = () => { killTree(child.pid); process.exit(130); };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    let buf = '';
    const handle = (line) => {
      let ev;
      try { ev = JSON.parse(line); } catch { return null; }
      lastEventAt = Date.now();
      // 只认写完的改动：沙箱挡下的补丁也会有 file_change 事件，状态是 failed。
      if (ev.type === 'item.completed' && ev.item?.type === 'file_change' && ev.item.status !== 'failed') {
        for (const change of ev.item.changes || []) out.fileChanges.add(change.path);
      }
      if (ev.item?.type === 'command_execution') {
        if (ev.type === 'item.started') runningCommands.add(ev.item.id);
        else if (ev.type === 'item.completed') runningCommands.delete(ev.item.id);
      }
      if (ev.type === 'thread.started') { out.sessionId = ev.thread_id; onSession?.(ev.thread_id); }
      else if (ev.type === 'turn.completed') out.usage = ev.usage;
      else if (ev.type === 'turn.failed') {
        const msg = ev.error?.message || JSON.stringify(ev);
        if (CODEX_AUTH_ERROR.test(msg)) out.authFailed = true;
        out.errors.push(msg);
      }
      else if (ev.type === 'error') {
        const msg = ev.message || JSON.stringify(ev);
        if (!isReconnect(ev.message) && CODEX_AUTH_ERROR.test(msg)) out.authFailed = true;
        (isReconnect(ev.message) ? out.warnings : out.errors).push(msg);
      }
      else if (ev.type === 'item.completed' && ev.item?.type === 'error') out.warnings.push(ev.item.message);
      else if (ev.type === 'item.completed' && ev.item?.type === 'command_execution') {
        out.commands++;
        if (process.platform === 'win32' && enforced && (ev.item.exit_code >>> 0) === 0xC0000142) {
          initializationFailures++;
          out.sandboxError ||= '0xC0000142 (STATUS_DLL_INIT_FAILED)';
        }
        const first = String(ev.item.aggregated_output || '').trim().split(/\r?\n/, 1)[0];
        if (ev.item.exit_code !== 0 && SANDBOX_ERROR.test(first) && !out.sandboxError) out.sandboxError = first.slice(0, 300);
      }
      else if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') out.messages.push(ev.item.text || '');
      return ev;
    };
    // 每个事件记下收到的时间，watch 回放时也能显示时间线
    const record = (line) => {
      const ev = handle(line);
      if (ev) {
        // 最后一份请求用量可能还没轮到定时扫描，先写分段再写整轮总量。
        if (ev.type === 'turn.completed') scanImages(true);
        event(ev);
      }
      else events.write(`${line}\n`);
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { record(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.pipe(errLog);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c) => {
      const text = (out.stderrTail || '') + c;
      if (/usage limit|quota/i.test(text)) out.quotaExhausted = true;
      out.stderrTail = text.slice(-4000);
    });
    createInterface({ input: child.stderr }).on('line', (line) => {
      if (!isReconnect(line) && CODEX_AUTH_ERROR.test(line)) out.authFailed = true;
    });

    const timer = setTimeout(() => { out.timedOut = true; killTree(child.pid); }, timeoutMin * 60000);
    const stallCheck = setInterval(() => {
      if (!stallMin || runningCommands.size || Date.now() - lastEventAt < stallMin * 60000) return;
      out.stalled = true;
      out.errors.push(M.stalled(stallMin));
      clearInterval(stallCheck);
      killTree(child.pid);
    }, 30000);
    // cancel 命令或实时查看里按 x 会在记录目录里留一个终止标记
    const cancelCheck = watchCancellation(runDir, () => {
      out.cancelled = true;
      clearInterval(cancelCheck);
      killTree(child.pid);
    });
    // exec --json 没有出图和看图事件：两秒扫描一次，续接只读本轮新增的会话记录。
    const scanImages = (final = false) => {
      try {
        const sid = out.sessionId || sessionId;
        out.images = scanner.scan(sid);
        viewedFile ||= sessionFile(sid, startedAt);
        if (!viewedFile) return;
        const usage = readStepUsage(viewedFile, startedAt, sid, usageState, final);
        if (usage) {
          lastEventAt = Date.now();
          event({ type: 'step.usage', usage });
        }
        const viewed = readViewedImages(viewedFile, startedAt, viewedState, final);
        for (const image of viewed.slice(viewedCount)) {
          lastEventAt = Date.now();
          event({ type: 'image.viewed', path: image.path });
        }
        viewedCount = viewed.length;
        out.viewedImages = viewed.map(({ path, ok }) => ({ path, ok }));
      } catch { /* 扫描失败只跳过本轮，不影响任务收尾 */ }
    };
    const imageCheck = setInterval(scanImages, 2000);
    const finish = (code) => {
      clearTimeout(timer);
      clearInterval(stallCheck);
      clearInterval(cancelCheck);
      clearInterval(imageCheck);
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
      if (buf.trim()) record(buf);
      scanImages(true);
      // 出了图或任务说明提到出图参数时才做完整的出图调用解析，保留原有的读取条件。
      if (out.images.length || /image_gen|referenced_image_paths/.test(prompt)) {
        const scanned = images.calls({ sessionId: out.sessionId || sessionId, startedAt, prompt });
        out.imageCalls = scanned.calls;
        out.warnings.push(...scanned.warnings);
      }
      // 沙箱坏了时 Codex 照样正常结束，只在报告里说命令起不来；提示 Claude 这不是任务本身的问题。
      if (out.sandboxError) out.notes.push(M.codexSandboxFailed(out.sandboxError));
      events.end();
      errLog.end();
      if (initializationFailures > 0 && initializationFailures === out.commands && code === 0 && !out.cancelled && !out.timedOut) {
        out.errors.push(M.codexSandboxFailed(out.sandboxError));
        code = 1;
      }
      out.code = code;
      resolve(out);
    };
    child.on('error', (e) => { out.errors.push(M.spawnFailed(e.message)); finish(-1); });
    child.on('close', (code) => finish(code));
    child.stdin.on('error', () => { /* codex 提前退出时忽略 EPIPE */ });
    child.stdin.end(prompt, 'utf8');
  });
}

// 会话里请求完成就有用量，独立保留偏移和半行，避免看图扫描漏掉或重读分段。
function readStepUsage(file, since, sessionId, state, final) {
  try {
    const size = fs.statSync(file).size;
    if (size > state.offset) {
      const chunk = Buffer.alloc(Math.min(size - state.offset, 4 * 1024 * 1024)), fd = fs.openSync(file, 'r');
      try {
        for (let bytes; state.offset < size && (bytes = fs.readSync(fd, chunk, 0, Math.min(chunk.length, size - state.offset), state.offset)) > 0;) {
          state.offset += bytes;
          state.buffer += state.decoder.decode(chunk.subarray(0, bytes), { stream: true });
        }
      } finally { fs.closeSync(fd); }
    }
  } catch { /* 会话文件暂时读不到，下次扫描再试 */ }
  const lines = state.buffer.split('\n');
  state.buffer = lines.pop();
  if (final && state.buffer) {
    try { JSON.parse(state.buffer); lines.push(state.buffer); state.buffer = ''; } catch { /* 半行留待下次扫描 */ }
  }
  let usage = null;
  for (const line of lines) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    const p = ev.payload;
    if (ev.type !== 'token_usage_record' || !(Date.parse(ev.timestamp) >= since) || !p?.response_id || !p.usage
      || (p.thread_id && p.thread_id !== sessionId) || state.responses.has(p.response_id)) continue;
    state.responses.add(p.response_id);
    const u = p.usage;
    // 一次扫描可能收到多次请求，合成一份，避免毫秒级间隔抬高速度样本。
    usage ??= { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0 };
    for (const key of ['input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_output_tokens']) usage[key] += u[key] || 0;
    if (u.cache_write_input_tokens != null) usage.cache_write_input_tokens = (usage.cache_write_input_tokens ?? 0) + u.cache_write_input_tokens;
  }
  return usage;
}

// Codex 的会话记录按开始日期放在 sessions/年/月/日 下；续接的会话还在最初那天的目录里，所以从开始日期往前找。
function sessionFile(sessionId, startedAt) {
  if (!sessionId) return null;
  const root = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
  const day = new Date(startedAt || Date.now());
  for (let i = -1; i <= 60; i++) {
    const d = new Date(day.getTime() - i * 86400000);
    const dir = path.join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
    try {
      const file = fs.readdirSync(dir).find((f) => f.includes(sessionId));
      if (file) return path.join(dir, file);
    } catch { /* 没有这天的目录 */ }
  }
  return null;
}

// 从 Codex 自己的会话记录里读 token 统计：累计用量、最近一次请求、窗口和额度。exec --json 只在结尾给一次总用量。
// 累计用量两种记录都看：每次请求一完成就写 token_usage_record，token_count 要等命令输出回来才写，
// 命令执行期间被取消时它会漏掉最后一次请求，之后一直偏低，哪怕它写在后面。所以两种各取最新一条，用 total_tokens 大的那个，不相加。
// 最近一次请求、窗口和额度只有 token_count 有。两种都没有就返回 null。
// 先读末尾 1 MB；缺一种记录、文件又更大时，再读末尾 4 MB 扫一遍（最新的那条被一大段输出挤出 1 MB 时，续接相减会出负数），还缺就按读到的算。
// 整份读完也没有用量记录时，说明这个会话还没有一次请求完成（比如第一次请求前就被取消），返回 no_requests: true，续接时以 0 为基线。
function codexSessionStats(sessionId, startedAt) {
  const file = sessionFile(sessionId, startedAt);
  if (!file) return null;
  let count = null, record = null, whole = false;
  try {
    const st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    try {
      for (const mb of [1, 4]) {
        const len = Math.min(st.size, mb * 1024 * 1024);
        const chunk = Buffer.alloc(len);
        fs.readSync(fd, chunk, 0, len, st.size - len);
        ({ count, record } = latestUsageRecords(chunk, sessionId));
        whole = st.size <= len;
        if ((count && record) || whole) break;
      }
    } finally { fs.closeSync(fd); }
  } catch { return null; } // 会话记录被锁或刚被删掉：这次没有统计，结果照常落盘
  if (!count && !record) return whole ? { total_token_usage: null, last_request: null, rate_limit: null, no_requests: true } : null;
  const usage = count?.info?.total_token_usage;
  const threadUsage = record?.thread_token_usage;
  const tokens = (u) => u?.total_tokens ?? (u?.input_tokens ?? 0) + (u?.output_tokens ?? 0);
  const last = count?.info?.last_token_usage;
  const rl = count?.rate_limits?.primary;
  return {
    total_token_usage: tokens(threadUsage) > tokens(usage) ? threadUsage : usage || threadUsage || null,
    last_request: last && count.info.model_context_window ? { tokens: last.total_tokens ?? last.input_tokens, window: count.info.model_context_window } : null,
    rate_limit: rl ? { used_percent: rl.used_percent, window_minutes: rl.window_minutes, resets_at: rl.resets_at } : null,
  };
}

function latestUsageRecords(chunk, sessionId) {
  const lines = chunk.toString('utf8').split('\n');
  let count = null, record = null;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"token_count"') && !lines[i].includes('"token_usage_record"')) continue;
    let ev;
    try { ev = JSON.parse(lines[i]); } catch { continue; }
    const p = ev.payload;
    if (!count && p?.type === 'token_count') count = p;
    else if (!record && ev.type === 'token_usage_record' && (p?.thread_id == null || p.thread_id === sessionId)) record = p;
    if (count && record) break;
  }
  return { count, record };
}

function validate(agent, key, check, text) {
  const why = M.invalid;
  for (const field of ['bin', 'approval']) check(agent[field] == null || text(agent[field]), `${key}.${field}`, why.stringOrNull);
  check(agent.sandbox == null || isObject(agent.sandbox), `${key}.sandbox`, why.object);
  for (const [mode, value] of Object.entries(agent.sandbox || {})) check(['run', 'review', 'discuss'].includes(mode) && (value === null || ['read-only', 'workspace-write', 'danger-full-access'].includes(value)), `${key}.sandbox.${mode}`, why.sandbox);
}

// 本机 Codex 的模型清单：每个模型支持的推理强度、默认档位、上下文窗口。读不到时返回 ok: false，不影响其他检查。
function codexCatalog(agent = {}) {
  const { file, pre } = codexCommand(agent);
  const r = spawnSync(file, [...pre, 'debug', 'models'], { encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 64 * 1024 * 1024 });
  try {
    if (r.error || r.status !== 0) throw new Error(r.error?.message || (r.stderr || '').trim().split('\n').pop() || `exit ${r.status}`);
    const models = JSON.parse(r.stdout).models.map((m) => ({
      id: m.slug, name: m.display_name || m.slug, efforts: (m.supported_reasoning_levels || []).map((e) => e.effort),
      default_effort: m.default_reasoning_level ?? null, context: m.context_window ?? null, description: m.description || null,
      hidden: m.visibility !== 'list',
    }));
    return { ok: true, source: 'codex debug models', models, error: null };
  } catch (e) { return { ok: false, source: 'codex debug models', models: [], error: e.message }; }
}

// 配置的推理强度按清单核对，不发请求；清单读不到或模型不在清单里时只提示，不判失败。
function codexEfforts(name, agent, efforts, catalog) {
  if (!efforts.length && agent.model == null) return {};
  const cat = catalog();
  if (!cat.ok) return { catalog: { ok: false, error: cat.error }, efforts: [] };
  const out = { catalog: { ok: true }, efforts: [] }, unsupported = [];
  for (const item of efforts) {
    const model = cat.models.find((m) => m.id === item.model);
    if (!model) { out.efforts.push({ ...item, ok: null, error: M.modelNotInCatalog(item.model) }); continue; }
    const ok = model.efforts.includes(item.variant);
    out.efforts.push({ ...item, ok, error: ok ? null : M.effortNotInCatalog(item.variant, M.list(model.efforts)) });
    if (!ok) unsupported.push({ ...item, supported: model.efforts });
  }
  const own = agent.model && cat.models.some((m) => m.id === agent.model);
  if (agent.model && !own) out.model_note = M.modelNotInCatalog(agent.model, M.list(closestMatches(agent.model, cat.models.map((m) => m.id))));
  if (unsupported.length) out.unsupported = unsupported;
  return out;
}

// 发一次最小的真实请求，避免只查 login status 和本地清单产生假阳性（比如代理未加载账号或 key 无效）。
function probeCodexModel(agent, model, effort, cwd) {
  const { file, pre } = codexCommand(agent);
  const attempt = (ephemeral) => {
    const args = ['exec', '--json', '--skip-git-repo-check', ...(ephemeral ? ['--ephemeral'] : []),
      ...(model ? ['-m', model] : []),
      ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []),
      '-c', 'approval_policy="never"', '-c', 'sandbox_mode="read-only"', '-'];
    const r = spawnSync(file, [...pre, ...args], {
      encoding: 'utf8', cwd, windowsHide: true, timeout: 60000, input: 'Reply with the single word OK.',
    });
    let reply = '', completed = false, sawEvent = false;
    const failures = [], errors = [];
    for (const line of String(r.stdout || '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      sawEvent = true;
      if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') reply = (ev.item.text || '').trim() || reply;
      else if (ev.type === 'turn.completed') completed = true;
      else if (ev.type === 'turn.failed') failures.push(ev.error?.message || JSON.stringify(ev));
      else if (ev.type === 'error' && !isReconnect(ev.message)) errors.push(ev.message || JSON.stringify(ev));
    }
    const stderr = r.stderr || '';
    const stderrTail = stderr.trim().split(/\r?\n/).filter(Boolean).slice(-3).join('\n');
    const ok = !r.error && r.status === 0 && !failures.length && (completed || !!reply);
    const error = ok ? null : r.error?.message || failures.at(-1) || errors.at(-1)
      || (r.status === 0 ? M.codexProbeNoReply : stderrTail || `exit ${r.status}`);
    // stderr 和运行时一样逐行匹配，跳过重连重试的行
    const auth = [...failures, ...errors, ...stderr.split(/\r?\n/).filter((line) => !isReconnect(line))].some((message) => CODEX_AUTH_ERROR.test(message));
    const retry = r.status != null && r.status !== 0 && !sawEvent && stderr.includes('--ephemeral');
    return { ok, reply: reply.slice(0, 40), error, auth, retry };
  };
  const result = attempt(true);
  return result.retry ? attempt(false) : result;
}

function checkCodex(name, agent, efforts = [], catalog = () => codexCatalog(agent), modes = [], cwd = process.cwd()) {
  const started = Date.now();
  const { file, pre } = codexCommand(agent);
  const codex = (args) => spawnSync(file, [...pre, ...args], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const version = codex(['--version']);
  const installed = !version.error && version.status === 0;
  const login = installed ? codex(['login', 'status']) : null;
  const loginText = login ? `${login.stdout}${login.stderr}`.trim() : null;
  const loggedIn = !!login && login.status === 0 && !/not logged in/i.test(loginText);
  const out = {
    ok: installed && loggedIn, version: installed ? version.stdout.trim() : null, login: loginText,
    model: agent.model || codexConfigModel(),
    fix: !installed ? M.fixCodexMissing : loggedIn ? null : M.fixCodexLogin,
  };
  if (hasEnvCodexApiKey() && codexUsesChatgptAuth()) out.api_key_note = M.codexApiKeyNote;
  if (!out.ok) return out;
  const { unsupported, ...checked } = codexEfforts(name, agent, efforts.map((e) => ({ ...e, model: e.model || out.model })), catalog);
  Object.assign(out, checked);
  if (unsupported) {
    out.ok = false;
    out.fix = M.fixEffortUnsupported(name, M.list(unsupported.map((u) => M.effortAt(u.variant, M.list(u.used_at), u.model, M.list(u.supported)))));
  }
  const sandbox = checkSandbox(agent, modes, cwd || process.cwd());
  if (sandbox) {
    out.sandbox = sandbox;
    const broken = sandbox.checked.filter((c) => c.ok === false);
    if (broken.length) {
      out.ok = false;
      out.fix = [out.fix, M.fixCodexSandbox(name, broken[0].error, M.list(broken.flatMap((c) => c.used_in).map((m) => M.modeNames[m])), sandbox.unelevated_ok)].filter(Boolean).join('\n');
    }
  }
  if (out.ok) {
    // 没写 agent.model 时探测不传 -m，实际用的模型可能来自项目的 Codex 配置，所以推理强度也不指定
    const cat = agent.model && checked.catalog?.ok !== false ? catalog() : null;
    const entry = cat?.ok ? cat.models.find((m) => m.id === agent.model) : null;
    const probe = probeCodexModel(agent, agent.model, entry?.efforts.includes('low') ? 'low' : null, cwd || process.cwd());
    out.seconds = Number(((Date.now() - started) / 1000).toFixed(1));
    out.reply = probe.reply;
    if (!probe.ok) {
      out.ok = false;
      out.error = probe.error;
      if (probe.auth) out.auth_error = true;
      out.fix = probe.auth ? M.fixCodexAuth(name, probe.error, hasEnvCodexApiKey()) : M.fixCodexRun(name, probe.error);
    }
  }
  return out;
}

async function executeCodex(ctx) {
  const { agent, model, effort, cwd, mode, kind, brief, opts: o, addDirs = [], git } = ctx;
  const readonly = kind === 'exec' ? undefined : readonlyLevel(agent, kind);
  if (readonly === 'audited' && o['no-snapshot']) die(M.auditedNoSnapshot(kind));
  const files = ctx.reviewTarget === 'visual' ? readImages(o.file, cwd)
    : mode !== 'run' ? readAttachments(o.file, cwd, false) : [];
  const nativeReview = kind === 'review' && git && ctx.reviewTarget === 'diff' && !brief && !files.length;
  const { id, dir, release } = await newRunDir(ctx);
  const last = path.join(dir, 'last-message.txt');
  const discuss = kind === 'discuss', optionMode = mode === 'resume' ? (discuss ? 'discuss' : 'run') : mode;
  const webSearch = optionMode === 'review' ? null : codexWebSearch();
  const codexOpts = codexOptions(agent, { model, effort, mode: optionMode, webSearch });
  let args, prompt;
  if (mode === 'run') {
    args = ['exec', '--json', '--skip-git-repo-check', ...codexOpts,
      '-C', cwd, '--output-schema', SCHEMA, '-o', last];
    for (const d of addDirs) args.push('--add-dir', d);
    args.push('-');
    prompt = `${brief}\n\n${M.footer(cwd, addDirs, webSearch !== 'disabled')}\n`;
  } else if (mode === 'discuss') {
    args = ['exec', '--json', '--skip-git-repo-check', ...codexOpts,
      '-C', cwd, '--output-schema', DISCUSS_SCHEMA, '-o', last, '-'];
    prompt = `${brief}${focusFiles(files)}\n\n${M.discussFooter(cwd, webSearch !== 'disabled')}\n`;
  } else if (mode === 'resume') {
    // 只读续接不会把额外目录合并进 Codex 的可写配置。
    const addWritableRoots = addDirs.length && !codexOpts.includes('sandbox_mode="read-only"');
    const configured = addWritableRoots ? codexWritableRoots() : [];
    if (configured === null) notice(M.codexWritableRootsUnread(codexConfigFile()));
    const writable = addWritableRoots && configured ? [...new Map([...configured, ...addDirs]
      .map((dir) => [pathKey(path.resolve(cwd, dir)), dir])).values()] : [];
    args = ['exec', 'resume', '--json', '--skip-git-repo-check', ...codexOpts,
      ...(writable.length ? ['-c', `sandbox_workspace_write.writable_roots=[${writable.map((dir) => JSON.stringify(dir)).join(',')}]`] : []),
      '--output-schema', discuss ? DISCUSS_SCHEMA : SCHEMA, '-o', last, ctx.sessionId, '-'];
    prompt = `${brief}${focusFiles(files)}\n\n${discuss ? M.discussResumeFooter : M.resumeFooter}\n`;
  } else {
    if (nativeReview) {
      // 原生审查不能附加说明或重点文件，只有无附件的 git diff 审查使用它。
      args = ['exec', 'review', '--json', ...codexOpts, '-o', last];
      if (o.base) args.push('--base', o.base);
      else if (o.commit) args.push('--commit', o.commit);
      else args.push('--uncommitted');
      if (o.title) args.push('--title', o.title);
      prompt = '';
    } else {
      args = ['exec', '--json', '--skip-git-repo-check', ...codexOpts, '-C', cwd, '--output-schema', REVIEW_SCHEMA, '-o', last, '-'];
      const opening = { files: M.reviewPromptFiles, claims: M.reviewPromptClaims, visual: M.reviewPromptVisual }[ctx.reviewTarget];
      prompt = `${opening ? opening(cwd) : git ? M.reviewPromptGit(cwd, ctx.reviewScope.description) : M.reviewPromptPlain(cwd)}\n\n${brief}${focusFiles(files)}\n\n${M.reviewFooter(ctx.reviewTarget)}\n`;
    }
  }
  return execute({ ...ctx, readonly, nativeReview, id, dir, release, args, prompt, expectReport: !nativeReview }, {
    capabilities, run: runCodex, stats: codexSessionStats,
    schema: JSON.parse(fs.readFileSync(kind === 'discuss' ? DISCUSS_SCHEMA : kind === 'review' ? REVIEW_SCHEMA : SCHEMA, 'utf8')), validate: validateSchema,
    describe: () => {
      const sandbox = agent.sandbox?.[kind === 'exec' ? 'run' : kind] || null;
      // model 为 null 时实际模型由 Codex 配置决定，model_shown 是给人看的实际模型名。
      const modelShown = model || M.modelFromCodex(codexConfigModel() || M.unknownModel);
      return { sandbox, modelShown, modelName: model || codexConfigModel() || null };
    },
  });
}

export default {
  type: 'codex cli', capabilities, images, readonlyLevel,
  efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  defaultEffort: (level) => ({ simple: 'medium', normal: 'high', complex: 'max' })[level], channel: M.channel.codex,
  validate,
  status: (agent) => ({ model: agent.model || codexConfigModel(), bin: codexCommand(agent).file }),
  check: checkCodex,
  catalog: codexCatalog,
  execute: executeCodex,
  validateResume: (parent) => { if (!parent.meta.session_id) die(M.noSession(parent.id)); },
  lostPrompt: codexLostPrompt,
  locate: codexCommand,
  stats: codexSessionStats,
};

// 上一轮发出的提示有没有进 Codex 的会话：刚派出就被取消时，Codex 可能还没把它写进会话，续接时只发新说明它就不知道原来要做什么。
// 会话记录里没有一条用户消息含这份完整的提示时，返回当时的提示（上一轮的 brief.md，里面已经含更早补发过的），由续接补在前面；
// 找到了，或者会话记录、提示读不到（判断不了）时返回 null。比完整的提示，不只比开头：更早一轮开头相同、后面要求不同的提示不算。
// 万一 Codex 改写了提示、比对不上，结果只是多补一份说明
function codexLostPrompt(parent) {
  const norm = (s) => s.replace(/\r\n/g, '\n').trim();
  let prompt, text;
  try { prompt = norm(fs.readFileSync(path.join(parent.dir, 'brief.md'), 'utf8')); } catch { return null; }
  const file = sessionFile(parent.meta.session_id, parent.meta.started_at);
  if (!prompt || !file) return null;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  for (const line of text.split('\n')) {
    if (!line.includes('"role":"user"')) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    const content = ev.payload?.content || [];
    if (norm(content.map((c) => (typeof c.text === 'string' ? c.text : '')).join('')).includes(prompt)) return null;
  }
  return prompt;
}
