#!/usr/bin/env node
// 唯一入口：参数解析、子命令分发和适配器选择。
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { findLegacyCommands, legacyPluginEnabled, replaceLegacyCommands } from './command-migration.mjs';
import { formatConfigText, isOneLine, setLanguageText } from './config-layout.mjs';
import { instructionsDir, normalizeLanguage, resolveLanguage, userConfigFile } from './language.mjs';
import { acquireLockSync } from './locks.mjs';
import { MESSAGES } from './messages.mjs';
import { HERE, M, die, need, notice, resolveDir, readBrief, isGitRepo, isObject, isAscii, agentTypeOf, closestMatches, pathKey, pidExists, sleep } from './util.mjs';
import { scopeProtection } from './adapters/protected-paths.mjs';

// 只输出结果的子命令接到 head 这类提前关掉管道的命令上时，写 stdout 会抛 EPIPE：读的一方已经够了，安静退出，
// 不打 Node 的堆栈。会派活、会改记录的子命令不这样处理（中途退出会丢掉收尾）
if (['status', 'stats', 'config', 'tiers'].includes(process.argv[2])) {
  process.on('uncaughtException', (e) => {
    if (e?.code === 'EPIPE') process.exit(0);
    console.error(e);
    process.exit(1);
  });
  process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); console.error(e); process.exit(1); });
}

// 不带值的选项；其余选项都把下一个参数当作它的值。
const FLAGS = new Set(['uncommitted', 'no-snapshot', 'verbose', 'no-intro', 'snap', 'vector', 'allow-edge', 'author', 'stop', 'all', 'reprobe', 'check', 'no-backup', 'write', 'json']);

// --help（或 -h）只打印这一条子命令的用法（assets 可以带动作），退出码 0。和 parseArgs 一样走一遍参数，
// 写在某个选项的值里的（比如 --title --help、--title -h）不算。
const isHelp = (arg) => arg === '--help' || arg === '-h';
function helpText([cmd, ...rest]) {
  if (isHelp(cmd)) return M.usage;
  const action = ['assets', 'agy-guard'].includes(cmd) && rest[0] && !rest[0].startsWith('-') ? rest.shift() : null;
  let asked = false;
  for (let i = 0; i < rest.length && !asked; i++) {
    asked = isHelp(rest[i]);
    if (rest[i].startsWith('--') && !FLAGS.has(rest[i].slice(2))) i++;
  }
  if (!asked) return null;
  if (cmd === 'agy-guard') return M.agyGuardUsage;
  if (cmd !== 'assets') return Object.hasOwn(M.help, cmd) ? M.help[cmd] : die(M.usage);
  return !action ? M.assetsUsage : Object.hasOwn(M.assetsActions, action) ? M.assetsHelp(action) : die(M.assetsUsage);
}
const HELP = helpText(process.argv.slice(2));
if (HELP) { process.stdout.write(`${HELP}\n`); process.exit(0); }
if (['layout', 'confirm', 'language', 'rename-commands'].includes(process.argv[2])) {
  try {
    const { cmd, opts } = parseArgs(process.argv.slice(2));
    if (cmd === 'layout') cmdLayout(opts);
    else if (cmd === 'confirm') await cmdConfirm(opts);
    else if (cmd === 'language') await cmdLanguage(opts);
    else cmdRenameCommands(opts);
  } catch (e) { die(e.message); }
  process.exit(0);
}

// 其余模块在 --help 之后才加载：config.mjs 一加载就会迁移旧版的配置和偏好文件，--help 不该写任何文件。
const { USER_CONFIG, USER_PREFS, PROJECT_PREFS, LEGACY_PROJECT_PREFS, agentMaxParallel, CLAUDE_CODE, cellList, eachEntry, mapCells, isHostAgent, sceneView, selectScene, isScened, resolveAgentAlias, detectEnvironment, projectFile, loadConfig, readRawConfig, isConfirmObject, resolveConfirm, resolveProfile, validatePlan, unknownAgentError } = await import('./config.mjs');
const { cmdPlan, readPlan, loadPlan } = await import('./plan.mjs');
const { buildSummary: summarize } = await import('./summary.mjs');
const { modelIdentity } = await import('./models.mjs');
const { modelNotesStatus, writeModelNotes } = await import('./model-notes.mjs');
const { configReport, environmentReport, modelsReport } = await import('./report.mjs');
const records = await import('./records.mjs');
const { adapters } = await import('./adapters/index.mjs');
const { validateReviewMaterial } = await import('./review-scope.mjs');
const { cmdWatch } = await import('./watch.mjs');
const { cmdStatus, cmdCancel, cmdAwaitBusy } = await import('./status.mjs');
const { cmdAssets } = await import('./assets.mjs');
const { cmdJudge, cmdStats } = await import('./stats.mjs');
const { cmdSubmit } = await import('./submissions.mjs');
const { loadTiers, tierOf } = await import('./tiers.mjs');

// 先加载配置，再迁移记录和重写启动器；这些步骤仍在解析参数之前完成。
// assets 例外：它只在本机处理图片，用不到配置和记录目录，所以两步都跳过，配置缺失或写坏了也照样能用。
const load = (cwd) => loadConfig(cwd, adapters);
const CONFIG = ['assets', 'agy-guard'].includes(process.argv[2]) ? null : load(null);
if (CONFIG) records.initializeRecords(CONFIG);
const { RUNS_ROOT, CLAUDE_SESSION, findRun, isRunning } = records; // 记录目录在 initializeRecords 之后才定下来

// summary.mjs 保持只读，新增配置提醒在 config/check 共用的出口补齐。
function buildSummary(cfg, adapters, checks, keepBackup, language) {
  const summary = summarize(cfg, adapters, checks, keepBackup);
  if (language.invalid) summary.warnings.push({ kind: 'invalid_language', file: USER_CONFIG, message: M.warnInvalidLanguage(USER_CONFIG) });
  if (cfg.scenes.problems.length) summary.warnings.push({ kind: 'scenes_mismatch', problems: cfg.scenes.problems, message: M.scenesProblem(M.list(cfg.scenes.problems)) });
  const unused = cfg.scenes.names.filter((scene) => !Object.hasOwn(cfg.scene_modules, scene));
  if (unused.length) summary.warnings.push({ kind: 'scenes_unused', message: M.scenesNoBlock(M.list(unused)) });
  return summary;
}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  // judge 的去留和 --same 可以写几次，几次的值合在一起（不然后写的会悄悄盖掉前面的）
  const JUDGE_LISTS = ['accept', 'partial', 'reject', 'same', 'clear'];
  const opts = { 'add-dir': [], track: [], scope: [], file: [], ...(cmd === 'plan' ? { seat: [] } : {}) };
  // assets 的第一个参数是动作（template、cut 等），不是选项。
  if (['assets', 'agy-guard'].includes(cmd) && rest[0] && !rest[0].startsWith('--')) opts.action = rest.shift();
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith('--')) die(M.badArg(a));
    const key = a.slice(2);
    if (FLAGS.has(key)) { opts[key] = true; continue; }
    if (cmd === 'resume' && key === 'reason' && (rest[i + 1] == null || rest[i + 1].startsWith('--'))) {
      opts.reason = undefined;
      continue;
    }
    const val = rest[++i];
    if (val === undefined) die(M.missingValue(a));
    if (key === 'add-dir' || key === 'track' || key === 'scope' || key === 'file' || key === 'seat' && cmd === 'plan') opts[key].push(val);
    else if (cmd === 'tiers' && key === 'model') (opts.model ??= []).push(val);
    else if (cmd === 'judge' && JUDGE_LISTS.includes(key)) (opts[key] ??= []).push(val); // 没写的选项保持没写
    else if (cmd === 'confirm' && key === 'set') (opts.set ??= []).push(val);
    else if (cmd === 'stats' && key === 'by') (opts.by ??= []).push(val);
    else opts[key] = val;
  }
  return { cmd, opts };
}

function dispatchProfile(o, module) {
  if (o.plan && o.seat == null) die(M.planNeedsSeat);
  if (o.seat != null && !o.plan) die(M.seatNeedsPlan);
  let seat = { module, cell: o.level };
  let plan;
  if (o.plan) {
    if (o.scene != null || o['scene-why'] != null) die(M.sceneFixedByPlan);
    plan = readPlan(o.plan);
    if (!/^\d+$/.test(o.seat) || Number(o.seat) < 1 || Number(o.seat) > plan.seats.length) die(M.planSeatChoices(o.plan, plan.seats.length));
    if (plan.module !== module) die(M.planModuleMismatch(o.plan, plan.module, module));
    if (o.agent != null) die(M.planAgentFlag);
    if (o.level != null && o.level !== plan.cell) die(M.planLevelMismatch(o.plan, plan.cell, o.level));
    if (o.cwd != null && pathKey(path.resolve(o.cwd)) !== pathKey(plan.cwd)) die(M.planCwdMismatch(o.plan, plan.cwd));
    if (o.group != null && o.group !== plan.group) die(M.planGroupMismatch(o.plan, plan.group));
    o.cwd = plan.cwd;
    o.group = plan.group;
    if (module !== 'image') o.level = plan.cell;
    seat = { ...plan.seats[Number(o.seat) - 1], module, cell: plan.cell, plan: plan.plan_id, outside_cell: plan.outside_cell };
  }
  const cwd = resolveDir(need(o, 'cwd'));
  const original = load(cwd);
  if (plan && original.scenes.problems.length) die(M.scenesProblem(M.list(original.scenes.problems)));
  // 计划记下的场景已经被删掉时不能悄悄换成 default 的安排
  if (plan?.scene && plan.scene !== 'default' && !original.scenes.names.includes(plan.scene)) die(M.planSceneGone(plan.plan_id, plan.scene));
  const cfg = plan ? sceneView(original, plan.scene) : selectScene(original, module, o.level, o);
  // 席位数只在建计划时检查，配置调整后已有计划仍能启动。
  if (plan) validatePlan(cfg, plan, adapters);
  const profile = resolveProfile(cfg, seat, o, adapters);
  Object.assign(profile, { scene: plan?.scene ?? o.scene ?? null, scene_why: plan?.scene_why ?? o['scene-why'] ?? null });
  if (plan && module !== 'review') {
    // 先报准入问题；并发排队仍交给登记锁内的检查处理。
    const rejection = records.precheckAdmission({ ...profile, cwd, agent: profile.agentName, agent_type: profile.agent.type,
      kind: ['run', 'image'].includes(module) ? 'exec' : module, group: o.group ?? null, scope: o.scope, round: 1 }, cfg);
    if (typeof rejection === 'string') die(rejection);
  } else if (o.scene != null && !isScened(original, module, o.level)) notice(M.sceneNotNeeded(`modules.${module}.${o.level}`, o.scene));
  if (module === 'review' && ['补漏', 'gap'].includes(seat.role?.trim().toLowerCase())) {
    const host = records.listRuns().map((id) => records.readMeta(path.join(RUNS_ROOT, id)))
      .find((meta) => meta?.plan === plan.plan_id && meta.participant === 'host');
    const own = profile.model ?? adapters[profile.agent.type].status?.(profile.agent)?.model ?? profile.agentName;
    // 升级前建的计划（没有 gap 字段）照旧放行
    if (host && !host.model && Object.hasOwn(plan, 'gap')) die(M.gapSeatHostModelMissing(seat.seat));
    if (host?.model && modelIdentity(host.model) === modelIdentity(own)) die(M.gapSeatSameAsHost(seat.seat, modelIdentity(host.model)));
  }
  return { cwd, cfg, plan, profile };
}

function checkWriteScope(cwd, scopes, profile) {
  const { writeProtected } = adapters[profile.agent.type];
  if (!writeProtected) return;
  const hits = scopeProtection(cwd, scopes, writeProtected);
  if (hits.length) die(M.scopeProtected(profile.agentName, M.list(hits.map(({ scope, segment }) => M.scopeProtectedItem(scope, segment)))));
}

async function cmdRun(o) {
  if (isHostAgent(o.agent)) die(M.hostNotDispatchable);
  const { cwd, cfg, profile } = dispatchProfile(o, 'run');
  if (o.group != null && !o.scope.length) die(M.groupNeedsScope);
  checkWriteScope(cwd, o.scope, profile);
  const addDirs = o['add-dir'].map(resolveDir);
  const brief = readBrief(o);
  return adapters[profile.agent.type].execute({ cfg, ...profile, mode: 'run', kind: 'exec', cwd, brief, addDirs, title: o.title, opts: o });
}

// 图像席位沿执行流程启动，路线和格子固定在计划里。
async function cmdImage(o) {
  if (!o.plan) die(M.imageNeedsPlan);
  if (o.level != null) die(M.imageNoLevel);
  const { cwd, cfg, profile, plan } = dispatchProfile(o, 'image');
  checkWriteScope(cwd, o.scope, profile);
  // 路线是按 dispatch.confirm.image=auto 自动选的，用户后来改回了 ask：要先弹窗，不启动。返工续接（resume）不查
  if (plan.route_decision?.mode === 'auto' && cfg.dispatch.confirm.image !== 'auto') die(M.imageRouteAutoOff(plan.plan_id));
  if (!o.scope.length) die(M.imageNeedsScope);
  const addDirs = o['add-dir'].map(resolveDir);
  const brief = readBrief(o);
  const startCheck = plan.route_decision?.mode === 'auto' ? () => {
    const dispatch = readRawConfig(USER_CONFIG)?.dispatch;
    const confirm = resolveConfirm(dispatch?.confirm);
    return isConfirmObject(confirm, true) && confirm.image === 'auto' ? null : M.imageRouteAutoOff(plan.plan_id);
  } : undefined;
  return adapters[profile.agent.type].execute({ cfg, ...profile, mode: 'run', kind: 'exec', step: profile.cell, route: plan.route, cwd, brief, addDirs, title: o.title, opts: o, startCheck });
}

async function cmdDiscuss(o) {
  if (!o.plan) die(M.discussReviewNeedsPlan('discuss'));
  const { cwd, cfg, profile } = dispatchProfile(o, 'discuss');
  const brief = readBrief(o);
  return adapters[profile.agent.type].execute({ cfg, ...profile, mode: 'discuss', kind: 'discuss', cwd, brief, title: o.title, round: 1, opts: o });
}

async function cmdResume(o) {
  if (o.scene != null || o['scene-why'] != null) die(M.sceneFixedByPlan);
  const parent = findRun(need(o, 'run'));
  if (parent.meta.participant === 'host') die(M.hostNoResume(parent.id));
  if (isRunning(parent.meta)) die(M.resumeParentRunning(parent.id));
  if (o.group != null && o.group !== (parent.meta.group ?? null)) die(M.resumeGroupFixed(parent.meta.group ?? null));
  const addDirs = [...new Map([...(parent.meta.add_dir || []), ...o['add-dir'].map(resolveDir)].map((dir) => [pathKey(dir), dir])).values()];
  // 旧续接没记模块，沿祖先辨认任务类型。
  let origin = parent.meta;
  while (!origin.module && !origin.kind && origin.mode === 'resume' && origin.parent) origin = findRun(origin.parent).meta;
  const module = origin.module || ({ discuss: 'discuss', review: 'review', exec: 'run' }[origin.kind] || origin.mode);
  const image = module === 'image';
  if (image && o.level != null) die(M.imageNoLevel);
  o.track = [...(parent.meta.track || []), ...o.track];
  o.group ??= parent.meta.group ?? null;
  if (!o.scope.length) o.scope = parent.meta.scope || [];
  const kind = module === 'review' ? 'review' : module === 'discuss' ? 'discuss' : 'exec';
  if (kind === 'review') die(M.reviewNoResume);
  const discuss = kind === 'discuss';
  if (discuss && Object.hasOwn(o, 'reason')) die(M.resumeReasonDiscuss);
  if (!discuss && !['rework', 'answer', 'recover'].includes(o.reason)) die(M.resumeReason(o.reason));
  adapters[agentTypeOf(parent.meta)].validateResume?.(parent);
  let resumeNote;
  if (!discuss) {
    const outcome = records.runOutcome(parent);
    const { mismatch } = records.resumeVerdict({ resume_reason: o.reason }, outcome);
    if (mismatch) resumeNote = M.resumeReasonMismatch(mismatch, outcome.status);
  }
  if (o.group != null && !discuss && !o.scope.length) die(M.groupNeedsScope);
  let round = null;
  const original = load(parent.meta.cwd), plan = parent.meta.plan ? loadPlan(parent.meta.plan) : null;
  const scene = plan ? plan.scene ?? null : parent.meta.scene ?? null;
  const scene_why = plan ? plan.scene_why ?? null : parent.meta.scene_why ?? null;
  if (original.scenes.problems.length) die(M.scenesProblem(M.list(original.scenes.problems)));
  if (scene && scene !== 'default' && !original.scenes.names.includes(scene)) die(M.resumeSceneGone(scene));
  const cfg = sceneView(original, scene);
  if (discuss) {
    const max = cfg.dispatch.discuss_max_rounds;
    if (!Number.isInteger(max) || max < 1) die(M.badDiscussMaxRounds);
    // 沿续接链往回数已经完成的轮次；卡死或失败后的续接仍算同一轮。
    let done = 0;
    let rootId = parent.id;
    for (let rid = parent.id, m = parent.meta; m; rid = m.parent, m = m.parent ? findRun(m.parent).meta : null) {
      if (m.status === 'done') done++;
      rootId = rid;
    }
    round = done + 1;
    if (round > max) die(M.discussRoundsExceeded(rootId, done, max));
  }
  // 上一轮刚派出就被取消之类：协作方可能还没把那一轮的说明写进会话，续接时只发新说明它就不知道原来要做什么。
  // 由协作方的适配器判断（目前是 Codex 看自己的会话记录），没收到就把当时发出的说明（含固定约束）补在前面
  const lost = adapters[agentTypeOf(parent.meta)].lostPrompt?.(parent);
  const brief = lost ? M.resumeUnsent(lost, readBrief(o)) : readBrief(o);
  if (lost) resumeNote = [resumeNote, M.resumeUnsentNote].filter(Boolean);
  // 什么模型都没配置时沿用上一轮记录的模型，同一会话不中途换模型。
  const profile = resolveProfile(cfg, { module: image ? 'image' : discuss ? 'discuss' : 'run', cell: image ? parent.meta.cell : undefined,
    plan: parent.meta.plan, seat: parent.meta.seat, role: parent.meta.role, outside_cell: parent.meta.outside_cell,
    // 不在计划里的任务、等级没变时沿用上一轮实际用的推理强度（首轮 --effort high 的，续接不掉回默认）；换了等级按新等级的规则
    ...(!parent.meta.plan && parent.meta.effort !== undefined && o.level === (parent.meta.cell ?? parent.meta.level) ? { effort: parent.meta.effort } : {}),
  }, o, adapters, parent.meta.model, parent.meta.agent || 'codex', parent.meta.cell ?? parent.meta.level);
  if (!discuss) checkWriteScope(parent.meta.cwd, o.scope, profile);
  return adapters[profile.agent.type].execute({ cfg, ...profile, scene, scene_why, mode: 'resume', kind, cwd: parent.meta.cwd, brief, addDirs,
    ...(image ? { step: parent.meta.step, route: parent.meta.route } : {}),
    title: o.title || parent.meta.title, parent: parent.id, parentDir: parent.dir, sessionId: parent.meta.session_id,
    previousRunAccess: parent.meta.run_access, round, resumeReason: o.reason, resumeNote, opts: o });
}

async function cmdReview(o) {
  if (!o.plan) die(M.discussReviewNeedsPlan('review'));
  if (o.plan && (o.target != null || o.file.length || o.uncommitted || o.base != null || o.commit != null)) die(M.planMaterialFlags(o.plan));
  const { cwd, cfg, profile, plan } = dispatchProfile(o, 'review');
  if (plan) Object.assign(o, plan.review || { target: 'diff', file: [], uncommitted: true, base: null, commit: null });
  const target = o.target || 'diff';
  const reviewScope = validateReviewMaterial({ ...o, cwd }, plan);
  if (target === 'visual' && !adapters[profile.agent.type].capabilities.reads_images) die(M.readsImagesRequired(profile.agentName, profile.agent.type));
  const git = isGitRepo(cwd);
  const rejection = records.precheckAdmission({ ...profile, cwd, agent: profile.agentName, agent_type: profile.agent.type,
    kind: 'review', group: o.group ?? null, scope: o.scope, round: 1 }, cfg);
  if (typeof rejection === 'string') die(rejection);
  const brief = readBrief(o, target !== 'diff' || !git);
  return adapters[profile.agent.type].execute({ cfg, ...profile, mode: 'review', kind: 'review', cwd, brief, git, reviewTarget: target, reviewScope, title: o.title, opts: o });
}

function acquireConfigLock(file) {
  const lock = `${file}.structure.lock`;
  return acquireLockSync(`${lock}.gen`, { waitMs: 10000, legacy: { base: lock, format: 'pid' }, busy: ({ file, pid }) => { throw new Error(M.configLockTimeout(file, pid)); } });
}

function backupFile(file, kind) {
  // 本地时间，和任务 id、setup 的备份一样
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  let backup = `${file}.${kind}-${stamp}.bak`;
  if (fs.existsSync(backup)) backup += `-${Date.now()}-${process.pid}`;
  fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
  return backup;
}

function rewriteConfigInPlace(file, text, value, backupKind, nextText = formatConfigText(value)) {
  // 先以读写方式打开：打不开时文件没动过，直接报写不了，不走下面的恢复，也不留备份。
  let fd;
  try { fd = fs.openSync(file, 'r+'); } catch (e) { throw new Error(M.configWriteBlocked(file, e.message)); }
  let backup = null;
  try { if (backupKind) backup = backupFile(file, backupKind); } catch (e) { fs.closeSync(fd); throw e; }
  // 在原文件上直接写，保留单独设置的访问控制（Windows ACL）、属主和权限。
  const writeTo = (n, content) => {
    const buf = Buffer.from(content, 'utf8');
    fs.writeSync(n, buf, 0, buf.length, 0); fs.ftruncateSync(n, buf.length); fs.fsyncSync(n);
  };
  const save = (content) => { const n = fs.openSync(file, 'r+'); try { writeTo(n, content); } finally { fs.closeSync(n); } };
  try {
    try { writeTo(fd, nextText); } finally { fs.closeSync(fd); }
    let matches = false;
    try { matches = isDeepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')), value); } catch {}
    if (!matches) throw new Error(M.layoutMismatch(file));
  } catch (e) {
    let restored = false;
    try { save(text); restored = fs.readFileSync(file, 'utf8') === text; } catch { /* 下面按没恢复处理 */ }
    if (!restored) throw new Error(M.layoutRestoreFailed(file, backup));
    throw e.message === M.layoutMismatch(file) ? e : new Error(M.layoutWriteFailed(file, e.message));
  }
  return backup;
}

function cmdLayout(o) {
  const user = userConfigFile();
  const files = [{ file: user, kind: 'user' }];
  if (o.cwd) {
    // 和 config.mjs 的 projectFile 一样：新文件名不存在时认旧文件名
    const dir = resolveDir(o.cwd), current = path.join(dir, '.claude', 'foreman.json'), legacy = path.join(dir, '.claude', 'codex-bridge.json');
    const file = fs.existsSync(current) || !fs.existsSync(legacy) ? current : legacy;
    if (fs.existsSync(file)) files.push({ file, kind: 'project' });
  }
  const readFiles = () => files.map((info) => {
    if (!fs.existsSync(info.file)) throw new Error(M.layoutNoConfig(info.file));
    const text = fs.readFileSync(info.file, 'utf8');
    let value;
    try { value = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch (e) { throw new Error(M.configBadJson(info.file, e.message)); }
    return { ...info, text, value, one_line: isOneLine(text), changed: false, backup: null };
  });
  let items = readFiles(), held;
  try {
    if (!o.check && items.some((item) => !item.one_line)) {
      held = acquireConfigLock(user);
      items = readFiles();
      for (const item of items) {
        if (item.one_line) continue;
        const { file, text, value } = item;
        item.backup = rewriteConfigInPlace(file, text, value, o['no-backup'] ? null : 'layout');
        item.changed = true;
      }
    }
  } finally { held?.release(); }
  process.stdout.write(JSON.stringify({ files: items.map(({ file, kind, one_line, changed, backup }) => ({ file, kind, one_line, changed, backup })) }, null, 2) + '\n');
}

async function cmdConfirm(o) {
  // 显式指定当前用户配置，避免加载 config.mjs 时顺带迁移旧文件。
  process.env.FOREMAN_CONFIG ||= userConfigFile();
  const { USER_CONFIG: file, CONFIRM_DEFAULT, isConfirmObject, resolveConfirm } = await import('./config.mjs');
  const read = () => {
    if (!fs.existsSync(file)) throw new Error(M.confirmNoConfig(file));
    const text = fs.readFileSync(file, 'utf8');
    let raw;
    try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch (e) { throw new Error(M.configBadJson(file, e.message)); }
    const dispatch = raw.dispatch ?? {};
    const { confirm: before, auto: autoBefore } = dispatch;
    let confirm = resolveConfirm(before);
    if (!isConfirmObject(confirm, true)) throw new Error(M.confirmShape);
    if (o.preset === 'default') confirm = structuredClone(CONFIRM_DEFAULT);
    else if (o.preset === 'auto' || o.preset === 'ask') confirm = resolveConfirm(o.preset);
    else if (o.preset !== undefined) throw new Error(M.confirmBadPreset(o.preset));
    for (const arg of o.set ?? []) {
      const [name, mode, extra] = arg.split('=');
      const [module, point, trailing] = name.split('.');
      const update = point === undefined ? { [module]: mode } : { [module]: { [point]: mode } };
      if (extra !== undefined || trailing !== undefined || !isConfirmObject(update)) throw new Error(M.confirmBadSet(arg));
      if (point === undefined) confirm[module] = mode;
      else confirm[module][point] = mode;
    }
    const removedAuto = Object.hasOwn(dispatch, 'auto');
    const changed = removedAuto || !isDeepStrictEqual(before, confirm);
    if (o.write && changed && !isOneLine(text)) throw new Error(M.confirmNotOneLine(file));
    const result = {
      file, confirm, before: before ?? null, auto_before: autoBefore ?? null,
      changed, written: false, removed_auto: removedAuto, backup: null,
    };
    return { text, raw, dispatch, result };
  };
  let current = read();
  if (o.write && current.result.changed) {
    const held = acquireConfigLock(file);
    try {
      current = read();
      const { text, raw, dispatch, result } = current;
      if (result.changed) {
        const confirmKey = Object.hasOwn(dispatch, 'confirm') ? 'confirm' : 'auto';
        const entries = [];
        if (!Object.hasOwn(dispatch, confirmKey)) entries.push(['confirm', result.confirm]);
        for (const [key, value] of Object.entries(dispatch)) {
          if (key === confirmKey) entries.push(['confirm', result.confirm]);
          else if (key !== 'auto') entries.push([key, value]);
        }
        raw.dispatch = Object.fromEntries(entries);
        result.backup = rewriteConfigInPlace(file, text, raw, o['no-backup'] ? null : 'setup');
        result.written = true;
      }
    } finally { held.release(); }
  }
  process.stdout.write(JSON.stringify(current.result, null, 2) + '\n');
}

async function cmdLanguage(o) {
  const file = userConfigFile();
  // setup 第一步就要写语言，接着第 7 步改配置时会自己备份：它传 --no-backup，免得同一次 setup 里多出一份"旧备份"。
  let backup = null;
  if (o.set !== undefined) {
    const setting = normalizeLanguage(o.set);
    if (!setting) throw new Error(M.languageSetInvalid(o.set));
    let initialize;
    if (!fs.existsSync(file)) {
      const { ensureUserConfig } = await import('./config.mjs');
      const { adapters } = await import('./adapters/index.mjs');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      initialize = () => ensureUserConfig(adapters);
    }
    const held = acquireConfigLock(file);
    try {
      initialize?.();
      const text = fs.readFileSync(file, 'utf8');
      let raw;
      try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); }
      catch (e) { throw new Error(M.configBadJson(file, e.message)); }
      if (!isObject(raw)) throw new Error(M.configInvalid(file, M.invalid.object));
      if (raw.language !== setting) {
        raw.language = setting;
        backup = rewriteConfigInPlace(file, text, raw, o['no-backup'] ? null : 'setup', setLanguageText(text, setting));
      }
    } finally { held.release(); }
  }
  const result = resolveLanguage({ configFile: file });
  const instructions = instructionsDir(result.locale);
  if (o.json) process.stdout.write(JSON.stringify({ ...result, instructions, ...(o.set !== undefined ? { backup } : {}) }, null, 2) + '\n');
  else process.stdout.write(`foreman language: ${result.locale} (${MESSAGES.en.languageSource(result.source, result.detail)}) · instructions: ${instructions}\n`);
}

function cmdRenameCommands(o) {
  const files = findLegacyCommands(userConfigFile(), o.cwd ? resolveDir(o.cwd) : process.cwd());
  if (!files.length) process.stdout.write(`${M.renameCommandsNone}\n`);
  for (const { file, lines, text } of files) {
    process.stdout.write(`${M.renameCommandsMatch(file, lines)}\n`);
    if (!o.write) continue;
    const backup = backupFile(file, 'setup');
    fs.writeFileSync(file, replaceLegacyCommands(text), 'utf8');
    process.stdout.write(`${M.renameCommandsBackup(backup)}\n`);
  }
}

const languageFields = ({ setting, locale, source }) => ({ setting, language: locale, source });

function cmdConfig(o) {
  const cfg = load(o.cwd ? resolveDir(o.cwd) : null);
  const language = resolveLanguage({ configFile: USER_CONFIG });
  const { sources, image_configured, project_config, project_warnings, config_warnings, language: _language, scenes, scene_modules, scene_diff, ...effective } = cfg;
  // opencode、pi 没写 run_access 时派不了执行任务：列出的能力和派发时的检查保持一致，免得按 modes 挑人挑到派不出去的
  const capabilitiesOf = (agent) => {
    const c = adapters[agent.type].capabilities;
    return c.isolation === 'tools' && !agent.run_access ? { ...c, modes: c.modes.filter((mode) => mode !== 'run') } : c;
  };
  const agents_status = Object.fromEntries(Object.entries(effective.agents).map(([name, agent]) => [name, {
    type: agent.type, capabilities: capabilitiesOf(agent), model: agent.model || null, max_parallel: agentMaxParallel(agent),
    ...adapters[agent.type].status(agent),
  }]));
  const resolved = (entry) => {
    if (entry.agent === CLAUDE_CODE) return { agent: CLAUDE_CODE, host: true };
    const model = entry.model || agents_status[entry.agent].model || null;
    return { agent: entry.agent, model, effort: entry.effort ?? null, required: !!entry.required, tier: tierOf(model).tier };
  };
  const resolvedCells = (modules) => mapCells(modules, (value) => value === CLAUDE_CODE || value === null ? value : cellList(value).map(resolved));
  const resolved_modules = resolvedCells(effective.modules);
  const resolved_scenes = Object.fromEntries(Object.entries(scene_diff).map(([scene, modules]) => [scene, resolvedCells(modules)]));
  const { file, exists, missing, unwritten } = modelNotesStatus(CONFIG);
  const summary = buildSummary(cfg, adapters, null, o['keep-backup'], language);
  if (!exists) summary.warnings.unshift({ kind: 'models_doc_missing', file, message: M.modelsDocMissing(file) });
  // 配置里写的 key 不打印出来。
  const shown = structuredClone(effective);
  shown.modules = scene_modules;
  for (const agent of Object.values(shown.agents)) if (agent.api_key) agent.api_key = M.keyHidden;
  const result = {
    user_config: USER_CONFIG,
    language: languageFields(language),
    loaded_from: sources,
    project_config,
    scenes,
    effective: shown,
    agents_status,
    resolved_modules,
    resolved_scenes,
    image_configured,
    runs_dir: RUNS_ROOT,
    watch_launcher: path.join(RUNS_ROOT, 'watch.mjs'),
    watch_launcher_ascii: isAscii(path.join(RUNS_ROOT, 'watch.mjs')),
    preferences: [USER_PREFS, ...(o.cwd ? [projectFile(resolveDir(o.cwd), PROJECT_PREFS, LEGACY_PROJECT_PREFS)] : [])]
      .map((file) => ({ file, exists: fs.existsSync(file) })),
    model_notes: { file, exists, missing, unwritten },
    environment: detectEnvironment(adapters, effective.agents),
    summary,
  };
  process.stdout.write(o.format === 'md' ? configReport(cfg, result.summary, null, language) : JSON.stringify(result, null, 2) + '\n');
}

function cmdModelNotes(o) {
  const result = (o.write ? writeModelNotes : modelNotesStatus)(CONFIG, { hostModel: o['host-model'] });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

async function cmdBoard(o) {
  if (o.session !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(o.session)) die(M.badArg(`--session ${o.session}`));
  if (o.stop && o.replay != null) die(M.badArg('--replay'));
  const cfg = load(null);
  // 关掉的时候不看 dispatch.watch.web：服务可能是开着的时候启动的
  if (!cfg.dispatch.watch.web && !o.stop) {
    process.stdout.write(JSON.stringify({ enabled: false, message: M.boardOff }, null, 2) + '\n');
    return;
  }
  const boardDir = path.join(HERE, 'board');
  if (o.replay != null) {
    const { createInterface } = await import('node:readline');
    const args = [path.join(boardDir, 'server.mjs'), '--replay', o.replay, '--runs', RUNS_ROOT, '--config', USER_CONFIG, '--idle-min', '10'];
    for (const key of ['speed', 'maxgap']) if (o[key] != null) args.push(`--${key}`, o[key]);
    let child, reply;
    try {
      fs.mkdirSync(RUNS_ROOT, { recursive: true });
      // 工作目录放在记录目录：Windows 上进程的当前目录删不掉，放在插件目录里会卡住插件的卸载和更新
      child = spawn(process.execPath, args, { cwd: RUNS_ROOT, detached: true, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      reply = await new Promise((resolve) => {
        const lines = createInterface({ input: child.stdout });
        const finish = (value) => { clearTimeout(timer); lines.close(); child.stdout.destroy(); child.unref(); resolve(value); };
        const timer = setTimeout(() => finish({ error: 'timed out after 120 seconds' }), 120000);
        child.once('error', (error) => finish({ error: error.message }));
        child.once('close', (code) => finish({ error: `exit code ${code}` }));
        lines.once('line', (line) => {
          try { finish(JSON.parse(line)); } catch { finish({ error: 'invalid startup response' }); }
        });
      });
    } catch (error) { child?.kill(); die(M.boardStartFailed(error.message)); }
    if (reply.error) {
      child.kill();
      if (reply.code === 'NOT_FOUND') die(M.boardReplayNotFound(o.replay));
      if (reply.code === 'REPLAY_TOO_LARGE') die(M.boardReplayTooLarge((reply.bytes / 1024 ** 2).toFixed(1), (reply.limit / 1024 ** 2).toFixed(1)));
      die(M.boardStartFailed(reply.error));
    }
    try {
      const response = await fetch(new URL('health', reply.url), { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      process.stdout.write(JSON.stringify({ enabled: true, url: reply.url, started: true, replay: { target: o.replay, sessions: data.sessions } }, null, 2) + '\n');
    } catch (error) { child.kill(); die(M.boardStartFailed(error.message)); }
    return;
  }
  const [{ buildId }, { removeLock }] = await Promise.all([import('./board/build-id.mjs'), import('./board/lock.mjs')]);
  const build = buildId(boardDir);
  const lockFile = path.join(RUNS_ROOT, 'board.lock.json'), errFile = path.join(RUNS_ROOT, 'board.err');
  let reason = 'health check failed';
  // 只采信这次启动的子进程写下的 board.err（按 pid 认），别的尝试留下的不算
  const fail = (fallback, childPid) => {
    let message = fallback;
    try {
      const err = JSON.parse(fs.readFileSync(errFile, 'utf8'));
      if (childPid && err.pid === childPid && err.error) message = err.error;
    } catch { /* 没有这次的服务端错误时用退出原因 */ }
    die(M.boardStartFailed(message));
  };
  const reclaim = (raw) => { try { removeLock(lockFile, raw); } catch (error) { fail(error.message); } };
  const liveBoard = async (timeout = 1000) => {
    let raw, lock;
    try { raw = fs.readFileSync(lockFile, 'utf8'); lock = JSON.parse(raw); }
    catch (error) { reason = error.message; return { state: 'absent' }; }
    if (!Number.isInteger(lock?.pid) || lock.pid <= 0 || !pidExists(lock.pid)) return { state: 'absent' };
    try {
      if (lock.port > 0) {
        const response = await fetch(`http://127.0.0.1:${lock.port}/${lock.token}/health`, { signal: AbortSignal.timeout(timeout) });
        const health = await response.json();
        if (response.ok && health.ok === true && health.v === 1 && health.pid === lock.pid) return { state: 'ready', lock, raw, build: health.build };
        reason = 'health check failed';
      }
    } catch (error) {
      reason = error.message;
      if (error.cause?.code === 'ECONNREFUSED') return { state: 'absent' };
    }
    return { state: 'wait', lock, raw };
  };
  // 关掉 liveBoard 确认过的服务，等它退出后回收锁。先凭令牌请它自己退出（server.mjs 的 shutdown），
  // 旧版服务没有这个接口、或者请求没成功时才按 pid 结束。成功返回 null；没关掉返回 { reason }：结束进程时的报错，等不到退出时为 null
  const stopServer = async ({ lock: { pid, port, token }, raw }) => {
    let kill = true;
    try { kill = !(await fetch(`http://127.0.0.1:${port}/${token}/shutdown`, { method: 'POST', signal: AbortSignal.timeout(5000) })).ok; }
    // 连接被拒说明服务已经退出，这个 pid 可能已经给了别的程序，不能再结束它；超时（服务正忙）照旧按 pid 结束
    catch (error) { kill = error.cause?.code !== 'ECONNREFUSED'; }
    if (kill) {
      try { process.kill(pid); } catch (error) { if (error.code !== 'ESRCH') return { reason: error.message }; }
    }
    // POSIX 上旧服务正忙时信号要等同步读取结束才处理，和接管一样最多等 15 秒；
    // Windows 上 kill 是强制结束，旧服务来不及自己删锁，所以只等进程退出，锁由这里回收
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && pidExists(pid)) await sleep(100);
    if (pidExists(pid)) return { reason: null };
    reclaim(raw);
    return null;
  };
  // 锁里的服务在但一时没回应（同步读大记录时会这样）：最多等 15 秒
  const settle = async () => {
    const deadline = Date.now() + 15000;
    let found = await liveBoard(5000);
    while (found.state === 'wait' && Date.now() < deadline) {
      await sleep(100);
      found = await liveBoard(Math.max(1, Math.min(1000, deadline - Date.now())));
    }
    return found;
  };
  if (o.stop) {
    const found = await settle();
    if (found.state === 'absent') { process.stdout.write(JSON.stringify({ stopped: false, message: M.boardNotRunning }, null, 2) + '\n'); return; }
    // 进程在但健康检查对不上：可能是进程号被别的程序复用了，不能结束它
    if (found.state === 'wait') die(M.boardStopUnverified(found.lock.pid));
    const failure = await stopServer(found);
    if (failure) die(M.boardStopFailed(found.lock.pid, failure.reason));
    process.stdout.write(JSON.stringify({ stopped: true, pid: found.lock.pid }, null, 2) + '\n');
    return;
  }
  let found = await settle();
  // 等了 15 秒还没回应就接管；原来的服务恢复后发现锁不是自己的会自行退出
  if (found.state === 'wait') reclaim(found.raw);
  let lock = found.state === 'ready' ? found.lock : null;
  if (lock && found.build !== build) {
    const failure = await stopServer(found);
    if (failure) fail(failure.reason ?? `old board server (pid ${lock.pid}) did not exit`);
    lock = null;
  }
  const started = !lock;
  if (!lock) {
    let spawnError, exited, child;
    try {
      fs.mkdirSync(RUNS_ROOT, { recursive: true });
      fs.rmSync(errFile, { force: true });
      // Windows 上必须脱离调用方控制台，否则后续命令的 Ctrl+C 会把看板一起停掉。工作目录不放在插件目录里（同回放服务）。
      child = spawn(process.execPath, [path.join(boardDir, 'server.mjs'), '--runs', RUNS_ROOT, '--config', USER_CONFIG, '--idle-min', '30'], {
        cwd: RUNS_ROOT, detached: true, stdio: 'ignore', windowsHide: true,
      });
      child.once('error', (error) => { spawnError = error; });
      child.once('exit', (code) => { exited = `exit code ${code}`; });
      child.unref();
    } catch (error) { fail(error.message); }
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      found = await liveBoard(Math.max(1, Math.min(1000, deadline - Date.now())));
      lock = found.state === 'ready' ? found.lock : null;
      if (lock) break;
      if (spawnError || exited) fail(spawnError?.message || exited, child.pid);
      await sleep(Math.max(0, Math.min(100, deadline - Date.now())));
    }
    if (!lock) fail(reason, child.pid);
  }
  const session = o.session ?? CLAUDE_SESSION;
  const url = records.boardUrl(lock, session);
  process.stdout.write(JSON.stringify({ enabled: true, url, started }, null, 2) + '\n');
}

// 所有协作方都报告，仅被等级引用的协作方影响总体结果。
async function cmdCheck(o) {
  const cwd = o.cwd ? resolveDir(o.cwd) : process.cwd();
  const cfg = load(o.cwd ? cwd : null);
  const language = resolveLanguage({ configFile: USER_CONFIG });
  if (o.agent) o.agent = resolveAgentAlias(o.agent, cfg, true);
  if (o.agent && !Object.hasOwn(cfg.agents, o.agent)) die(unknownAgentError('--agent', o.agent, cfg));
  const nodeOk = Number(process.versions.node.split('.')[0]) >= 18;
  const git = spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true });
  const gitVersion = git.status === 0 ? git.stdout.trim() : null;
  const [major, minor] = (/(\d+)\.(\d+)/.exec(gitVersion || '') || []).slice(1).map(Number);
  const gitOk = major > 2 || (major === 2 && minor >= 25);
  const [total_gb, available_gb] = (process.env.FOREMAN_TEST_MEMORY
    ? process.env.FOREMAN_TEST_MEMORY.split(',').map(Number)
    : [os.totalmem() / 1024 ** 3, os.freemem() / 1024 ** 3]).map((gb) => Math.round(gb * 10) / 10);
  const result = {
    ok: nodeOk,
    language: languageFields(language),
    node: { ok: nodeOk, version: process.version, fix: nodeOk ? null : M.fixNode(process.version) },
    git: { ok: gitOk, version: gitVersion, fix: gitOk ? null : M.fixGit(gitVersion) },
    // 只影响桌面版终端面板里的实时查看，不计入总体结果
    watch: { ok: isAscii(path.join(RUNS_ROOT, 'watch.mjs')), launcher: path.join(RUNS_ROOT, 'watch.mjs'), fix: isAscii(path.join(RUNS_ROOT, 'watch.mjs')) ? null : M.fixLauncherNotAscii },
    memory: { total_gb, available_gb, enough: total_gb >= 8 && (process.platform === 'darwin' || available_gb >= 2), web: cfg.dispatch.watch.web },
    agents: {},
  };
  const variants = new Map(), usedModes = new Map();
  for (const [scene, modules] of Object.entries(cfg.scene_modules)) for (const { module, cell, at: flatAt, item } of eachEntry(modules)) {
    // 位置和总配置的 used_at 一样写成 modules.<场景>.<模块>.<格子>[序号]；场景里只列和 default 不同的格子，继承来的不重复列
    if (scene !== 'default' && !Object.hasOwn(cfg.scene_diff[scene]?.[module] || {}, cell)) continue;
    const at = flatAt.replace('modules.', `modules.${scene}.`);
    const mode = module === 'image' ? 'run' : module;
    usedModes.set(item.agent, new Set([...(usedModes.get(item.agent) || []), mode]));
    // agy 格子不写 effort 也要核对：多档族必须指定，单档族可自动选择。
    const agy = cfg.agents[item.agent]?.type === 'agy cli';
    if (item.effort == null && !agy) continue;
    const model = item.model || cfg.agents[item.agent].model, variant = item.effort ?? 'default';
    if (!variants.has(item.agent)) variants.set(item.agent, []);
    const list = variants.get(item.agent);
    const existing = list.find((v) => v.model === model && v.variant === variant);
    if (existing) existing.used_at.push(at);
    else list.push({ model, variant, used_at: [at] });
  }
  // 只在要核对推理强度时才读清单。
  const readCatalog = catalogReader();
  for (const [name, agent] of Object.entries(cfg.agents)) {
    if (!o.agent || o.agent === name) result.agents[name] = { ...await adapters[agent.type].check(name, agent, variants.get(name) || [], () => readCatalog(agent), [...(usedModes.get(name) || [])], cwd,
      ...(agent.type === 'agy cli' ? [!!o.reprobe] : [])), type: agent.type };
  }
  const referenced = new Set(Object.values(cfg.scene_modules).flatMap((modules) => eachEntry(modules).map(({ item }) => item.agent)));
  result.ok = nodeOk && !cfg.scenes.problems.length && Object.entries(result.agents).every(([name, agent]) => !referenced.has(name) || agent.ok);
  result.summary = buildSummary(cfg, adapters, result.agents, o['keep-backup'], language);
  if (legacyPluginEnabled(cwd)) result.summary.warnings.push({ kind: 'legacy_plugin_enabled', message: M.warnLegacyPlugin });
  const files = findLegacyCommands(USER_CONFIG, cwd).map(({ file, lines }) => ({ file, lines }));
  if (files.length) result.summary.warnings.push({ kind: 'legacy_commands', files, message: M.warnLegacyCommands(M.list(files.map(({ file }) => file))) });
  // 通用汇总跳过空 effort；agy 的未指定档位也可能是逐格错误。
  for (const modules of Object.values(result.summary.scene_modules)) for (const { item } of eachEntry(modules)) {
    if (item.type !== 'agy cli' || item.effort != null) continue;
    const problem = result.agents[item.agent]?.efforts.find((e) => e.model === item.model && e.variant === 'default' && !e.ok)?.error;
    if (problem) Object.assign(item, { ok: false, problem });
  }
  process.stdout.write(o.format === 'md'
    ? environmentReport(result, detectEnvironment(adapters, cfg.agents), cfg.agents) + '\n' + configReport(cfg, result.summary, result.agents, language)
    : JSON.stringify(result, null, 2) + '\n');
  process.exitCode = result.ok ? 0 : 1;
}

// 同一种工具、同一个可执行文件和配置目录的清单只读一次。
function catalogReader() {
  const catalogs = new Map();
  return (agent) => {
    const key = `${agent.type}\0${agent.bin ?? ''}\0${agent.config_dir ?? ''}`;
    if (!catalogs.has(key)) catalogs.set(key, adapters[agent.type].catalog(agent));
    return catalogs.get(key);
  };
}

// 本机能用的模型和推理强度清单：Codex、opencode 和 pi 读本机清单，API 读厂商的 /models（不含推理强度）。
async function cmdModels(o) {
  const cfg = load(null);
  const out = { tools: {}, api: {}, agents: {} };
  const readCatalog = catalogReader();
  for (const type of ['codex cli', 'opencode cli', 'pi cli', 'agy cli', 'codebuddy cli']) {
    out.tools[type] = readCatalog(Object.values(cfg.agents).find((a) => a.type === type) || { type });
  }
  for (const [name, agent] of Object.entries(cfg.agents)) if (agent.type === 'api') out.api[name] = await adapters.api.catalog(agent, name);
  // 配置里每个协作方的模型在不在它自己那个可执行文件的清单里，在的话支持哪些推理强度；不在的给出最接近的写法。
  const entries = Object.values(cfg.scene_modules).flatMap(eachEntry);
  for (const [name, agent] of Object.entries(cfg.agents)) {
    const cat = agent.type === 'api' ? out.api[name] : readCatalog(agent);
    const model = agent.model ?? adapters[agent.type].status(agent).model ?? null;
    const found = cat.ok ? cat.models.find((m) => m.id === model || agent.type === 'agy cli' && Object.values(m.ids).includes(model)) : null;
    out.agents[name] = { type: agent.type, model, configured_models: [...new Set([model, ...entries.filter(({ item }) => item.agent === name).map(({ item }) => item.model || model)].filter(Boolean))],
      listed: cat.ok && model ? !!found : null, efforts: found?.efforts ?? null,
      closest: cat.ok && model && !found ? closestMatches(model, cat.models.map((m) => m.id)) : [] };
  }
  process.stdout.write(o.format === 'md' ? modelsReport(out) : JSON.stringify(out, null, 2) + '\n');
}

function cmdTiers(o) {
  const tiers = loadTiers();
  const cfg = load(o.cwd ? resolveDir(o.cwd) : null);
  // 没写模型的协作方用它自己配置里的模型（比如 Codex 的 config.toml），和 config 输出一致
  const agentModel = (name) => cfg.agents[name].model || adapters[cfg.agents[name].type].status(cfg.agents[name]).model;
  const configured = () => Object.values(cfg.scene_modules).flatMap((modules) => eachEntry(modules).map(({ item }) => item.model || agentModel(item.agent))).filter(Boolean);
  const names = [...new Set([...(o.model ?? []), ...(o.all ? Object.keys(tiers?.models ?? {}) : o.model?.length ? [] : configured())])];
  const models = names.map((name) => ({ ...tierOf(name, { tiers }), name }));
  if (o.all) {
    const order = { strong: 0, mid: 1, weak: 2 };
    models.sort((a, b) => (order[a.tier] ?? 3) - (order[b.tier] ?? 3) || (b.overall ?? -Infinity) - (a.overall ?? -Infinity));
  }
  const result = { as_of: tiers?.as_of ?? null, thresholds: tiers?.thresholds ?? null, models };
  if (o.format !== 'md') { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); return; }
  const rows = models.map((model) => [model.display, M.tierNames[model.tier ?? 'unrated'], model.overall ?? '—',
    M.list(model.strengths.map((dim) => M.dimNames[dim])) || '—',
    M.list(model.weaknesses.map(({ dim, level }) => M.tierWeakness(M.dimNames[dim], level))) || '—',
    // 评过档却没有综合分的是旧档位表沿用下来的条目
    !model.source ? '—' : model.overall == null ? M.tierLegacySource(model.source, model.checked) : `${model.source} ${model.checked}`]);
  const escape = (value) => String(value).replaceAll('|', '\\|').replace(/\r?\n/g, '<br>');
  process.stdout.write([M.tierHeaders, M.tierHeaders.map(() => '---'), ...rows].map((row) => `| ${row.map(escape).join(' | ')} |`).join('\n') + '\n');
}

const { cmd, opts } = parseArgs(process.argv.slice(2));
if (cmd === 'agy-guard') {
  const { manageGuard } = await import('./adapters/agy-setup.mjs');
  try { process.stdout.write(JSON.stringify(await manageGuard(opts.action), null, 2) + '\n'); }
  catch (e) { die(e.message); }
  process.exit(0);
}
// 上限一天：再大的数会让到期时刻超出 Date 的范围
if (opts['queue-timeout'] !== undefined && (!Number.isFinite(Number(opts['queue-timeout'])) || Number(opts['queue-timeout']) < 0 || Number(opts['queue-timeout']) > 1440)) die(M.queueTimeoutInvalid);
if (['config', 'check', 'models', 'tiers'].includes(cmd) && opts.format !== undefined && !['json', 'md'].includes(opts.format)) die(M.reportFormatInvalid);
// 新建任务组时组名只用 ASCII：实时查看要把它写进终端命令，桌面版的终端面板只接受 ASCII 命令。
if (['run', 'discuss', 'resume', 'review', 'image', 'plan'].includes(cmd) && opts.group != null && !/^[A-Za-z0-9._-]{1,64}$/.test(opts.group)) die(M.badGroupName(opts.group));
const statsOf = (meta) => adapters[agentTypeOf(meta)]?.stats?.(meta.session_id, meta.started_at);
const commands = { run: cmdRun, discuss: cmdDiscuss, resume: cmdResume, review: cmdReview, image: cmdImage, plan: (o) => cmdPlan(o, load, adapters), submit: (o) => cmdSubmit(o, load), judge: cmdJudge, stats: (o) => cmdStats(o, statsOf), tiers: cmdTiers, status: (o) => cmdStatus(o, statsOf, CONFIG), watch: (o) => cmdWatch(o, load), board: cmdBoard, config: cmdConfig, check: cmdCheck, models: cmdModels, 'model-notes': cmdModelNotes, cancel: (o) => cmdCancel(o, statsOf), 'await-busy': (o) => cmdAwaitBusy(o, CONFIG, load), assets: cmdAssets };
if (!commands[cmd]) die(M.usage);
await commands[cmd](opts);
