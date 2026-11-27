// 钩子共用的命令行解析：按分隔符拆段、去掉 heredoc 和 PowerShell here-string 的正文、取出命令替换。
// 只做字面上的拆分，用来看每段命令开头真正被执行的是什么程序。

import path from 'node:path';

export const base = (p) => p.replace(/^["']|["']$/g, '').split(/[\\/]/).pop().toLowerCase();

// 按 ; | && || 和换行把命令拆成几段，引号里的分隔符不算。
export function splitSegments(command) {
  const segments = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      current += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === ';' || c === '|' || c === '\n' || (c === '&' && command[i + 1] === '&')) {
      segments.push(current);
      current = '';
      if ((c === '&' || c === '|') && command[i + 1] === c) i++;
    } else {
      current += c;
    }
  }
  segments.push(current);
  return segments;
}

// 命令替换 $( … ) 和 ` … ` 里的命令会执行：从会展开的正文里取出来，另起一行检查
export function substitutions(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '`') {
      const j = text.indexOf('`', i + 1);
      if (j < 0) break;
      out.push(text.slice(i + 1, j)); i = j;
    } else if (text[i] === '$' && text[i + 1] === '(') {
      let depth = 0, j = i + 1;
      for (; j < text.length; j++) { if (text[j] === '(') depth++; else if (text[j] === ')' && --depth === 0) break; }
      out.push(text.slice(i + 2, j)); i = j;
    }
  }
  return out;
}

// 一行里写在引号外、注释前的 heredoc 开头：<<WORD、<<-WORD（结束行可以带制表符缩进）、<<'WORD'、<<"WORD"、<<\WORD。
// 分隔符加了引号或反斜杠的正文原样是文字（literal）；<<< 是 here-string，不算
export function heredocsOf(line) {
  const found = [];
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === quote) quote = null; else if (c === '\\' && quote === '"') i++; continue; }
    if (c === '\\') { i++; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
    if (c !== '<' || line[i + 1] !== '<' || line[i + 2] === '<' || line[i - 1] === '<') continue;
    const m = /^<<(-?)\s*(?:(['"])([^'"]+)\2|\\([A-Za-z_][\w.-]*)|([A-Za-z_][\w.-]*))/.exec(line.slice(i));
    if (!m) { i++; continue; }
    found.push({ tabs: m[1] === '-', end: m[3] ?? m[4] ?? m[5], literal: m[3] != null || m[4] != null });
    i += m[0].length - 1;
  }
  return found;
}

// heredoc 和 PowerShell 的 here-string（@' … '@、@" … "@）里是写进文件的文字，不是要执行的命令：先去掉正文再拆段，
// 免得正文里的"| pi · …"这类表格被当成调用。会展开的正文（分隔符没加引号的 heredoc、@" … "@）里的命令替换照样检查
export function stripHeredocs(command) {
  const text = command.replace(/@(['"])\r?\n([\s\S]*?)\r?\n\1@/g, (_, quote, body) => (quote === '"' ? ['""', ...substitutions(body)].join('\n') : "''"));
  const lines = text.split('\n'), out = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    for (const { tabs, end, literal } of heredocsOf(lines[i])) {
      const body = [];
      while (i + 1 < lines.length) {
        const line = lines[++i].replace(/\r$/, '');
        if ((tabs ? line.replace(/^\t+/, '') : line) === end) break;
        body.push(line);
      }
      if (!literal) out.push(...substitutions(body.join('\n')));
    }
  }
  return out.join('\n');
}

// 一段命令拆成词：去掉开头的括号、反引号、$、& 和 .（PowerShell 的调用运算符），引号可以出现在一个参数中间（--call="codex exec"），整段算一个参数
export const tokensOf = (segment) => segment.replace(/^[\s(`$&.]+/, '').match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];

const unquote = (s) => String(s ?? '').replace(/^["']|["']$/g, '');
export const absolute = (p) => /^(?:[a-z]:[\\/]|[\\/])/i.test(p);
// 把引用换成同一条命令里赋过的字面值。没赋过值的引用（$HOME、${CLAUDE_PLUGIN_ROOT} 这类环境变量）原样留着：
// 路径后半段是字面的 dispatch/scripts/cli.mjs 时照样认得出。单引号里的不展开
const substituted = (s) => /\$\(|`/.test(s);
function expand(word, vars) {
  const value = unquote(word);
  return String(word).startsWith("'") ? value : value.replace(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g, (s, a, b) => vars[a || b] ?? s);
}

// 这条命令里用 node 运行 foreman 的 cli.mjs 的每一处：脚本路径（展开过同一条命令里赋过值的变量）、子命令、
// 用的配置文件（命令里写了 FOREMAN_CONFIG 时用那份）、是不是只看帮助、有没有用单独的 & 放到 shell 后台。
// 认不全（包装脚本、上一条命令里赋值的变量等），只用来提示，或拦写得明明白白的命令
export function cliCalls(command) {
  const calls = [];
  let config, cwd;
  const vars = Object.create(null);
  // 续行（Bash 行尾的 \、PowerShell 行尾的 `）接回同一行再拆段
  for (const segment of splitSegments(stripHeredocs(command).replace(/[\\`]\r?\n/g, ' '))) {
    const ps = /^\s*\$env:FOREMAN_CONFIG\s*=\s*("[^"]*"|'[^']*'|\S+)/i.exec(segment);
    if (ps) { config = unquote(ps[1]); continue; }
    const assignment = /^\s*\$([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(segment.trim());
    if (assignment) {
      // 值来自命令替换或表达式的变量不展开（记成 null，引用它的地方就认不出）
      const literal = /^("[^"]*"|'[^']*')\s*$/.test(assignment[2]) && !substituted(assignment[2]);
      vars[assignment[1]] = literal ? expand(assignment[2].trim(), vars) : null;
      continue;
    }
    const tokens = tokensOf(segment), env = {};
    let i = 0;
    const exported = tokens[i] === 'export';
    if (exported) i++;
    for (; i < tokens.length && /^\w+=/.test(tokens[i]); i++) {
      const at = tokens[i].indexOf('='), name = tokens[i].slice(0, at), value = tokens[i].slice(at + 1);
      env[name] = unquote(value);
      vars[name] = substituted(value) ? null : expand(value, vars);
    }
    if (exported) { config = env.FOREMAN_CONFIG ?? config; continue; }
    if (['cd', 'pushd', 'set-location'].includes(base(tokens[i] || ''))) {
      const dir = tokens[i + 1] && !substituted(tokens[i + 1]) ? expand(tokens[i + 1], vars) : null;
      cwd = dir && cwd && !absolute(dir) ? path.posix.join(cwd.replace(/\\/g, '/'), dir.replace(/\\/g, '/')) : dir;
      continue;
    }
    if (!/^node(\.exe)?$/.test(base(tokens[i] || ''))) continue;
    let script = expand(tokens[i + 1], vars);
    // 相对路径接到前面最近一次切换到的目录后面；没切换过目录的照原样留着
    if (!absolute(script) && cwd) script = path.posix.join(cwd.replace(/\\/g, '/'), script.replace(/\\/g, '/'));
    if (!/(?:^|[\\/])dispatch[\\/]scripts[\\/]cli\.mjs$/i.test(script)) continue;
    calls.push({
      script, sub: tokens[i + 2], config: env.FOREMAN_CONFIG ?? config,
      // 只看帮助开关本身；跟在 --title 这类选项后面的 --help 是选项的值，命令照样会派出
      help: tokens.some((t, k) => k > i + 2 && (t === '--help' || t === '-h') && !tokens[k - 1].startsWith('--')),
      // 单独一个 & 把命令放到 shell 后台（Bash，PowerShell 7 也是）：工具调用马上返回，任务结束时没有完成通知
      ampersand: tokens.slice(i + 2).includes('&'),
    });
  }
  return calls;
}
