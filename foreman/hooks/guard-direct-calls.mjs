#!/usr/bin/env node
// PreToolUse 钩子：拦下直接调用 codex exec / codex review / opencode run / pi / agy / codebuddy 跑模型的 Bash 和 PowerShell 命令，
// 要求改走 cli.mjs；也拦下在前台运行（或在命令里用 & 放到 shell 后台）的派发命令，要求用 run_in_background 重发。
// 退出码 2 会阻止这次调用，并把 stderr 的内容反馈给 Claude。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveLanguage } from '../skills/dispatch/scripts/language.mjs';
import { backgroundTasksOff } from '../skills/dispatch/scripts/background.mjs';
import { absolute, base, cliCalls, splitSegments, stripHeredocs, tokensOf } from './shell-words.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(HERE, '..');
const SCRIPT = path.join(PLUGIN_ROOT, 'skills', 'dispatch', 'scripts', 'cli.mjs');

const MESSAGES = {
  zh: `已拦截：不要直接调用 codex exec / codex review / opencode run / pi / agy / codebuddy。协作方的调用都必须通过 foreman 插件的脚本：
  node "${SCRIPT}" <run|discuss|review|resume|plan|submit|image> ...
用法见 foreman:dispatch skill。测试、验收和一次性问答也一样，只读问答用 discuss。
如果是脚本本身满足不了的需求（比如沙箱导致协作方无法运行），停下来把情况告诉用户，由用户决定，不要设法绕过。`,
  en: `Blocked: don't call codex exec / codex review / opencode run / pi / agy / codebuddy directly. Every call to an agent must go through the foreman plugin's script:
  node "${SCRIPT}" <run|discuss|review|resume|plan|submit|image> ...
See the foreman:dispatch skill. This applies to tests, checks and one-off questions too; use discuss for read-only questions.
If the script can't do what's needed (for example a sandbox stops an agent from running), stop and tell the user so they can decide. Don't look for a way around it.`,
};

// 派发命令前台运行时：Claude 会一直挂着等，用户点名派出的也一样。在后台运行才有完成通知把它叫醒
const FOREGROUND = {
  zh: (sub) => `已拦截：foreman 的派发命令（这次是 ${sub}）要在后台运行，任务结束时完成通知会把你叫醒，用户点名派出的也一样。把这条命令原样重发，工具参数加上 run_in_background: true，命令里不要用 & 放到后台。启动后读一次输出的开头几行，在回复里告诉用户已派出；之后还有不依赖结果的事就接着做，没有就结束这一轮回复，不要在前台等。`,
  en: (sub) => `Blocked: foreman's dispatch commands (${sub} here) run in the background, so a completion notice wakes you when the work finishes, including handoffs the user asked for by name. Send the same command again with the tool parameter run_in_background: true, and don't put it in the background with & inside the command. After it starts, read the first lines of its output once and tell the user it was handed off; then do other work that doesn't need the result, or end your turn. Don't wait in the foreground.`,
};
// 要在后台运行、结束时靠完成通知叫醒 Claude 的子命令；config、check、plan、status、board、submit 这类马上结束的不管
const BACKGROUND = new Set(['run', 'resume', 'discuss', 'review', 'image', 'await-busy']);

// 只认这个插件自己的 cli.mjs：开发和测试时用别的副本在前台跑假协作方的命令照常放行。
// 比较前统一斜杠，Windows 上把 Git Bash 的 /c/ 换成 c:/、不分大小写；没展开的 CLAUDE_PLUGIN_ROOT 换成插件目录
function comparable(p) {
  let s = String(p).replace(/\\/g, '/');
  if (process.platform === 'win32') s = s.replace(/^\/([a-z])(?=\/|$)/i, '$1:');
  s = path.posix.normalize(s);
  return process.platform === 'win32' ? s.toLowerCase() : s;
}
function ownScript(script, cwd) {
  let s = script.replace(/\$\{CLAUDE_PLUGIN_ROOT\}|\$env:CLAUDE_PLUGIN_ROOT\b|\$CLAUDE_PLUGIN_ROOT\b|%CLAUDE_PLUGIN_ROOT%/gi, () => PLUGIN_ROOT);
  if (!absolute(s)) s = path.resolve(typeof cwd === 'string' && cwd ? cwd : process.cwd(), s);
  return comparable(s) === comparable(SCRIPT);
}

// 前台运行（或用 & 放到 shell 后台）的派发命令的子命令；没有时为 null。
// Claude Code 关掉了后台任务时工具没有 run_in_background，只能前台运行，一律放行
function foregroundDispatch(event) {
  const input = event.tool_input;
  if (event.tool_name && !['Bash', 'PowerShell'].includes(event.tool_name)) return null;
  if (backgroundTasksOff()) return null;
  for (const call of cliCalls(input.command)) {
    if (!BACKGROUND.has(call.sub) || call.help || !ownScript(call.script, event.cwd)) continue;
    if (input.run_in_background !== true || call.ampersand) return call.sub;
  }
  return null;
}

const CODEX_SUBCOMMANDS = new Set(['exec', 'e', 'review']);
// pi 除了下面这些用法都会运行模型：查询类参数（要在 -- 之前），以及放在第一个位置的管理类子命令。
const PI_QUERY_FLAGS = new Set(['--version', '-v', '--help', '-h', '--list-models', '--export']);
const PI_ADMIN = new Set(['install', 'remove', 'uninstall', 'update', 'list', 'config', 'auth', 'mcp']);
// 带一个值的选项：值不能当成子命令或查询参数。
const PI_VALUE_OPTIONS = new Set(['--provider', '--model', '--api-key', '--system-prompt', '--append-system-prompt', '--mode', '--session', '--session-id',
  '--fork', '--session-dir', '--name', '-n', '--models', '--tools', '-t', '--exclude-tools', '-xt', '--thinking', '--extension', '-e', '--skill',
  '--prompt-template', '--theme', '--use-theme', '--tui-mode']);
const PI_ENTRY = /pi-coding-agent[\\/]dist[\\/](bundle[\\/])?cli\.js$/i;
const CB_ENTRY = /@tencent-ai[\\/]codebuddy-code[\\/]bin[\\/](codebuddy|cbc)$/i;
// codebuddy 也一样：查询类参数和管理类子命令不算跑模型，其余都算（-p 是最常见的跑模型的写法）。
const CB_QUERY_FLAGS = new Set(['--version', '-V', '-v', '--help', '-h']);
const CB_ADMIN = new Set(['config', 'mcp', 'sandbox', 'plugin', 'project', 'doctor', 'update', 'install', 'cleanup', 'daemon',
  'ps', 'logs', 'attach', 'kill', 'stop', 'rm', 'respawn', 'agents', 'auto-mode']);
const CB_VALUE_OPTIONS = new Set(['--output-format', '--input-format', '--json-schema', '--model', '--fallback-model', '--effort',
  '--session-id', '--max-turns', '--system-prompt', '--system-prompt-file', '--append-system-prompt', '--prompt-vars-file',
  '--setting-sources', '--settings', '--mcp-config', '--plugin-dir', '--add-dir', '--permission-mode',
  '--permission-mode-before-plan', '--subagent-permission-mode', '--tools', '--allowedTools', '--disallowedTools',
  '--channels', '--dangerously-load-development-channels', '--text-to-image-model', '--image-to-image-model',
  '--sandbox-id', '--teleport', '--name', '--exec', '--port', '--host', '--base-path', '--auth', '--header',
  '--acp-transport', '--max-budget-usd', '--autocompact', '-H']);
const CB_OPTIONAL_VALUES = new Set(['--resume', '--worktree', '-r', '-w']);
const CB_SHORT_OPTIONS = new Set(['-p', '-c', '-y', '-r', '-w', '-H']);

// CodeBuddy's npm package installs a `cbc` command too. When the `cbc` the shell would run is that
// launcher (a small text file that names codebuddy), it is CodeBuddy and gets no solver exemption;
// a COIN-OR CBC binary, or no cbc at all, keeps the exemption.
function cbcIsCodebuddy() {
  const exts = process.platform === 'win32' ? ['', '.cmd', '.ps1', '.bat', '.exe'] : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const file = path.join(dir, `cbc${ext}`);
      let stat;
      try { stat = fs.statSync(file, { throwIfNoEntry: false }); } catch { continue; }
      if (!stat?.isFile()) continue;
      if (stat.size > 65536) return false;
      try { return /codebuddy/i.test(fs.readFileSync(file, 'latin1')); } catch { return false; }
    }
  }
  return false;
}

function codebuddyRunsModel(words, bareCbc = false) {
  if (CB_ADMIN.has(words[0])) return false;
  let codebuddyOption = false, solverInput = false;
  for (let n = 0; n < words.length; n++) {
    const w = words[n], next = words[n + 1];
    if (w === '--') return true; // 后面都是提示词，不当选项解析
    // CodeBuddy 的短选项可以连写（-py）；CBC 的关键字（-presolve、-priority 等）含其他字母，不算。
    if (w.startsWith('--') || CB_SHORT_OPTIONS.has(w) || /^-[pcyrwH]{2,}$/.test(w)) codebuddyOption = true;
    if (CB_VALUE_OPTIONS.has(w) || (CB_OPTIONAL_VALUES.has(w) && next != null && !next.startsWith('-'))) { n++; continue; }
    if (CB_QUERY_FLAGS.has(w)) return false;
    if (w.toLowerCase() === '-import' && next && !next.startsWith('-')
      || !w.startsWith('-') && /\.(mps|lp)(\.(gz|bz2))?$/i.test(w)) solverInput = true;
  }
  return !bareCbc || !solverInput || codebuddyOption;
}

function piRunsModel(words) {
  if (PI_ADMIN.has(words[0])) return false;
  for (let n = 0; n < words.length; n++) {
    const w = words[n];
    if (w === '--') return true; // 后面都是提示词
    if (PI_QUERY_FLAGS.has(w)) return false;
    if (PI_VALUE_OPTIONS.has(w)) n++;
  }
  return true;
}

// 重定向（2>&1、>out.txt、2> err.txt、<in.txt、PowerShell 的 *> $null）是 shell 的，不算程序的参数；只写了符号的，
// 后面那个词是文件名。带引号的词是普通参数（'>' 会原样传给程序），所以在去掉引号之前判断
const REDIRECT = /^(?:\d*|&|\*)(?:>>?|<)(.*)$/;
function dropRedirects(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const m = /^["']/.test(tokens[i]) ? null : REDIRECT.exec(tokens[i]);
    if (!m) out.push(tokens[i]);
    else if (!m[1]) i++;
  }
  return out;
}

// agy 的查询白名单不能掩盖后面的模型参数，-- 之后也一律视为提示词。
function agyRunsModel(words) {
  if (words.length === 1 && words[0] === '--version') return false;
  return !new Set(['models', 'agents', 'changelog', 'help']).has(words[0])
    || words.slice(1).some((w) => w === '--' || /^-(?:p|i).*$/.test(w) || /^--(?:print|prompt|input-format)(?:=|$)/.test(w));
}

// npx 先跳过它自己的选项（带值的连值一起跳过），再看要运行的包：-p / --package 可以写几次，
// 写了它们时第一个非选项参数是要执行的程序名，没写时它就是包名；-c / --call 后面是一整条要执行的命令。
const NPX_VALUE_OPTIONS = new Set(['--cache', '--registry', '--userconfig', '--prefix', '-w', '--workspace', '--node-options', '--loglevel', '--script-shell']);
function npxPackage(tokens, i) {
  const unquote = (s) => (s || '').replace(/^["']|["']$/g, '');
  const pkgs = [];
  for (let n = i + 1; n < tokens.length; n++) {
    const t = unquote(tokens[n]);
    if (t === '-p' || t === '--package') { pkgs.push(unquote(tokens[++n])); continue; }
    if (t.startsWith('--package=')) { pkgs.push(t.slice('--package='.length)); continue; }
    if (t === '-c' || t === '--call') return { pkgs, rest: tokens.length, call: unquote(tokens[n + 1]) };
    if (t.startsWith('--call=')) return { pkgs, rest: tokens.length, call: unquote(tokens[n].slice('--call='.length)) };
    if (NPX_VALUE_OPTIONS.has(t)) { n++; continue; }
    if (t.startsWith('-')) continue;
    return { pkgs: pkgs.length ? pkgs : [t], rest: n + 1 };
  }
  return { pkgs, rest: tokens.length };
}

// 只看每段命令开头真正被执行的程序，文字里提到调用不算。
function callsAgentDirectly(command) {
  for (const segment of splitSegments(stripHeredocs(command))) {
    const tokens = tokensOf(segment);
    let i = 0;
    while (i < tokens.length && /^\w+=/.test(tokens[i])) i++; // 跳过 VAR=value 前缀
    // 重定向可以紧贴在程序名后面（agy>out.txt -p hi、"agy">out.txt）：先拆开，再认程序名；引号里的 > 不算。
    // 程序名末尾的数字属于程序名（agy2>out 是程序 agy2），不当成文件描述符
    const glued = /^((?:"[^"]*"|'[^']*'|[^'"<>])+?)((?:&|\*)?(?:>>?|<).*)$/.exec(tokens[i] || '');
    if (glued) tokens.splice(i, 1, glued[1], glued[2]);
    const first = base(tokens[i] || '');
    let rest;
    let opencode = false, pi = false, agy = false, codebuddy = false;
    const npx = /^npx(\.cmd)?$/.test(first) ? npxPackage(tokens, i) : null;
    if (npx?.call && callsAgentDirectly(npx.call)) return true;
    const npxRuns = (pattern) => !!npx && npx.pkgs.some((pkg) => pattern.test(pkg));
    if (/^codex(\.exe|\.cmd|\.ps1)?$/.test(first)) rest = tokens.slice(i + 1);
    else if (/^node(\.exe)?$/.test(first) && base(tokens[i + 1] || '') === 'codex.js') rest = tokens.slice(i + 2);
    else if (npxRuns(/^(@openai\/codex|codex)(@.*)?$/)) rest = tokens.slice(npx.rest);
    else if (/^opencode(\.exe|\.cmd|\.ps1)?$/.test(first)) { rest = tokens.slice(i + 1); opencode = true; }
    else if (npxRuns(/^(opencode-ai|@opencode\/cli)(@.*)?$/)) { rest = tokens.slice(npx.rest); opencode = true; }
    else if (/^pi(\.exe|\.cmd|\.ps1)?$/.test(first)) { rest = tokens.slice(i + 1); pi = true; }
    else if (/^node(\.exe)?$/.test(first) && PI_ENTRY.test((tokens[i + 1] || '').replace(/^["']|["']$/g, ''))) { rest = tokens.slice(i + 2); pi = true; }
    else if (npxRuns(/^@earendil-works\/pi-coding-agent(@.*)?$/)) { rest = tokens.slice(npx.rest); pi = true; }
    else if (/^agy(\.exe|\.cmd|\.ps1)?$/.test(first)) { rest = tokens.slice(i + 1); agy = true; }
    else if (/^(?:codebuddy|cbc)(?:-code|-lowmem|-prewarm)?(?:\.exe|\.cmd|\.ps1)?$/.test(first)) { rest = tokens.slice(i + 1); codebuddy = true; }
    else if (/^node(\.exe)?$/.test(first) && CB_ENTRY.test((tokens[i + 1] || '').replace(/^["']|["']$/g, ''))) { rest = tokens.slice(i + 2); codebuddy = true; }
    else if (npxRuns(/^@tencent-ai\/codebuddy-code(@.*)?$/)) { rest = tokens.slice(npx.rest); codebuddy = true; }
    else continue;
    const words = dropRedirects(rest).map((t) => t.replace(/^["']|["']$/g, ''));
    if (agy) { if (agyRunsModel(words)) return true; continue; }
    if (codebuddy) { if (codebuddyRunsModel(words, /^cbc(?:\.exe|\.cmd|\.ps1)?$/.test(first) && !cbcIsCodebuddy())) return true; continue; }
    if (pi) {
      if (piRunsModel(words)) return true;
      continue;
    }
    if (words.some((w) => w === '--help' || w === '-h')) continue;
    // session 等子命令后也可能出现名为 run 的参数。
    if (opencode ? words.find((w, n) => !w.startsWith('-') && words[n - 1] !== '--log-level') === 'run'
      : words.some((w) => CODEX_SUBCOMMANDS.has(w))) return true;
  }
  return false;
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  let event;
  try { event = JSON.parse(input); } catch { process.exit(0); }
  const command = event && typeof event === 'object' ? event.tool_input?.command : null;
  if (typeof command !== 'string') process.exit(0);
  const direct = callsAgentDirectly(command), foreground = direct ? null : foregroundDispatch(event);
  if (!direct && !foreground) process.exit(0);
  const { language } = resolveLanguage();
  process.stderr.write((direct ? MESSAGES[language] : FOREGROUND[language](foreground)) + '\n');
  process.exit(2);
});
