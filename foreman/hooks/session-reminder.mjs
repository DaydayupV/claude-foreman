#!/usr/bin/env node
// SessionStart 钩子：会话开始（包括恢复和上下文压缩之后）时提醒 Claude 何时加载 dispatch skill，
// 并附上偏好文件和模型特长文档。skill 是否加载全靠 Claude 自己判断，项目里有更贴合的领域 skill 时容易漏掉；
// 偏好文件又只在 skill 加载后才会被读到，所以直接在会话开始时带上。
// 只读文件，不 import 主脚本，避免触发它首次运行时生成配置文件。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { legacyPluginEnabled } from '../skills/dispatch/scripts/command-migration.mjs';
import { instructionsDir, resolveLanguage, userConfigFile } from '../skills/dispatch/scripts/language.mjs';
import { MESSAGES } from '../skills/dispatch/scripts/messages.mjs';
import { isObject, processStartTimes } from '../skills/dispatch/scripts/util.mjs';

const HOME_DIR = path.join(os.homedir(), '.claude', 'foreman');
const LEGACY_CONFIG = process.env.CODEX_BRIDGE_CONFIG || path.join(os.homedir(), '.claude', 'codex-bridge.json');
// 装好 foreman 后脚本还没运行过时，新位置还是空的，先读改名前（codex-bridge）的文件；脚本第一次运行时会把它们搬过来。
const pick = (file, legacy) => (fs.existsSync(file) || !fs.existsSync(legacy) ? file : legacy);
const CUSTOM_CONFIG = process.env.FOREMAN_CONFIG || process.env.CODEX_BRIDGE_CONFIG;
const USER_CONFIG = userConfigFile();
const READ_CONFIG = CUSTOM_CONFIG || pick(USER_CONFIG, LEGACY_CONFIG);
const USER_PREFS = pick(path.join(path.dirname(READ_CONFIG), 'preferences.md'), path.join(path.dirname(LEGACY_CONFIG), 'codex-bridge.md'));
const MODEL_NOTES = path.join(path.dirname(USER_CONFIG), 'models.md');
const MAX_PREFS_CHARS = 4000; // 每份文件最多带这么多字，防止文件太长挤占上下文

const readText = (file) => { try { return fs.readFileSync(file, 'utf8').replace(/^﻿/, '').trim(); } catch { return ''; } };
const readJson = (file) => { try { return JSON.parse(readText(file)); } catch { return null; } };

const CONFIRM_POINTS = { discuss: ['start', 'adopt'], run: ['start'], review: ['start', 'adopt'] };
const CONFIRM_TOGGLES = ['auto', 'ask'];
const CONFIRM_MODES = [...CONFIRM_TOGGLES, 'simple', 'normal', 'complex'];

function resolveConfirm(raw) {
  const preset = CONFIRM_TOGGLES.includes(raw) ? raw : undefined;
  const valid = isObject(raw) && Object.entries(raw).every(([key, value]) => {
    if (key === 'roles' || key === 'image') return CONFIRM_TOGGLES.includes(value);
    return Object.hasOwn(CONFIRM_POINTS, key) && isObject(value)
      && Object.entries(value).every(([point, mode]) => CONFIRM_POINTS[key].includes(point) && CONFIRM_MODES.includes(mode));
  });
  const confirm = valid ? raw : {};
  return {
    starts: Object.keys(CONFIRM_POINTS).map((module) => [module, preset ?? confirm[module]?.start ?? 'auto']),
    image: preset ?? confirm.image ?? 'ask',
  };
}

const REMINDERS = {
  zh: {
    noAgentsReminder: (file) => `foreman 插件已启用，但配置（${file}）里还没有任何协作方，执行、审查和讨论都由 Claude 自己做。在合适的时候用一句话建议用户运行 /foreman:setup，接入 Codex、opencode、pi、agy、CodeBuddy 或 API 模型。`,
    startAllAuto: '主动发起的派活、讨论和审查直接做（用户配置里开始前不用确认），派出后在回复正文里告诉用户一句。',
    startAllAsk: '主动发起派活、讨论或审查之前，先问用户要不要做（用户配置里开始前要确认）；用户自己点名的照做。',
    startMixed: (list) => `主动发起派活、讨论或审查之前，按用户配置的开始前确认（dispatch.confirm）：${list}要先问用户；其余直接做，派出后在回复正文里告诉用户一句；用户自己点名的照做。`,
    startPart: (module, mode) => `${({ discuss: '讨论', run: '执行', review: '审查' })[module]}${({ ask: '每次', simple: ' 1 级及以上', normal: ' 2 级及以上', complex: ' 3 级' })[mode]}`,
    startSeparator: '、',
    intro: (startReminder, imageAuto) => `foreman 插件已启用。下面三个时刻，先加载 \`foreman:dispatch\` skill（已经加载、内容还在上下文里时不用重新加载），按其中的定级判断这一阶段是 0 级（你自己处理、不调用脚本）还是 1–3 级（按配置交给谁），1–3 级时再读它点名的文件：
1. 给出方案建议、研究方向、设计选型或计划之前，包括用户只是来要建议的时候。
2. 动手做执行类编码工作之前（实现功能、批量修改、写脚本、重构、修 bug、性能优化等，包括用户同意你开始改代码的那一刻），以及要生成或编辑图片、要画角色、场景、插画风图标这类图形内容时（哪怕最后交付的是 SVG、HTML、canvas 或动画）。${imageAuto ? '图形内容走图像模块：每个新的图形交付物开工前，按用户配置的 dispatch.confirm.image=auto 由你选路线，在回复正文写明路线和理由后直接开工（仍要停下来问的情况见 image.md），不用 run 出图。' : '图形内容走图像模块：每个新的图形交付物开工前先弹窗让用户选路线（开始前节点设成不问也要弹），不用 run 出图。'}
3. 交付改动之前，不论改动是协作方做的还是你自己做的。
用户点名要派活、讨论或审查时直接发起，不做 0 级判断。不要为了省事把做法明确的小功能、小脚本算成 0 级。
${startReminder}
项目自带的领域 skill 照常使用：领域 skill 管怎么做，dispatch skill 管由谁来做、要不要先讨论、做完怎么验收和审查。调用协作方（Codex、opencode、pi、agy、CodeBuddy、API 模型）只能通过该 skill 的脚本。`,
    prefsUser: (file, text) => `用户偏好文件 ${file}（在插件的硬规则以内调整做法，和 skill 冲突时以它为准；必选、材料外发、只读、要不要弹窗确认（只看用户配置）和席位上限不受偏好文件影响）：\n${text}`,
    prefsProject: (file, text) => `项目偏好文件 ${file}（和用户偏好冲突时以它为准，场景块有就只用它的；同样只在插件的硬规则以内调整做法，必选、材料外发、只读、要不要弹窗确认（只看用户配置）和席位上限不受偏好文件影响）：\n${text}`,
    modelNotes: (file, text) => `模型特长文档 ${file}（各模型的擅长和短处。标题是模型名，可以只写一部分或用逗号并列几个：写出的每一段按顺序出现在模型名里就算对得上，版本号按前缀比；几节都对得上时都读，说法冲突时以更具体的为准。挑人、写任务说明、验收、权衡审查和讨论意见时参考，问题成不成立仍以核实为准）：\n${text}`,
    truncated: '（内容过长，后面已截断，完整内容请读原文件）',
    unfinishedHeading: '当前项目里有执行没有正常结束的协作方任务，可能需要处理：',
    unfinishedRun: (m, status) => `- ${m.id}｜${m.mode}｜${m.title || '-'}｜${status}`,
    unfinishedStatuses: { interrupted: '调度进程已退出，没有结果', quota_exhausted: '额度用完', auth_failed: '认证失败，要重新登录', stalled: '卡死已终止', timeout: '超时已终止', needs_input: '等人回答，已结束' },
    unfinishedFooter: '用 status --run <run_id> 查看详情，再决定续接、重来还是放弃。用户决定放弃、或者已经另外处理了的，运行 cancel --run <run_id> 标记为已处理，以后不再提醒。用户没提起时，在合适的时候简短告诉用户一句。',
    firstUse: (file) => `用户还没有用过本插件（没有配置文件 ${file}）。在合适的时候用一句话建议用户运行 /foreman:setup：它会检测本机有哪些工具（Codex、opencode、pi、agy、CodeBuddy、API key），列出能用的模型，按用户的选择配好由谁讨论、执行和审查。`,
  },
  en: {
    noAgentsReminder: (file) => `The foreman plugin is enabled, but the config (${file}) has no agents yet, so Claude does hands-on work, reviews and discussions itself. At a suitable moment, suggest in one sentence that the user run /foreman:setup to add Codex, opencode, pi, agy, CodeBuddy or API models.`,
    startAllAuto: 'Start handoffs, discussions and reviews on your own directly (the user config asks for no confirmation before starting), and once started, say so to the user in one sentence of reply text.',
    startAllAsk: 'Before starting a handoff, discussion or review on your own, ask the user whether to go ahead (the user config asks for confirmation before starting); do what the user names directly.',
    startMixed: (list) => `Before starting a handoff, discussion or review on your own, ask the user first where the user config's confirmation before starting (dispatch.confirm) says so: ${list}; start the rest directly and say so in one sentence of reply text; do what the user names directly.`,
    startPart: (module, mode) => `${({ discuss: 'discussions', run: 'handoffs', review: 'reviews' })[module]} ${({ ask: 'every time', simple: 'at level 1 and up', normal: 'at level 2 and up', complex: 'at level 3' })[mode]}`,
    startSeparator: ', ',
    intro: (startReminder, imageAuto) => `The foreman plugin is enabled. At these three moments, load the \`foreman:dispatch\` skill first (no need to load it again while its content is still in context), use its levels to decide whether this stage is level 0 (you handle it yourself without calling the script) or levels 1–3 (it goes to whoever the config says), and at levels 1–3 read the files it names:
1. Before giving design suggestions, research directions, technology choices or plans, including when the user only asks for advice.
2. Before starting hands-on coding work (implementing features, bulk changes, scripts, refactoring, bug fixes, performance work, and so on, including the moment the user agrees you can start changing code), and when an image needs to be generated or edited, or illustrated content such as characters, scenes or illustrated icons has to be drawn (even when the deliverable is SVG, HTML, canvas or an animation). ${imageAuto ? 'Graphics go through the image module: before work starts on each new graphic deliverable, pick the route yourself (the user config sets dispatch.confirm.image to auto), state the route and why in your reply and go ahead (image.md lists when to still stop and ask), and never generate images through run.' : 'Graphics go through the image module: before work starts on each new graphic deliverable, have the user choose the route in a pop-up (even when the start points are set not to ask), and never generate images through run.'}
3. Before delivering changes, whether an agent or you made them.
When the user names a handoff, discussion or review, start it without a level 0 check. Don't count a small feature or script with a settled approach as level 0 just to save effort.
${startReminder}
Keep using the project's own domain skills as usual: domain skills say how to do the work, the dispatch skill decides who does it, whether to discuss first, and how it gets checked and reviewed. Agents (Codex, opencode, pi, agy, CodeBuddy, API models) may only be called through that skill's script.`,
    prefsUser: (file, text) => `User preference file ${file} (adjusts how things are done within the plugin's hard rules and wins over the skill where they conflict; required seats, sending material out, read-only, whether to confirm in a pop-up (set only in the user config) and the seat limit can't be changed by preference files):\n${text}`,
    prefsProject: (file, text) => `Project preference file ${file} (wins over the user preferences where they conflict, and its scene block, if any, replaces the user's; it too only adjusts things within the plugin's hard rules: required seats, sending material out, read-only, whether to confirm in a pop-up (set only in the user config) and the seat limit can't be changed by preference files):\n${text}`,
    modelNotes: (file, text) => `Model notes ${file} (each model's strengths and weaknesses. Headings are model names, possibly partial or several separated by commas: a heading fits a model when each of its parts appears in the model name in the same order, versions matching by prefix; read every section that fits, and where they disagree the more specific one wins. Consult them when picking agents, writing briefs, accepting work and weighing review and discussion points; whether a finding holds still rests on verification):\n${text}`,
    truncated: '(Truncated because it is long; read the file for the rest)',
    unfinishedHeading: 'Some agent runs in this project did not finish normally and may need attention:',
    unfinishedRun: (m, status) => `- ${m.id} | ${m.mode} | ${m.title || '-'} | ${status}`,
    unfinishedStatuses: { interrupted: 'the dispatcher exited, no result', quota_exhausted: 'quota used up', auth_failed: 'authentication failed, sign in again', stalled: 'stuck and stopped', timeout: 'timed out and stopped', needs_input: 'waiting for an answer, stopped' },
    unfinishedFooter: "Use status --run <run_id> for details, then decide whether to resume, start over or drop it. Once the user drops one, or it has been handled another way, run cancel --run <run_id> to mark it handled so it isn't listed again. If the user hasn't brought it up, mention it to them briefly at a suitable moment.",
    firstUse: (file) => `The user hasn't used this plugin yet (there's no config file ${file}). At a suitable moment, suggest in one sentence that they run /foreman:setup: it detects which tools this machine has (Codex, opencode, pi, agy, CodeBuddy, API keys), lists the models available, and sets up who discusses, does and reviews the work the way the user chooses.`,
  },
};

function unfinishedRuns(root, cwd) {
  if (!cwd || !fs.existsSync(root)) return [];
  const directoryKey = (dir) => {
    const resolved = path.resolve(dir);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const runs = fs.readdirSync(root).map((id) => readJson(path.join(root, id, 'meta.json'))).filter(Boolean);
  const resumed = new Set(runs.map((m) => m.parent).filter(Boolean));
  const now = Date.now();
  const candidates = runs.filter((m) => {
    if (!m.cwd || directoryKey(m.cwd) !== directoryKey(cwd) || resumed.has(m.id) || m.dismissed_at) return false;
    const age = now - new Date(m.started_at).getTime();
    if (!(age >= 0 && age <= 7 * 86400000)) return false;
    if (m.status === 'running') {
      const status = readJson(path.join(root, m.id, 'result.json'))?.status;
      if (status) m.status = status;
      else try { process.kill(m.pid, 0); } catch { m.status = 'interrupted'; }
    }
    return true;
  });
  // 只有执行任务会因为中断被提醒，讨论和审查不用查。
  const running = candidates.filter((m) => m.status === 'running' && (m.kind || (m.mode === 'review' ? 'review' : 'exec')) === 'exec');
  if (running.length) {
    const times = processStartTimes(running.map((m) => m.pid), { timeoutMs: 3000 });
    for (const m of running) {
      const started = times.get(m.pid);
      // 查询期间 runner 可能刚写好结果退出、进程号又被复用，先以结果为准。
      if (started != null && started > Date.parse(m.started_at)) m.status = readJson(path.join(root, m.id, 'result.json'))?.status || 'interrupted';
    }
  }
  return candidates.filter((m) => {
    // 等输入的任务也要交回问题；其他异常仍只提醒执行任务。
    if (m.status !== 'needs_input' && (m.kind || (m.mode === 'review' ? 'review' : 'exec')) !== 'exec') return false;
    return ['interrupted', 'quota_exhausted', 'auth_failed', 'stalled', 'timeout', 'needs_input'].includes(m.status);
  }).sort((a, b) => new Date(b.started_at) - new Date(a.started_at)).slice(0, 5);
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  let event;
  try { event = JSON.parse(input); } catch { /* 没有输入时只带用户级偏好 */ }
  const cwd = typeof event?.cwd === 'string' ? event.cwd : null;

  const { setting, language, locale, source, detail } = resolveLanguage({ configFile: USER_CONFIG });
  const t = REMINDERS[language];
  const config = readJson(READ_CONFIG);
  const header = [`foreman language: ${locale} · instructions: ${instructionsDir(locale)}${path.sep}`];
  const userMessages = [];
  if (event?.source === 'compact') header.push(MESSAGES[language].sessionCompact);
  if (setting === null && (!fs.existsSync(USER_CONFIG) || isObject(config))) {
    const languageNotice = (m) => m.sessionLanguage(locale, m.languageSource(source, detail));
    header.push(languageNotice(MESSAGES[language]));
    userMessages.push(languageNotice(MESSAGES.en), languageNotice(MESSAGES.zh));
  }
  if (legacyPluginEnabled(cwd)) userMessages.push(MESSAGES.en.warnLegacyPlugin, MESSAGES.zh.warnLegacyPlugin);
  // 只认用户配置，写法不合法时按缺省处理。
  const { starts, image } = resolveConfirm(config?.dispatch?.confirm);
  const needsConfirm = starts.filter(([, mode]) => mode !== 'auto');
  const startReminder = !needsConfirm.length ? t.startAllAuto
    : starts.every(([, mode]) => mode === 'ask') ? t.startAllAsk
      : t.startMixed(needsConfirm.map(([module, mode]) => t.startPart(module, mode)).join(t.startSeparator));

  const legacyAgent = config && ['auto_dispatch', 'codex_bin', 'model', 'max_parallel', 'sandbox', 'approval'].some((key) => Object.hasOwn(config, key));
  const noAgents = config && !Object.keys(config.agents || {}).length && !legacyAgent;
  const parts = [header.join('\n'), noAgents ? t.noAgentsReminder(READ_CONFIG) : t.intro(startReminder, image === 'auto')];
  // 配置文件在脚本第一次运行时生成，没有它说明用户还没真正用过插件。
  if (!fs.existsSync(READ_CONFIG)) parts.push(t.firstUse(READ_CONFIG));
  const files = [[USER_PREFS, t.prefsUser]];
  if (cwd) files.push([pick(path.join(cwd, '.claude', 'foreman.md'), path.join(cwd, '.claude', 'codex-bridge.md')), t.prefsProject]);
  files.push([MODEL_NOTES, t.modelNotes]);
  for (const [file, render] of files) {
    let text = readText(file);
    if (!text) continue;
    if (text.length > MAX_PREFS_CHARS) text = `${text.slice(0, MAX_PREFS_CHARS)}\n${t.truncated}`;
    parts.push(render(file, text));
  }

  // 新键存在就以它为准（写成 null 表示用默认目录），没有新键才看迁移前的旧键。
  const runsDir = config?.dispatch && Object.hasOwn(config.dispatch, 'runs_dir') ? config.dispatch.runs_dir : config?.runs_dir;
  const runsRoot = process.env.FOREMAN_RUNS_DIR || process.env.CODEX_RUNS_DIR || runsDir || pick(path.join(HOME_DIR, 'runs'), path.join(os.homedir(), '.claude', 'codex-runs'));
  let unfinished = [];
  try { unfinished = unfinishedRuns(runsRoot, cwd); } catch { /* 记录目录读不了时仍输出会话提醒 */ }
  if (unfinished.length) parts.push([
    t.unfinishedHeading,
    ...unfinished.map((m) => t.unfinishedRun(m, t.unfinishedStatuses[m.status])),
    t.unfinishedFooter,
  ].join('\n'));

  process.stdout.write(JSON.stringify({
    ...(userMessages.length ? { systemMessage: userMessages.join('\n') } : {}),
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: parts.join('\n\n') },
  }));
});
