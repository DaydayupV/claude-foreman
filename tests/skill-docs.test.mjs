import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, read } from './helpers.mjs';

const PLUGIN = path.join(ROOT, 'foreman');
const LOCALES = ['zh-Hans', 'en'];
const SKILLS = ['config', 'discuss', 'dispatch', 'review', 'run', 'setup', 'status', 'watch'];
// 核心每次触发都整份载入，按 token 估算定上限（中文约 0.87 token/字，英文约 0.33 token/字符），约 8k token
const CORE_BUDGET = { 'zh-Hans': 9000, en: 24000 };
// 拆分前的节名，现在都已移到 references 里，不该再被引用
const STALE = ['"附：调用方式"', '"附：配置"', '"返工与失败"', '"一、方案阶段', '"五、审查"', '"三、执行', '"四、验收', '"实时查看"一节', '"一格有多个候选时"',
  '"Appendix: ', '"Rework and failure"', '"1. Settling', '"5. Review"', '"3. Hands-on', '"4. Checking', '"When a cell has several candidates"'];

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? (e.name === 'node_modules' || e.name === 'board' ? [] : files(p)) : /\.(md|mjs)$/.test(e.name) ? [p] : [];
});
const localeDir = (locale) => path.join(PLUGIN, 'locales', locale);

test('dispatch 核心不超过预算', () => {
  for (const locale of LOCALES) {
    const size = read(path.join(localeDir(locale), 'dispatch.md')).length;
    assert.ok(size <= CORE_BUDGET[locale], `${locale}/dispatch.md 有 ${size} 字符，超过 ${CORE_BUDGET[locale]}`);
  }
});

for (const skill of SKILLS) test(`${skill} 入口按语言加载正文并保持简短`, () => {
  const entry = read(path.join(PLUGIN, 'skills', skill, 'SKILL.md'));
  const sections = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(entry);
  assert.ok(sections, `${skill} 缺少 YAML frontmatter`);
  const [, metadata, body] = sections;
  assert.match(metadata, new RegExp(`^name: ${skill}\\s*$`, 'm'));
  const description = /^description:\s*(.+)$/m.exec(metadata)?.[1];
  assert.match(description ?? '', /[A-Za-z]{2,}/);
  assert.doesNotMatch(description, /\p{Script=Han}/u);
  if (skill !== 'dispatch') assert.match(metadata, /^disable-model-invocation: true\s*$/m);
  const budget = skill === 'dispatch' ? 2500 : 1500;
  assert.ok(body.length <= budget, `${skill} 入口正文有 ${body.length} 字符，超过 ${budget}`);
  for (const locale of LOCALES) assert.ok(body.includes(`locales/${locale}/${skill}.md`));
  assert.ok(body.includes('cli.mjs" language'));
});

test('引用到的 references 文件都存在，也不再引用拆分前的节名', () => {
  const shared = [...files(path.join(PLUGIN, 'skills')), ...files(path.join(PLUGIN, 'hooks'))];
  for (const locale of LOCALES) {
    const existing = new Set(fs.readdirSync(path.join(localeDir(locale), 'references')));
    for (const file of [...files(localeDir(locale)), ...shared]) {
      const text = read(file), relative = path.relative(ROOT, file);
      for (const [, name] of text.matchAll(/references\/([\w.-]+\.md)/g)) assert.ok(existing.has(name), `${relative} 引用了不存在的 references/${name}`);
      for (const stale of STALE) assert.ok(!text.includes(stale), `${relative} 还在引用旧节名 ${stale}`);
    }
  }
});
