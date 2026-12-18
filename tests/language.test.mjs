import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, read, write, json, output, failed, poll, ROOT, MESSAGES } from './helpers.mjs';
import { instructionsDir, normalizeLanguage, resolveLanguage } from '../foreman/skills/dispatch/scripts/language.mjs';

function languageSandbox(t, options) {
  const h = sandbox(t, options);
  delete h.env.FOREMAN_LANG;
  delete h.env.CODEX_BRIDGE_LANG;
  h.env.LANG = 'en_US.UTF-8';
  return h;
}

const resolve = (h, env = h.env) => resolveLanguage({ configFile: h.userConfig, env });
const backups = (file) => fs.readdirSync(path.dirname(file)).filter((name) => name.startsWith(`${path.basename(file)}.setup-`))
  .map((name) => path.join(path.dirname(file), name));

test('语言归一化接受规范值和地区别名', () => {
  for (const [want, values] of Object.entries({
    en: ['en', 'EN', 'en-US', 'en_gb', ' English '],
    'zh-Hans': ['zh-Hans', 'zh-CN', 'zh-SG', 'ZH', 'zh_TW', 'ZH-Hant', 'Chinese', '中文', '简体中文'],
    auto: ['auto', 'AUTO'],
  })) for (const value of values) assert.equal(normalizeLanguage(value), want, value);
  for (const value of [null, 1, {}, '', 'fr', 'en-??', 'zh-', 'english-us']) assert.equal(normalizeLanguage(value), null, String(value));
  assert.equal(normalizeLanguage('zh-Hant-TW'), 'zh-Hans');
});

test('用户语言和新旧环境变量按优先级生效', async (t) => {
  const h = languageSandbox(t);
  h.config({ language: 'zh_TW' });
  assert.deepEqual(resolve(h), { setting: 'zh-Hans', language: 'zh', locale: 'zh-Hans', source: 'config', detail: h.userConfig, invalid: false });
  // 1.4 写进配置的是 zh-CN，升级后照样用中文。
  h.config({ language: 'zh-CN' });
  assert.equal(resolve(h).locale, 'zh-Hans'); assert.equal(resolve(h).source, 'config');
  h.config({ language: 'zh_TW' });
  const env = { ...h.env, FOREMAN_LANG: 'english', CODEX_BRIDGE_LANG: 'zh' };
  assert.deepEqual(resolve(h, env), { setting: 'zh-Hans', language: 'en', locale: 'en', source: 'env', detail: 'FOREMAN_LANG', invalid: false });
  const r = await h.bridge(['language', '--json'], { env: { CODEX_BRIDGE_LANG: 'en' } });
  assert.equal(output(r).detail, 'CODEX_BRIDGE_LANG');
  assert.ok(r.stderr.includes(MESSAGES.en.legacyEnv('CODEX_BRIDGE_LANG', 'FOREMAN_LANG')));
});

test('升级时缺键看模型笔记标题，auto 和无效值都走系统区域', (t) => {
  const h = languageSandbox(t), models = path.join(path.dirname(h.userConfig), 'models.md');
  for (const [lang, locale] of [['zh', 'zh-Hans'], ['en', 'en']]) {
    write(models, `\uFEFF\r\n \r\n${MESSAGES[lang].modelNotes.header}`);
    assert.deepEqual(resolve(h), { setting: null, language: lang, locale, source: 'models', detail: models, invalid: false });
  }
  write(models, `\n${MESSAGES.zh.modelNotes.header}`);
  for (const [value, invalid] of [['auto', false], ['unknown-locale', true], [null, true]]) {
    h.config({ language: value });
    assert.deepEqual(resolve(h), { setting: 'auto', language: 'en', locale: 'en', source: 'system', detail: 'LANG=en_US.UTF-8', invalid });
  }
  write(h.userConfig, '{bad json');
  assert.equal(resolve(h).source, 'system');
  fs.rmSync(h.userConfig);
  assert.equal(resolve(h).source, 'system');
});

test('系统区域依次查 LC_ALL、LC_MESSAGES、LANG、Intl，最后默认英文', (t) => {
  const h = languageSandbox(t, { config: false });
  const env = { LC_ALL: 'zh_TW.UTF-8', LC_MESSAGES: 'fr_FR', LANG: 'en_US.UTF-8' };
  assert.equal(resolve(h, env).locale, 'zh-Hans');
  assert.equal(resolve(h, { ...env, LC_ALL: ' ' }).detail, 'LC_MESSAGES=fr_FR');
  assert.equal(resolve(h, { ...env, LC_ALL: 'POSIX', LC_MESSAGES: '', LANG: 'zh-Hant' }).detail, 'LANG=zh-Hant');
  const intl = t.mock.method(Intl, 'DateTimeFormat', () => ({ resolvedOptions: () => ({ locale: 'zh-Hant-TW' }) }));
  assert.deepEqual(resolve(h, { LC_ALL: '', LC_MESSAGES: 'POSIX', LANG: 'C.UTF-8' }), {
    setting: null, language: 'zh', locale: 'zh-Hans', source: 'system', detail: 'Intl zh-Hant-TW', invalid: false,
  });
  intl.mock.mockImplementation(() => ({ resolvedOptions: () => ({}) }));
  assert.deepEqual(resolve(h, {}), { setting: null, language: 'en', locale: 'en', source: 'default', detail: null, invalid: false });
});

test('language 只读且用绝对正文目录，旧配置留待正常加载迁移', async (t) => {
  const h = languageSandbox(t, { config: false });
  write(path.join(h.home, '.claude/codex-bridge.json'), { auto_dispatch: true, language: 'zh' });
  const instructions = path.join(ROOT, 'foreman', 'locales', 'en');
  const raw = await h.bridge(['language']);
  assert.equal(raw.code, 0, raw.stderr);
  assert.equal(raw.stdout.trim(), `foreman language: en (your system language, LANG=en_US.UTF-8) · instructions: ${instructions}`);
  assert.deepEqual(output(await h.bridge(['language', '--json'])), {
    setting: null, language: 'en', locale: 'en', source: 'system', detail: 'LANG=en_US.UTF-8', invalid: false, instructions,
  });
  assert.equal(fs.existsSync(h.userConfig), false);
});

test('旧式配置迁移后保留 language，项目 language 有专门的忽略提示', async (t) => {
  const h = languageSandbox(t);
  write(h.userConfig, { auto_dispatch: true, language: 'zh-Hans', agents: {}, modules: { default: {} } });
  const project = h.write('.claude/foreman.json', { language: 'en' });
  const r = await h.bridge(['config', '--cwd', h.cwd]), cfg = output(r);
  assert.equal(json(h.userConfig).language, 'zh-Hans');
  assert.equal(Object.hasOwn(json(h.userConfig), 'auto_dispatch'), false);
  assert.deepEqual(cfg.language, { setting: 'zh-Hans', language: 'zh-Hans', source: 'config' });
  assert.deepEqual(cfg.summary.warnings.filter((w) => w.kind.startsWith('project_')), [
    { kind: 'project_language_ignored', file: project, message: MESSAGES.zh.projectLanguageIgnored(project) },
  ]);
  assert.ok(r.stderr.includes(MESSAGES.zh.projectLanguageIgnored(project)));
});

for (const [language, locale, LC_ALL] of [['en', 'en', 'en_GB.UTF-8'], ['zh', 'zh-Hans', 'zh_CN.UTF-8']]) {
  test(`config / check 报告语言和迁移提示 (${language})`, async (t) => {
    const h = languageSandbox(t), m = MESSAGES[language];
    h.env.LC_ALL = LC_ALL;
    h.config({ ...h.config(), language: 'invalid-language' });
    const dir = h.env.CLAUDE_CONFIG_DIR = path.join(h.home, 'claude-config');
    write(path.join(dir, 'settings.json'), { enabledPlugins: { 'foreman-en@claude-foreman': true } });
    const prefs = write(path.join(path.dirname(h.userConfig), 'preferences.md'), 'note\n/foreman-en:run\n');
    const cfg = output(await h.bridge(['config']));
    const checked = output(await h.bridge(['check']));
    const expect = { setting: 'auto', language: locale, source: 'system' };
    assert.deepEqual(cfg.language, expect);
    assert.deepEqual(checked.language, expect);
    assert.equal(checked.ok, true);
    for (const result of [cfg, checked]) assert.equal(result.summary.warnings.filter(({ kind }) => kind === 'invalid_language').length, 1);
    assert.equal(checked.summary.warnings.find(({ kind }) => kind === 'legacy_plugin_enabled').message, m.warnLegacyPlugin);
    assert.deepEqual(checked.summary.warnings.find(({ kind }) => kind === 'legacy_commands').files, [{ file: prefs, lines: [2] }]);
    const md = await h.bridge(['check', '--format', 'md']);
    assert.equal(md.code, 0, md.stderr);
    for (const text of [m.reportLanguage(locale, m.languageSource('system', `LC_ALL=${LC_ALL}`)), m.warnInvalidLanguage(h.userConfig),
      '/plugin uninstall foreman-en@claude-foreman', 'rename-commands']) assert.ok(md.stdout.includes(text), text);
  });
}

test('language --set 只替换顶层语言值，保持 BOM、CRLF 和其他原文并备份', async (t) => {
  const h = languageSandbox(t);
  const oldValue = '[{"note":"comma, brace } and \\u4e2d"}, null]';
  const original = `\uFEFF{\r\n\t"agents" : {"language":"nested"},\r\n\t"la\\u006eguage"\t:\t${oldValue}  ,\r\n\t"custom": 1e2\r\n}\r\n`;
  write(h.userConfig, original);
  const set = output(await h.bridge(['language', '--set', 'ZH_Hant', '--json']));
  assert.equal(set.locale, 'zh-Hans');
  assert.equal(set.setting, 'zh-Hans');
  assert.equal(set.source, 'config');
  assert.equal(read(h.userConfig), original.replace(oldValue, '"zh-Hans"'));
  const files = backups(h.userConfig);
  assert.equal(files.length, 1);
  assert.equal(read(files[0]), original);
  assert.equal(set.backup, files[0]);
  const plain = await h.bridge(['language', '--set', 'Chinese']);
  assert.equal(plain.code, 0, plain.stderr);
  assert.equal(plain.stdout.trim(), `foreman language: zh-Hans (chosen in your config) · instructions: ${instructionsDir('zh-Hans')}`);
  assert.deepEqual(backups(h.userConfig), files);
});

test('首次 language --set 初始化完整 starter 配置并执行工具探测', async (t) => {
  const h = languageSandbox(t, { config: false });
  h.env.DEEPSEEK_API_KEY = 'synthetic-test-key';
  failed(await h.bridge(['language', '--set', 'fr']), MESSAGES.en.languageSetInvalid('fr'));
  assert.equal(fs.existsSync(h.userConfig), false);
  const r = await h.bridge(['language', '--set', 'English', '--json']);
  assert.equal(output(r).setting, 'en');
  assert.ok(r.stderr.includes('First run: created config file'));
  const saved = json(h.userConfig), before = backups(h.userConfig);
  assert.equal(before.length, 1);
  assert.deepEqual({ ...json(before[0]), language: 'en' }, saved);
  assert.deepEqual(saved.dispatch.watch, { terminal: true, web: false });
  assert.equal(saved.agents['deepseek-v4-pro'].api_key_env, 'DEEPSEEK_API_KEY');
  assert.equal(saved.modules.default.run.complex, 'claude code');
  assert.deepEqual(saved.modules.default.image, { generate: null, draw: null });
});

test('同一看板用 --config 读取新语言，旧链接的 lang 不影响页面', async (t) => {
  const h = languageSandbox(t);
  h.config({ language: 'en' });
  const config = write(path.join(h.home, 'custom', 'config.json'), { language: 'zh-Hans' });
  fs.mkdirSync(h.runs, { recursive: true });
  const child = h.start(path.join(ROOT, 'foreman/skills/dispatch/scripts/board/server.mjs'), ['--runs', h.runs, '--config', config]);
  const address = await poll(() => /board: (http:\/\/\S+)/.exec(child.stdout)?.[1], '看板开始监听');
  const link = new URL(address);
  link.searchParams.set('lang', 'en');
  const page = async () => (await fetch(link)).text();
  const first = await page();
  assert.ok(first.includes('<html lang="zh-Hans">') && first.includes("window.__LANG__ = 'zh';"));
  write(config, { language: 'en' });
  link.searchParams.set('lang', 'zh');
  const second = await page();
  assert.ok(second.includes('<html lang="en">') && second.includes("window.__LANG__ = 'en';"));
  assert.equal(json(path.join(h.runs, 'board.lock.json')).pid, child.child.pid);
});

test('会话提醒把语言标记和压缩提示放最前，双语通知合并输出', async (t) => {
  const h = languageSandbox(t);
  const dir = path.dirname(h.userConfig);
  write(path.join(dir, 'preferences.md'), 'user preference '.repeat(400));
  h.write('.claude/foreman.md', 'project preference '.repeat(400));
  write(path.join(dir, 'models.md'), `${MESSAGES.zh.modelNotes.header}\n${'model note '.repeat(500)}`);
  write(path.join(h.home, '.claude/settings.json'), { enabledPlugins: { 'foreman-en@claude-foreman': true } });
  const event = { cwd: h.cwd, source: 'compact' };
  const result = output(await h.hook('session-reminder.mjs', event));
  const context = result.hookSpecificOutput.additionalContext;
  const [marker, compact, hint] = context.split('\n', 3);
  assert.equal(marker, `foreman language: zh-Hans · instructions: ${instructionsDir('zh-Hans')}${path.sep}`);
  assert.equal(compact, MESSAGES.zh.sessionCompact);
  const english = MESSAGES.en.sessionLanguage('zh-Hans', MESSAGES.en.languageSource('models'));
  const chinese = MESSAGES.zh.sessionLanguage('zh-Hans', MESSAGES.zh.languageSource('models'));
  assert.equal(hint, chinese);
  assert.ok(context.length > 10000);
  assert.equal(result.systemMessage, [english, chinese, MESSAGES.en.warnLegacyPlugin, MESSAGES.zh.warnLegacyPlugin].join('\n'));
  h.config({ ...h.config(), language: 'auto' });
  const selected = output(await h.hook('session-reminder.mjs', { cwd: h.cwd }));
  assert.equal(selected.systemMessage, [MESSAGES.en.warnLegacyPlugin, MESSAGES.zh.warnLegacyPlugin].join('\n'));
  assert.ok(selected.hookSpecificOutput.additionalContext.startsWith('foreman language: en · instructions: '));
});

test('没有用户配置时显示选语言提示，读不了旧插件设置也能输出 JSON', async (t) => {
  const h = languageSandbox(t, { config: false });
  write(path.join(h.home, '.claude/settings.json'), '{bad JSON');
  const result = output(await h.hook('session-reminder.mjs'));
  assert.match(result.systemMessage, /en.*LANG=en_US\.UTF-8.*\/foreman:setup English.*\/foreman:setup 中文/);
  assert.equal(result.systemMessage.split('\n').length, 2);
  assert.equal(fs.existsSync(h.userConfig), false);
});

test('rename-commands 预览三个文件的行号，写入时逐个备份', async (t) => {
  const h = languageSandbox(t), dir = path.dirname(h.userConfig);
  const files = [
    [write(path.join(dir, 'preferences.md'), 'first\r\n/foreman-en:setup and foreman-en:dispatch\r\nunchanged\r\n'), [2]],
    [write(path.join(dir, 'models.md'), '# Models\n\nUse /foreman-en:run\nThen /foreman-en:review\nhttp://foreman-en:8080/health and /my-foreman-en:run stay'), [3, 4]],
    [h.write('.claude/foreman.md', 'foreman-en:dispatch\n'), [1]],
  ];
  const original = files.map(([file]) => read(file));
  const preview = await h.bridge(['rename-commands', '--cwd', h.cwd]);
  assert.equal(preview.code, 0, preview.stderr);
  assert.deepEqual(preview.stdout.trim().split('\n'), files.map(([file, lines]) => MESSAGES.en.renameCommandsMatch(file, lines)));
  for (const [i, [file]] of files.entries()) {
    assert.equal(read(file), original[i]);
    assert.deepEqual(backups(file), []);
  }
  const r = await h.bridge(['rename-commands', '--write']);
  assert.equal(r.code, 0, r.stderr);
  for (const [i, [file]] of files.entries()) {
    assert.equal(read(file), original[i].replace(/(?<![\w.-])foreman-en:(?=[a-z])/g, 'foreman:'));
    if (file.endsWith('models.md')) assert.ok(read(file).endsWith('http://foreman-en:8080/health and /my-foreman-en:run stay'));
    const backup = backups(file);
    assert.equal(backup.length, 1);
    assert.equal(read(backup[0]), original[i]);
    assert.ok(r.stdout.includes(backup[0]));
  }
  assert.equal((await h.bridge(['rename-commands'])).stdout.trim(), MESSAGES.en.renameCommandsNone);
});

test('models.md 默认标题和 messages.mjs 的标题一致', async () => {
  const { MODEL_NOTES_TITLES } = await import('../foreman/skills/dispatch/scripts/language.mjs');
  const { MESSAGES } = await import('../foreman/skills/dispatch/scripts/messages.mjs');
  assert.equal(MODEL_NOTES_TITLES['zh-Hans'], MESSAGES.zh.modelNotes.header.split('\n', 1)[0]);
  assert.equal(MODEL_NOTES_TITLES.en, MESSAGES.en.modelNotes.header.split('\n', 1)[0]);
});

test('language --set --no-backup 不留备份，JSON 里 backup 为 null', async (t) => {
  const h = languageSandbox(t);
  write(h.userConfig, '{\n  "agents": {}\n}\n');
  const set = output(await h.bridge(['language', '--set', 'en', '--no-backup', '--json']));
  assert.equal(set.setting, 'en');
  assert.equal(set.backup, null);
  assert.deepEqual(backups(h.userConfig), []);
  assert.equal(JSON.parse(read(h.userConfig)).language, 'en');
});

test('相对的 FOREMAN_CONFIG 转成绝对路径', async () => {
  const { userConfigFile } = await import('../foreman/skills/dispatch/scripts/language.mjs');
  assert.equal(userConfigFile({ FOREMAN_CONFIG: 'rel/config.json' }), path.resolve('rel/config.json'));
  assert.ok(path.isAbsolute(userConfigFile({ CODEX_BRIDGE_CONFIG: './old.json' })));
});

test('看板链接钩子收到 JSON null 时安静退出', async (t) => {
  const h = languageSandbox(t);
  const r = await h.hook('board-link.mjs', null);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('配置文件只读时 language --set 直接报写不了，不留备份，文件不变', async (t) => {
  const h = languageSandbox(t);
  write(h.userConfig, '{\n  "agents": {}\n}\n');
  const original = read(h.userConfig);
  fs.chmodSync(h.userConfig, 0o444);
  let r;
  try { r = await h.bridge(['language', '--set', 'en']); } finally { fs.chmodSync(h.userConfig, 0o666); }
  assert.notEqual(r.code, 0);
  assert.ok(r.stderr.includes(h.userConfig), r.stderr);
  assert.ok(r.stderr.includes('so the file is unchanged'), r.stderr);
  assert.ok(!r.stderr.includes('restored'), r.stderr);
  assert.equal(read(h.userConfig), original);
  assert.deepEqual(backups(h.userConfig), []);
});
