#!/usr/bin/env node
// 验证合包后的正文、文案和构建产物，检查过程只读。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildBoardPage } from '../board/build.mjs';
import { MESSAGES } from '../foreman/skills/dispatch/scripts/messages.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SKILLS = ['config', 'discuss', 'dispatch', 'review', 'run', 'setup', 'status', 'watch'];
const LOCALES = ['en', 'zh-Hans'];
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(ROOT, file));
const markdown = (file) => read(file).replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
const FRONTMATTER = /^---[ \t]*\n(?:[^\n]*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/;

function allFiles(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    return entry.isDirectory() ? allFiles(file) : [file];
  });
}

function titleCount(text) {
  let count = 0, fence, previousText = false;
  for (const line of text.replace(FRONTMATTER, '').split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence || marker) {
      if (!fence) fence = marker[1];
      else if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = null;
      previousText = false;
      continue;
    }
    const heading = /^ {0,3}#{1,6}(?:[ \t]|$)/.test(line) || previousText && /^ {0,3}(?:=+|-+)[ \t]*$/.test(line);
    if (heading) count++;
    previousText = !heading && /^ {0,3}\S/.test(line) && !/^ {0,3}(?:[-+*]>?|>|\d+[.)])[ \t]|^\s*[-*_]{3,}\s*$/.test(line);
  }
  return count;
}

function checkLocales(problems) {
  const inventories = LOCALES.map((locale) => {
    const dir = `foreman/locales/${locale}`;
    return new Set(allFiles(dir).map((file) => file.slice(dir.length + 1)));
  });
  for (const file of new Set(inventories.flatMap((files) => [...files]))) {
    const missing = LOCALES.filter((_, i) => !inventories[i].has(file));
    if (missing.length) problems.push(`${file} 缺少 ${missing.join('、')} 版本`);
    else if (file.endsWith('.md')) {
      const counts = LOCALES.map((locale) => titleCount(markdown(`foreman/locales/${locale}/${file}`)));
      if (counts[0] !== counts[1]) problems.push(`${file} 的 Markdown 标题数不一致（en: ${counts[0]}，zh-Hans: ${counts[1]}）`);
    }
  }
  for (const skill of SKILLS) {
    const entry = `foreman/skills/${skill}/SKILL.md`;
    if (!exists(entry)) problems.push(`缺少入口 ${entry}`);
    for (const locale of LOCALES) {
      const file = `foreman/locales/${locale}/${skill}.md`;
      if (!exists(file)) { problems.push(`缺少正文 ${file}`); continue; }
      const text = markdown(file);
      if (FRONTMATTER.test(text)) problems.push(`${file} 的正文仍有 YAML frontmatter`);
      if (skill === 'dispatch') {
        const rules = new Set([...text.matchAll(/^ {0,3}(?:(?:[-*+]|#{1,6})[ \t]+)?(?:\*\*)?R(\d+)\b/gm)].map((match) => Number(match[1])));
        for (let rule = 1; rule <= 10; rule++) if (!rules.has(rule)) problems.push(`${file} 缺少 R${rule}`);
      }
    }
  }
}

function arity(fn) {
  // length 不包括第一个默认参数及其后的参数，文案表中的默认参数也要比较。
  const params = /^\(([^)]*)\)\s*=>/.exec(fn.toString())?.[1];
  return params?.includes('=') ? params.split(',').filter((arg) => arg.trim()).length : fn.length;
}

function compareText(zh, en, at, problems) {
  const type = (value) => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (type(zh) !== type(en)) problems.push(`${at} 中英值类型不同（${type(zh)} / ${type(en)}）`);
  else if (typeof zh === 'function' && arity(zh) !== arity(en)) problems.push(`${at} 中英函数参数个数不同（${arity(zh)} / ${arity(en)}）`);
  else if (zh && typeof zh === 'object') for (const key of new Set([...Object.keys(zh), ...Object.keys(en)])) {
    const child = `${at}.${key}`;
    if (!Object.hasOwn(zh, key) || !Object.hasOwn(en, key)) problems.push(`${child} 缺少 ${Object.hasOwn(zh, key) ? 'en' : 'zh'} 文案`);
    else compareText(zh[key], en[key], child, problems);
  }
}

function checkText(problems) {
  compareText(MESSAGES.zh, MESSAGES.en, 'messages.mjs', problems);
  const tables = {
    'board/web/00-text.js': ['TEXTS'],
    'foreman/hooks/session-reminder.mjs': ['REMINDERS'],
    'foreman/hooks/guard-direct-calls.mjs': ['MESSAGES'],
    'foreman/hooks/board-link.mjs': ['MESSAGES', 'STOP_REASONS'],
  };
  for (const [file, names] of Object.entries(tables)) for (const name of names) {
    // 只执行表的字面量，不启动钩子，也不读取用户配置。
    const literal = new RegExp(`^const ${name} = (\\{[\\s\\S]*?^\\});`, 'm').exec(read(file))?.[1];
    if (!literal) { problems.push(`${file} 缺少文案表 ${name}`); continue; }
    const { zh, en } = vm.runInNewContext(`(${literal})`, { SCRIPT: 'cli.mjs' }, { filename: file });
    if (zh === undefined || en === undefined) problems.push(`${file} 的 ${name} 缺少 zh 或 en 文案`);
    else compareText(zh, en, `${file}:${name}`, problems);
  }
}

function checkSchemas(problems) {
  for (const name of ['report', 'discuss', 'review']) {
    const file = `foreman/skills/dispatch/schemas/${name}.schema.json`;
    // 只查能解析、顶层是带 properties 的对象；字段说明写不写由 schema 自己决定。
    try {
      const schema = JSON.parse(read(file));
      if (schema?.type !== 'object' || !schema.properties || typeof schema.properties !== 'object') problems.push(`${file} 顶层不是带 properties 的对象`);
    }
    catch (e) { problems.push(`${file}：${e.message}`); }
  }
}

function checkMarketplace(problems) {
  const { plugins, renames } = JSON.parse(read('.claude-plugin/marketplace.json'));
  if (plugins?.length !== 1 || plugins[0]?.name !== 'foreman' || plugins[0]?.source !== './foreman') {
    problems.push('marketplace.json 必须只列出来源为 ./foreman 的 foreman 插件');
  }
  if (renames?.['foreman-en'] !== null) problems.push('marketplace.json 缺少 renames 中的 "foreman-en": null');
}

// 旧名字只留在迁移说明、旧包检测和测试预期里。
const LEGACY_ALLOWED = new Set([
  'docs/guide.md', 'docs/guide.zh-Hans.md',
  'README.md', 'README.es.md', 'README.fr.md', 'README.hi.md', 'README.zh-Hans.md', 'README.zh-Hant.md',
  '.claude-plugin/marketplace.json', 'tools/check-package.mjs', 'foreman/hooks/session-reminder.mjs',
  'foreman/skills/dispatch/scripts/command-migration.mjs', 'foreman/skills/dispatch/scripts/messages.mjs',
  // setup 正文和 cli 参考要写迁移步骤和 rename-commands 的说明
  'foreman/locales/en/setup.md', 'foreman/locales/zh-Hans/setup.md',
  'foreman/locales/en/references/cli.md', 'foreman/locales/zh-Hans/references/cli.md',
  // 设计文档记的是当时的做法，不改写历史
  'docs/agy-adapter-design.md', 'docs/foreman-design.md', 'docs/foreman-seat-scenes-design.md',
]);

function checkLegacyNames(problems) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
  for (const file of new Set(files.split('\0').filter(Boolean))) {
    if (LEGACY_ALLOWED.has(file) || file.startsWith('tests/') || /^(?:\.env|.*(?:credentials|secrets))(?:[.-]|$)/i.test(path.basename(file))) continue;
    if (!fs.lstatSync(path.join(ROOT, file), { throwIfNoEntry: false })?.isFile()) continue;
    if (file.includes('foreman-en') || read(file).includes('foreman-en')) problems.push(`${file} 仍有 foreman-en 字样`);
  }
}

const checks = {
  locales: checkLocales,
  text: checkText,
  schemas: checkSchemas,
  board: (problems) => {
    const file = 'foreman/skills/dispatch/scripts/board/index.html';
    if (read(file) !== buildBoardPage().page) problems.push(`${file} 与 board/build.mjs 的构建结果不一致`);
  },
  marketplace: checkMarketplace,
  legacy_names: checkLegacyNames,
};
const results = Object.entries(checks).map(([name, check]) => {
  const problems = [];
  try { check(problems); } catch (e) { problems.push(e.message); }
  return { name, problems };
});
const ok = results.every(({ problems }) => !problems.length);
if (process.argv.includes('--json')) console.log(JSON.stringify({ ok, checks: results }, null, 2));
else if (ok) console.log('foreman 合包检查通过');
else for (const { name, problems } of results) for (const problem of problems) console.log(`[${name}] ${problem}`);
process.exitCode = ok ? 0 : 1;
