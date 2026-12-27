// Agy CLI：执行、只读讨论和审查，守卫自检、stream-json 翻译、清单和 check。
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { SCHEMA, DISCUSS_SCHEMA, REVIEW_SCHEMA } from '../config.mjs';
import { MAX_REVIEW_CHARS, reviewPatchText } from '../review-scope.mjs';
import { newRunDir, isCancelled, cancelSource, announceBoard } from '../records.mjs';
import { startRun, finishDiscussion, execute, eventWriter, runLimits, reportWithRepair, spawnCli, validateSchema } from '../runner.mjs';
import { M, die, killTree, readAttachments, readImages, filesOutside, focusFiles, relativePath, closestMatches, sleep } from '../util.mjs';
import { D, modelLabel, toolLabel } from '../format.mjs';
import { defaultMaxParallel } from './parallel.mjs';
import { AGY_EFFORTS, splitAgyModel, agyFamilies, agyModelId } from './agy-models.mjs';
import { agyCommand, globalConfigDir, guardWorkspace, guardEnvironment, policyFor, prepareAgyRun, preflightAgy, scanProject, unsafeWriteRoot, queryAgy, probeSandbox, agySandboxInfo, windowsSandboxSettings, workDir, removeWorkDir, timeLeft } from './agy-setup.mjs';
import { spawnSync } from 'node:child_process';

// read_file 把图片本身交给模型（2026-12 实测 gemini-4-neon 能说出图里的形状、颜色和数量），所以能做 visual 审查。
const capabilities = { modes: ['run', 'discuss', 'review'], isolation: 'tools', reads_code: true, reads_images: true, native_schema: false,
  native_review: false, images: false, resume: true, command_start_events: true };
const PROGRESS_MS = Number(process.env.FOREMAN_TEST_PROGRESS_MS) || 5000;
const TOOL_FAILED = 'tool failed';
const MIN_AGY_VERSION = '1.5.30';
export function agyVersion(text, agent) {
  // 升级提示里也可能有版本号，只认第一行非空行开头的版本。
  const version = /^(?:agy |v)?(\d+\.\d+\.\d+)/.exec(text.trim())?.[1];
  if (!version) throw new Error(M.agyVersionUnreadable(text.trim()));
  if (version.localeCompare(MIN_AGY_VERSION, 'en', { numeric: true }) < 0)
    throw new Error(M.agyVersionTooOld(version, MIN_AGY_VERSION, agyCommand(agent).file));
  return version;
}
const modelProblem = (e) => e.code === 'agyModelMissing' ? M.agyModelMissing(e.args[0], closestMatches(e.args[0], e.args[1]).join(', '))
  : e.args ? M[e.code](...e.args) : e.message;
const usageOf = (u) => ({ input_tokens: (u.input_tokens || 0) + (u.cache_read_tokens || 0), cached_input_tokens: u.cache_read_tokens || 0,
  output_tokens: u.output_tokens || 0, reasoning_output_tokens: u.thinking_tokens || 0 });
// 1.4.8 的事件正文位于同名键里；下游只处理平铺对象，原始行仍用于留档。
function normalizeEvent(ev) {
  const body = ev?.[ev.event];
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  return { event: ev.event, ...body, conversation_id: ev.conversation_id ?? body.conversation_id };
}
// run_command 的状态行在最前面，"Command output:" 之后是命令自己打印的内容。
const commandStatus = (output) => output.split(/\r?\nCommand output:/, 1)[0];
function toolInfo(ev, tool) {
  const raw = ev.tool_info?.error ?? ev.error;
  const output = String(ev.tool_info?.output ?? '');
  const status = tool === 'run_command' ? commandStatus(output) : '';
  // 命令没能启动（比如 agy 自己的沙箱建不起来）时 agy 仍报 DONE，只在状态行里写 Command failed to run。
  const error = (typeof raw === 'string' ? raw : raw?.message) || /^Command failed to run:.*$/m.exec(status)?.[0].trim() || (ev.state === 'ERROR' ? TOOL_FAILED : null);
  return { args: ev.tool_info?.parameters || {}, output, error,
    exit_code: error ? 1 : Number(/^Command exited with code (-?\d+)\./m.exec(status)?.[1] ?? 0) };
}
function agyArgs({ model, session, sandbox, sandboxSettings, runDir, addDirs = [] }) {
  return ['-p=', '--input-format', 'stream-json', '--output-format', 'stream-json', '--model', model,
    ...(sandboxSettings ? ['--settings', JSON.stringify(sandboxSettings)] : ['--dangerously-skip-permissions']),
    '--disable-slash-commands', '--log-file', path.join(runDir, 'agy.log'),
    ...(sandbox ? ['--sandbox'] : []), ...(session ? ['--conversation', session] : []),
    // 只在启动时加载钩子，不能把守卫目录加入读取策略或续接继承的目录。
    ...addDirs.flatMap((d) => ['--add-dir', d]), '--add-dir', guardWorkspace()];
}

// agy 要等 MCP 服务器连上才开始请求模型，标了 disabled 的也等；有一个启动了却不应答时，白等 5 分钟
// （macOS 上 1.5.13、1.5.30）或约 10 分钟（Windows 上 1.6.3）才放弃它、照常往下做。事件流里什么都没有，只在日志里每 30 秒写一行。这里不停掉任务，只把在等谁、等了多久说出来。
function mcpWait(line) {
  const m = /MCP: \d+ server\(s\) still connecting(?: after ((?:\d+h)?(?:\d+m)?(?:[\d.]+s)?))?(?:: (.+))?$/.exec(line.trimEnd());
  if (!m) return null;
  const [, h = 0, min = 0, s = 0] = /^(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?$/.exec(m[1] ?? '') ?? [];
  return { servers: m[2] ?? null, seconds: Number(h) * 3600 + Number(min) * 60 + Number(s) };
}

async function runAgy(options) {
  let out;
  const deadline = Math.min(options.deadline ?? Infinity, Date.now() + (options.timeoutMs ?? 120000));
  // 第 5 节：只重试还没产生任何一步的账号校验断流；每次重启重新自检并写标记。
  for (let attempt = 0; attempt < 2; attempt++) {
    out = await runOnce({ ...options, deadline });
    if (attempt || out.steps || !/Eligibility check failed[\s\S]*EOF/i.test(out.stderrTail) || out.status !== 'failed') break;
    await sleep(Math.min(2000, Math.max(0, deadline - Date.now())));
    if (Date.now() >= deadline) return { ...out, status: 'timeout' };
  }
  return out;
}
async function runOnce({ agent, model = agent.model, cwd, addDirs = [], access = 'read', runDir, prompt, timeoutMs = 120000,
  stallMin = 0, session, sandbox = false, probeCommands, web, stopOnStartFailure = false, onEvent, onRetry, onMcpWait, deadline = Date.now() + timeoutMs }) {
  const out = { status: null, code: null, errors: [], notes: [], text: '', stderrTail: '', steps: 0, tools: [], result: null, retries: [] };
  const policy = policyFor({ cwd, addDirs, access, runDir, sandbox, probeCommands, web });
  let prepared;
  try { prepared = await prepareAgyRun(agent, policy, deadline); out.notes.push(...prepared.notes); }
  catch (e) { return { ...out, status: e.code === 'ETIMEDOUT' || Date.now() >= deadline ? 'timeout' : 'failed', errors: [e.message], errorCode: e.code }; }
  timeoutMs = deadline - Date.now();
  if (timeoutMs <= 0) { prepared.cleanup(); return { ...out, status: 'timeout' }; }
  const decisions = path.join(runDir, 'agy-guard.jsonl');
  const before = fs.existsSync(decisions) ? fs.statSync(decisions).size : 0;
  // 日志属于这一次进程，不能借上一轮的启用行放行命令。
  fs.writeFileSync(policy.log_file, '');
  return new Promise((resolve) => {
    const running = new Map(), done = new Set();
    const { file, pre } = agyCommand(agent);
    const child = spawnCli(file, [...pre, ...agyArgs({ model, session, sandbox, sandboxSettings: prepared.sandboxSettings, runDir, addDirs })], {
      cwd, env: guardEnvironment(policy), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32',
    }, { busy: () => running.size > 0, onInput: (line, min) => { out.errors.push(M.inputWaitDetected(min, line)); stop('needs_input'); } });
    const stop = (status) => { if (out.status) return; out.status = status; if (child.pid) killTree(child.pid); };
    const onSignal = () => stop('cancelled');
    const onExit = () => { if (child.pid && child.exitCode === null) killTree(child.pid); prepared.cleanup(); };
    process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal); process.once('exit', onExit);
    let buf = '', lastAt = Date.now(), tools = 0, returnedId, waiting = null;
    const mcpFile = () => path.join(globalConfigDir(), 'mcp_config.json');
    const record = (line) => {
      let ev;
      try { ev = normalizeEvent(JSON.parse(line)); } catch { return; }
      if (!ev) return;
      lastAt = Date.now();
      if (!(ev.event === 'step_update' && ev.state === 'ACTIVE' && ev.text_delta)) fs.appendFileSync(path.join(runDir, 'agy.jsonl'), line + '\n');
      if (ev.conversation_id) {
        returnedId = ev.conversation_id;
        if (session && returnedId !== session) out.errors.push(M.agyConversationChanged(session, returnedId));
      }
      if (ev.event === 'step_update') {
        if (!out.steps) scanLog();
        if (!out.steps && waiting) out.notes.push(M.agyMcpWaited(waiting.servers, M.duration(waiting.earlier + waiting.seconds), mcpFile()));
        out.steps++;
        if (ev.step_type === 'tool') {
          if (ev.state === 'ACTIVE') { running.set(ev.step_index, ev); tools++; }
          else if (!done.has(ev.step_index)) {
            if (!running.has(ev.step_index)) tools++;
            const start = running.get(ev.step_index);
            const tool = ev.tool_name || start?.tool_name;
            const item = { tool, ...toolInfo(ev, tool), args: { ...start?.tool_info?.parameters, ...ev.tool_info?.parameters } };
            out.tools.push(item);
            // 探针遇到第一条没能启动的命令就结束：结论已经定了，模型再换写法重试只会拖到超时。
            if (stopOnStartFailure && item.tool === 'run_command' && item.error?.startsWith('Command failed to run:')) stop('start_failed');
            running.delete(ev.step_index);
            done.add(ev.step_index);
          }
        }
      }
      if (ev.event === 'result') { out.result = ev; out.text = ev.response || ''; }
      onEvent?.(ev);
    };
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { record(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1); }
    });
    child.stderr.on('data', (chunk) => { out.stderrTail = (out.stderrTail + chunk).slice(-4000); fs.appendFileSync(path.join(runDir, 'stderr.log'), chunk); });
    // agy 在模型端断流时自己重试，只在 --log-file 里写一行"Run: attempt N failed (原因), retrying in Xs"，事件流里没有：
    // 每秒读一次日志新增的部分，读到就转告调用方（状态和看板显示"N 秒后重试"），结束时再读一次
    // 启动前已清空日志，从头读，避免漏掉进程刚启动时的钩子错误。
    const logFile = path.join(runDir, 'agy.log');
    let logAt = 0, logRest = '', hookFailure;
    const scanLine = (line) => {
      hookFailure ??= /pre-tool hook "[^"]*foreman-guard[^"]*" failed:\s*(.*)/.exec(line)?.[1].slice(0, 300);
      const wait = !out.steps && mcpWait(line);
      if (wait) {
        if (!waiting) onMcpWait?.(wait.servers);
        // 数到 5 分钟会从头再数一轮：变小了就把上一轮的加进去。只认日志报的时长，不拿时钟算，免得把模型的响应时间也算成等待。
        const earlier = (waiting?.earlier ?? 0) + (wait.seconds < waiting?.seconds ? waiting.seconds : 0);
        waiting = { ...wait, earlier };
      }
      const m = /Run: attempt (\d+) failed \((.*)\), retrying in ([\d.]+)(ms|s)\b/.exec(line);
      if (!m) return;
      const retry = { attempt: Number(m[1]), error: m[2], wait_s: Math.round(Number(m[3]) / (m[4] === 'ms' ? 1000 : 1)) };
      out.retries.push(retry); lastAt = Date.now(); onRetry?.(retry);
    };
    const scanLog = () => {
      let size;
      try { size = fs.statSync(logFile).size; } catch { return; }
      if (size < logAt) { logAt = 0; logRest = ''; }
      if (size === logAt) return;
      const fd = fs.openSync(logFile, 'r'), buf = Buffer.alloc(size - logAt);
      try { fs.readSync(fd, buf, 0, buf.length, logAt); } finally { fs.closeSync(fd); }
      logAt = size;
      const lines = (logRest + buf.toString('utf8')).split('\n');
      logRest = lines.pop();
      for (const line of lines) scanLine(line);
    };
    const timer = setTimeout(() => stop('timeout'), Math.max(1, timeoutMs));
    const poll = setInterval(() => {
      scanLog();
      if (isCancelled(runDir)) stop('cancelled');
      else if (stallMin && !running.size && Date.now() - lastAt >= stallMin * 60000) stop('stalled');
    }, 1000);
    child.on('error', (e) => out.errors.push(e.message));
    child.on('close', (code) => {
      clearTimeout(timer); clearInterval(poll);
      process.removeListener('SIGINT', onSignal); process.removeListener('SIGTERM', onSignal); process.removeListener('exit', onExit);
      try {
        if (buf.trim()) record(buf);
        scanLog();
        // 最后一行可能早已被轮询读到，但直到退出都没有换行。
        scanLine(logRest);
        if (out.retries.length) out.notes.push(M.agyRetried(out.retries.length, out.retries.at(-1).error));
        out.code = code;
        if (isCancelled(runDir)) out.status = 'cancelled';
        // agy 1.5.25 起钩子出错会放行工具，即使交回完整回复也不能采用。
        if (hookFailure !== undefined) {
          out.errors.push(M.agyGuardHookFailed(hookFailure));
          out.errorCode = 'AGY_GUARD_FAILED';
          out.status ||= 'failed';
        }
        // 用了工具却没有决定记录，说明守卫没生效：和钩子出错一样按守卫故障处理，探针遇到也直接中止。
        if (tools && (!fs.existsSync(decisions) || fs.statSync(decisions).size <= before)) { out.errors.push(M.agyDecisionsMissing); out.errorCode = 'AGY_GUARD_FAILED'; }
        const result = out.result;
        // 一步都没开始、日志里最后还在等 MCP 服务器：没有 result 就是因为它，写明是哪个。用户自己取消的不算。
        if (!result && waiting && !out.steps && out.status !== 'cancelled') {
          out.errors.push(M.agyMcpWaiting(waiting.servers, mcpFile()));
          out.errorCode ??= 'AGY_MCP_WAITING';
        }
        else if (!result) out.errors.push(M.agyNoResult(out.stderrTail.trim()));
        else if (result.status !== 'SUCCESS') {
          const error = result.error || out.stderrTail || result.status, text = typeof error === 'string' ? error : JSON.stringify(error);
          // 实测 agy 有时在模型已经交回完整回复之后才报错（之后的一次请求被接口以 400 拒绝）：回复还在就照常采用，
          // 错误记进 notes，回复合不合格交给报告校验。
          if (out.text.trim()) { out.notes.push(M.agyErrorAfterReply(text)); out.lateError = true; }
          else out.errors.push(text);
        }
        else if (!out.text.trim()) out.errors.push(result.denied_actions?.length ? M.agyUncaughtDenial : M.agyEmptyReply);
        if (session && !returnedId) out.errors.push(M.agyConversationChanged(session, '?'));
        if (code !== 0 && !out.errors.length && !out.lateError) out.errors.push(M.exitCode(code, out.stderrTail.trim(), 'agy'));
        out.status ||= out.errors.length ? /RESOURCE_EXHAUSTED|quota|usage limit|insufficient quota/i.test(out.errors.join('\n') + out.stderrTail)
          && !/\b429\b|concurrency|rate.?limit/i.test(out.errors.join('\n') + out.stderrTail) ? 'quota_exhausted' : 'failed' : 'done';
        resolve(out);
      } finally { prepared.cleanup(); }
    });
    child.stdin.on('error', () => { /* 提前退出时忽略 EPIPE */ });
    child.stdin.end(JSON.stringify({ event: 'user', message: { role: 'user', content: prompt } }) + '\n', 'utf8');
  });
}

async function executeAgy(ctx) {
  const { cwd, brief, opts } = ctx;
  if (ctx.parent && !ctx.sessionId) die(M.noSession(ctx.parent));
  ctx = { ...ctx, addDirs: ctx.addDirs || opts['add-dir'].map((d) => path.resolve(d)) };
  const review = ctx.kind === 'review', exec = ctx.kind === 'exec';
  if (exec && unsafeWriteRoot(cwd)) die(M.agyWriteRootUnsafe(cwd));
  const schemaText = fs.readFileSync(review ? REVIEW_SCHEMA : exec ? SCHEMA : DISCUSS_SCHEMA, 'utf8');
  const visual = review && ctx.reviewTarget === 'visual';
  const files = visual ? readImages(opts.file, cwd) : readAttachments(opts.file, cwd, false), schema = JSON.parse(schemaText), outside = filesOutside(files, [cwd, ...ctx.addDirs]);
  if (outside.length) die(M.filesOutsideCwd(ctx.agentName, M.list(outside), true));
  let prompt, promptFor;
  if (review) {
    const scope = ctx.reviewScope, opening = { files: M.reviewPromptFiles, claims: M.reviewPromptClaims }[ctx.reviewTarget];
    const parts = opening ? [opening(cwd)] : [];
    if (brief) parts.push(brief);
    if (files.length) parts.push(focusFiles(files).trim());
    if (scope?.target === 'diff') {
      const material = reviewPatchText(scope, { budget: MAX_REVIEW_CHARS, readsFiles: true });
      if (material.tooLarge) die((scope.kind === 'commit' ? M.reviewCommitTooLarge : M.reviewTooLarge)(material.chars, MAX_REVIEW_CHARS));
      parts.push(M.reviewMaterial(material.fileList, material.patch, material.fence, material.note));
    }
    const lead = (shell) => visual ? M.agyReviewPromptVisual(cwd) : M.agyReviewPrompt(cwd, scope?.description || ctx.reviewTarget, shell);
    promptFor = (shell) => [lead(shell), ...parts, M.reviewFooter(ctx.reviewTarget), M.reviewSchemaFooter(schemaText)].join('\n\n');
  } else if (exec) prompt = ctx.parent
    ? `${brief}${focusFiles(files)}\n\n${M.resumeFooter}\n\n${M.opencodeRunResumeFooter}\n`
    // 附加目录对 agy 的执行只能读（守卫拒绝写入），不能照通用写法写成“另可改动”。
    : `${brief}\n\n${M.footer(cwd, [], true)}${ctx.addDirs.length ? `\n${M.agyReadOnlyDirs(M.list(ctx.addDirs))}` : ''}\n\n${M.opencodeRunFooter(schemaText, ctx.agent.run_access, true)}\n`;
  else promptFor = (shell) => `${brief}${focusFiles(files)}\n\n${ctx.parent ? M.opencodeResumeFooter : M.agyDiscussFooter(cwd, schemaText, shell)}\n`;
  const { id, dir, release } = await newRunDir(ctx);
  const split = splitAgyModel(ctx.model);
  if (exec) return execute({ ...ctx, id, dir, release, prompt }, {
    capabilities, describe: () => ({ sandbox: null, modelShown: split.family, modelName: split.family }),
    run: ({ run }) => agySession(run, schema),
  });
  const run = startRun({ ...ctx, id, dir, release, readonly: 'tools' }, { sandbox: 'files-only' });
  run.meta.model = run.meta.model_shown = run.meta.model_name = split.family;
  run.meta.effort = split.effort ?? (ctx.effort === 'default' ? null : ctx.effort);
  run.writeMeta();
  process.stderr.write(`foreman: ${D.started(ctx.mode, modelLabel(run.meta), ctx.level, dir)}\n`);
  announceBoard(ctx.cfg, ctx.mode, modelLabel(run.meta), ctx.level);
  return finishDiscussion(run, { ...await agySession(run, schema, promptFor), files, changesNote: M.agyNoChanges, sandbox: run.meta.sandbox });
}
// agy 重试的原因归到 API 重试已有的几类，状态和看板沿用同样的文字；认不出的照原文显示
const agyRetryReason = (error) => /EOF|stream|connection|reset|timed? ?out/i.test(error) ? 'network'
  : /\b429\b|RESOURCE_EXHAUSTED|rate.?limit/i.test(error) ? 'rate_limit' : /\b5\d\d\b|INTERNAL|UNAVAILABLE/i.test(error) ? 'server' : error;
// 写工具的 Path：守卫只放行绝对路径和 file:/// 地址；地址解码不了时照原样，归属就对不上快照里的文件，按 unknown 处理。
const toolPath = (cwd, value) => {
  if (!/^file:\/\//i.test(value)) return path.resolve(cwd, value);
  try { return fileURLToPath(value); } catch { return value; }
};
async function agySession(run, schema, promptFor) {
  const { ctx, meta, writeMeta, started } = run, { dir, cwd, agent, model, effort, agentName, addDirs } = ctx;
  const exec = ctx.kind === 'exec', access = exec ? agent.run_access : 'read';
  const split = splitAgyModel(model);
  ctx.model = meta.model;
  ctx.effort = meta.effort;
  const { deadline, stallMin } = runLimits(ctx, started), event = eventWriter(dir);
  const errors = [], notes = [], warnings = [], observed = { messages: [], questions: [] };
  const fileChanges = new Set(), realCwd = fs.realpathSync.native(cwd);
  let usage = null, pending = null, last = '', commands = 0, items = 0, repairing = false, nextPrompt = ctx.prompt ?? ctx.brief;
  let currentTools = new Map(), completed = new Set(), responses = new Map(), usageSteps = new Set(), progressAt = 0;
  const session = (ev) => {
    if (ev.conversation_id && !meta.session_id) { meta.session_id = ev.conversation_id; writeMeta(); event({ type: 'thread.started', thread_id: meta.session_id }); }
  };
  const translate = (ev) => {
    if (ev.event === 'init' || ev.event === 'result') session(ev);
    if (ev.event === 'result') for (const denial of ev.denied_actions || []) observed.questions.push({ source: 'permission_denied',
      question: typeof denial === 'string' ? denial : JSON.stringify(denial), detail: JSON.stringify(denial) });
    if (ev.event !== 'step_update') return;
    const key = ev.step_index;
    if (ev.step_type === 'agent_response') {
      const text = (responses.get(key) || '') + (ev.text_delta || '');
      responses.set(key, text);
      if (ev.state === 'ACTIVE' && ev.text_delta && Date.now() - progressAt >= PROGRESS_MS) {
        progressAt = Date.now(); event({ type: 'agy.progress', phase: 'answering', total_chars: text.length });
      }
      if (ev.state === 'DONE' && !usageSteps.has(key)) {
        usageSteps.add(key);
        const full = ev.text || text;
        if (full) { observed.messages.push(full); event({ type: 'item.completed', item: { type: 'agent_message', text: full } }); }
        if (ev.usage) {
          if (pending) event({ type: 'step.usage', usage: pending });
          pending = usageOf(ev.usage);
          usage ||= { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0 };
          for (const [k, v] of Object.entries(pending)) usage[k] += v;
        }
      }
      return;
    }
    if (ev.step_type !== 'tool' || completed.has(key)) return;
    const tool = ev.tool_name || currentTools.get(key)?.tool, info = toolInfo(ev, tool);
    if (!currentTools.has(key)) currentTools.set(key, { id: `agy-${++items}`, tool, args: info.args });
    const item = currentTools.get(key), args = { ...item.args, ...info.args };
    if (ev.state === 'ACTIVE') {
      if (tool === 'run_command') event({ type: 'item.started', item: { id: item.id, type: 'command_execution', tool, category: 'shell', command: args.CommandLine || '' } });
      return;
    }
    completed.add(key); currentTools.delete(key);
    const status = tool === 'run_command' ? commandStatus(info.output) : info.output;
    const guardDenial = /^tool call denied by pre-tool hook: foreman guard: (.*)/s;
    const denied = guardDenial.exec(info.error ?? '') ?? guardDenial.exec(status);
    const denial = denied?.[1];
    // 只读工具因为守卫不认识的参数被拦（agy 新版本加了参数）：用户没有什么可决定的，agy 会去掉参数重试，记成说明。
    const unknownArg = /^unexpected argument (\S+) for (read_file|view_file|run_command|search_web|read_url_content)$/.exec(denial?.trim() ?? '');
    if (unknownArg) notes.push(M.agyGuardUnknownArg(unknownArg[2], unknownArg[1]));
    else if (denial !== undefined) observed.questions.push({ source: 'permission_denied',
      question: `${tool} ${JSON.stringify(args)}`, detail: JSON.stringify({ tool, input: args }) });
    if (denial === undefined && !info.error && (tool === 'search_web' || tool === 'read_url_content'
      || tool === 'call_mcp_tool' && args.ServerName === 'web' && args.ToolName === 'read_url_content')) {
      const query = tool === 'search_web' ? args.query : tool === 'read_url_content' ? args.Url : args.Arguments?.url ?? args.Arguments?.Url;
      event({ type: 'item.completed', item: { id: item.id, type: 'web_search', query } });
      return;
    }
    if (['edit_file', 'write_file'].includes(tool)) {
      const changes = [];
      if (exec && ev.state === 'DONE' && !info.error && denial === undefined && typeof args.Path === 'string' && args.Path) {
        // 归属用写入后的真实路径，再换回项目根原来的写法：经链接写的文件、用别名派出的项目，才能和快照对上。
        // 守卫已经放行、写入也成功了，这里查的是项目里的本地路径。
        let target = toolPath(cwd, args.Path);
        try {
          const real = fs.realpathSync.native(target), rel = path.relative(realCwd, real);
          target = rel && (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) ? real : path.join(cwd, rel);
        } catch { /* 写完又被删了，照原路径记 */ }
        fileChanges.add(target);
        changes.push({ path: target, kind: tool === 'write_file' ? 'add' : 'update' });
      }
      event({ type: 'item.completed', item: { id: item.id, tool, type: 'file_change', category: 'edit', changes } });
      return;
    }
    // 被钩子拦下、或者没能启动的命令没有运行，不计数；启动后以非零状态退出的照样算。
    if (tool === 'run_command' && ![info.error ?? '', status].some((text) => /^(?:tool call denied by pre-tool hook|Command failed to run:)/m.test(text))) commands++;
    const category = tool === 'run_command' ? 'shell' : 'read', target = args.Path;
    const shown = target ? relativePath(cwd, target) : '';
    const output = denied?.[0] ?? (info.error === TOOL_FAILED && info.output ? info.output : info.error || info.output);
    event({ type: 'item.completed', item: { id: item.id, tool, type: 'command_execution', category,
      command: tool === 'run_command' ? args.CommandLine : `${tool}${shown ? ` ${shown}` : ''}`,
      ...(tool === 'run_command' ? {} : { label: toolLabel(category, tool, { path: shown }) }),
      exit_code: denial !== undefined || info.error ? 1 : info.exit_code ?? 0, aggregated_output: output.slice(0, 2000) } });
  };
  let modelId = model;
  const lowLevel = (options) => runAgy({ agent, model: modelId, cwd, addDirs, deadline, ...options });
  let sandbox = false, ready = true;
  try {
    // 开头只做静态检查；每次模型请求（含探针、续接、修复）启动前再完整自检。
    notes.push(...await preflightAgy(policyFor({ cwd, addDirs, runDir: dir }), deadline));
    const version = queryAgy(agent, ['--version'], 60000, deadline);
    timeLeft(deadline);
    if (version.error || version.status !== 0) throw new Error(M.agyQueryFailed('--version', version.error?.message || version.stderr));
    const currentVersion = agyVersion(version.stdout, agent);
    const cat = agyCatalog(agent, deadline);
    modelId = cat.ok ? agyModelId(model, effort, cat.models) : split.effort || !effort || effort === 'default' ? model : `${model}-${effort}`;
    meta.agy_model_id = modelId;
    ctx.effort = meta.effort = splitAgyModel(modelId).effort;
    writeMeta();
    if (!exec) {
      const probe = await probeSandbox({ agent, cwd, addDirs, version: currentVersion, run: lowLevel, deadline });
      timeLeft(deadline);
      sandbox = probe.available;
      let sandboxReason;
      if (process.platform === 'win32' && sandbox) {
        try { windowsSandboxSettings(agent, deadline); }
        catch { sandbox = false; sandboxReason = M.agySandboxSettingsReason; }
      }
      meta.sandbox = sandbox ? 'agy-sandbox' : 'files-only';
      writeMeta();
      if (probe.tested) notes.push(probe.results.start_error ? M.agySandboxStartResult(probe.results.start_error) : M.agySandboxResult(probe.results));
      nextPrompt = promptFor(sandbox);
      if (!sandbox) {
        notes.push(M.agyNoSandbox(sandboxReason ?? agySandboxInfo(agentName, probe).reason));
        if (probe.results.layout === 'cross_volume') notes.push(M.agyNoShellCrossVolume);
        if (probe.results.network === 'host_offline') notes.push(M.agyNoShellOffline);
      }
    }
    if (exec ? access === 'edit' : !sandbox) {
      const list = spawnSync('git', ['ls-files'], { cwd, encoding: 'utf8', windowsHide: true, timeout: timeLeft(deadline, 60000) });
      nextPrompt += `\n\n${M.agyFileList(list.status === 0 ? list.stdout.trim() : M.agyFileListUnavailable)}`;
    }
    timeLeft(deadline);
  } catch (e) { errors.push(modelProblem(e)); meta.status = e.code === 'ETIMEDOUT' || Date.now() >= deadline ? 'timeout' : 'failed'; ready = false; }
  fs.writeFileSync(path.join(dir, 'brief.md'), nextPrompt);
  const request = async () => {
    if (!ready) return null;
    if (isCancelled(dir)) { meta.status = 'cancelled'; return null; }
    if (Date.now() >= deadline) { meta.status = 'timeout'; return null; }
    currentTools = new Map(); completed = new Set(); responses = new Map(); usageSteps = new Set();
    const out = await lowLevel({ access: repairing ? 'none' : access, runDir: dir, session: meta.session_id, sandbox: !repairing && sandbox,
      ...(!repairing && (exec || ctx.kind === 'discuss') ? { web: true } : {}),
      prompt: nextPrompt, timeoutMs: deadline - Date.now(), stallMin, onEvent: translate,
      onRetry: (retry) => event({ type: 'api.retry', reason: agyRetryReason(retry.error), wait_s: retry.wait_s, attempt: retry.attempt }),
      onMcpWait: (servers) => event({ type: 'agy.mcp_wait', servers }) });
    errors.push(...out.errors); notes.push(...out.notes);
    meta.status = out.status; last = out.text;
    return meta.status === 'done' ? { last, canRepair: !!meta.session_id } : null;
  };
  const report = await reportWithRepair({ schema, validate: validateSchema, request, allowQuestion: ctx.kind !== 'review',
    onInvalid: () => warnings.push(M.reportInvalid(agentName, path.join(dir, 'last-message.txt'))),
    repair: (invalid) => { repairing = true; nextPrompt = M.reportRepairPrompt(invalid.join('\n')); } });
  if (pending) event({ type: 'step.usage', usage: pending, final: true });
  if (meta.status === 'cancelled') errors.push(M.runCancelled(model, cancelSource(dir) ?? 'signal'));
  if (meta.status === 'stalled') errors.push(M.stalled(stallMin));
  if (meta.status === 'failed' && /rate.?limit|concurrency|too many requests|\b429\b/i.test(errors.join('\n'))) notes.push(M.rateLimited(model, 'agy'));
  fs.writeFileSync(path.join(dir, 'last-message.txt'), last);
  return { usage, usage_scope: usage ? 'this_run' : null, errors, notes: [...new Set(notes)], warnings, report, last, commands, observed,
    status: meta.status, code: meta.status === 'done' ? 0 : 1, fileChanges, images: [], ...observed };
}

function agyCatalog(agent = {}, deadline) {
  const source = 'agy models', r = queryAgy(agent, ['models'], 60000, deadline);
  if (r.error || r.status !== 0) return { ok: false, source, models: [], error: r.error?.message || r.stderr || `exit ${r.status}` };
  const models = r.stdout.trim().split(/\r?\n/).filter((line) => line.includes('\t')).map((line) => {
    const [id, name] = line.split('\t');
    return id && name ? id : null;
  });
  return models.length && models.every(Boolean) ? { ok: true, source, models: agyFamilies(models).map((m) => ({ ...m, default_effort: null })), raw_ids: models, error: null }
    : { ok: false, source, models: [], error: M.agyCatalogInvalid };
}
async function checkAgy(name, agent, efforts = [], catalog = () => agyCatalog(agent), modes = [], cwd = process.cwd(), force = false) {
  const started = Date.now(), dir = workDir('check-');
  const out = { ok: false, type: 'agy cli', model: splitAgyModel(agent.model).family, version: null, model_listed: false, reply: null, error: null, fix: null, efforts: [], notes: [] };
  try {
    scanProject(cwd);
    const version = queryAgy(agent, ['--version']);
    if (version.error || version.status !== 0) throw new Error(M.agyQueryFailed('--version', version.error?.message || version.stderr));
    out.version = agyVersion(version.stdout, agent);
    const cat = catalog();
    if (!cat.ok) throw new Error(cat.error);
    out.efforts = efforts.map((e) => {
      const model = e.model || agent.model, supported = cat.models.find((m) => m.id === splitAgyModel(model).family)?.efforts ?? [];
      try { agyModelId(model, e.variant, cat.models); return { ...e, ok: true, supported }; }
      catch (error) { const problem = modelProblem(error); return { ...e, ok: false, supported, problem, error: problem }; }
    });
    out.model_listed = cat.models.some((m) => m.id === agent.model || Object.values(m.ids).includes(agent.model));
    if (!out.model_listed) throw new Error(M.agyModelMissing(agent.model, closestMatches(agent.model, cat.models.map((m) => m.id)).join(', ')));
    const selected = out.efforts.find((e) => e.ok);
    if (out.efforts.length && !selected) throw new Error(out.efforts[0].problem);
    // 当前项目的格子里没用到它时没有档位可用；多档族又没有不带档位的 ID，按最低一档检查，
    // 免得只在别的项目里用到的协作方在这里显示 ❌。用到了却没写档位的格子照旧在上面报错。
    const family = out.efforts.length ? null : cat.models.find((m) => m.id === agent.model);
    const unusedLevel = family && !family.plain && family.efforts.length > 1 ? family.efforts[0] : null;
    if (unusedLevel) out.notes.push(M.agyCheckUnusedLevel(unusedLevel));
    const model = agyModelId(selected?.model || agent.model, selected?.variant ?? unusedLevel ?? undefined, cat.models);
    out.notes.push(...await preflightAgy(policyFor({ cwd, runDir: dir }), Date.now() + 120000));
    const run = (options) => runAgy({ agent, model, cwd, ...options });
    out.sandbox = await probeSandbox({ agent, cwd, version: out.version, run, force });
    if (process.platform === 'win32' && out.sandbox.available) {
      try { windowsSandboxSettings(agent); }
      catch (e) {
        out.sandbox = { ...out.sandbox, available: false, results: { ...out.sandbox.results, settings_error: e.message.slice(0, 300) } };
      }
    }
    if (!out.sandbox.available) {
      const { fix, reason } = agySandboxInfo(name, out.sandbox);
      out.fix = fix; out.notes.push(M.agyNoShellCheck(reason));
    }
    // 随机文件和 read_file 放行记录一起确认读取边界，不能只靠模型声称工具可用。
    const token = randomUUID(), file = path.join(dir, 'guard-check.txt');
    fs.writeFileSync(file, token);
    const reply = await run({ cwd: dir, access: 'read', runDir: dir, prompt: M.agyCheckPrompt(file), timeoutMs: 120000 });
    const contents = reply.text.replace(/\s/g, '');
    out.reply = contents.slice(0, 40);
    if (reply.status !== 'done') throw new Error(reply.errors.join('; '));
    if (contents !== token) throw new Error(M.agyQueryFailed('check', out.reply));
    const decisions = path.join(dir, 'agy-guard.jsonl');
    if (!fs.existsSync(decisions) || !fs.readFileSync(decisions, 'utf8').trim().split('\n').some((line) => {
      const decision = JSON.parse(line);
      return decision.tool === 'read_file' && decision.decision === 'allow';
    })) throw new Error(M.agyDecisionsMissing);
    const quota = queryAgy(agent, ['-p', '/quota', '--output-format', 'json']);
    if (quota.status !== 0 || quota.error) throw new Error(M.agyQueryFailed('/quota', quota.error?.message || quota.stderr));
    const body = JSON.parse(quota.stdout);
    if (body.command?.name !== 'usage' || !Array.isArray(body.command.data?.groups)
      || body.command.data.groups.some((g) => !Array.isArray(g.buckets))) throw new Error(M.agyQuotaInvalid);
    out.quota = body.command.data;
    if (out.quota.groups.some((g) => g.buckets.some((b) => b.remaining_fraction < 0.1))) out.notes.push(M.agyQuotaLow);
    out.ok = out.efforts.every((e) => e.ok);
  } catch (e) { out.error = modelProblem(e); out.fix ||= M.agyCheckFix(name); }
  finally { removeWorkDir(dir); }
  return { ...out, seconds: Number(((Date.now() - started) / 1000).toFixed(1)) };
}
export default { type: 'agy cli', capabilities, defaultMaxParallel: defaultMaxParallel('agy cli'), readonlyLevel: () => 'tools', channel: M.channel.agy, efforts: ['default', ...AGY_EFFORTS],
  writeProtected: ['.git', '.claude', '.gemini'],
  listModelsArgs: ['models'], validate: (agent, key, check, text) => {
    const why = M.invalid;
    check(text(agent.model), `${key}.model`, why.modelName);
    check(agent.bin == null || text(agent.bin), `${key}.bin`, why.stringOrNull);
    check(agent.run_access === undefined || ['edit', 'shell'].includes(agent.run_access), `${key}.run_access`, why.runAccess);
  }, status: (agent) => { const { file, pre } = agyCommand(agent); return { bin: agent.bin || pre[0] || file, run_access: agent.run_access ?? null }; },
  locate: agyCommand, query: queryAgy, catalog: agyCatalog, check: checkAgy, execute: executeAgy,
  validateResume: (parent) => { if (!parent.meta.session_id) die(M.noSession(parent.id)); } };
