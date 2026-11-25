import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { formatConfigText, isOneLine } from '../foreman/skills/dispatch/scripts/config-layout.mjs';
import { sandbox, output, failed, read, json, MESSAGES } from './helpers.mjs';

const defaults = {
  discuss: { start: 'auto', adopt: 'complex' },
  run: { start: 'auto' },
  review: { start: 'auto', adopt: 'normal' },
  roles: 'auto',
  image: 'ask',
};
const partial = { roles: 'auto', image: 'ask' };
const backups = (h) => fs.readdirSync(path.dirname(h.userConfig)).filter((name) => name.startsWith('config.json.setup-'));

function configured(t, config) {
  const h = sandbox(t, { config: false });
  h.config(formatConfigText(config));
  return h;
}

test('confirm 预览补全七项确认，保留配置原始字节', async (t) => {
  const h = sandbox(t, { config: false });
  h.config('\uFEFF' + JSON.stringify({ dispatch: { auto: true, confirm: partial } }));
  const original = fs.readFileSync(h.userConfig);
  const result = output(await h.bridge(['confirm']));
  assert.deepEqual(result, {
    file: h.userConfig, confirm: defaults, before: partial, auto_before: true,
    changed: true, written: false, removed_auto: true, backup: null,
  });
  assert.equal(JSON.stringify(result.confirm), JSON.stringify(defaults));
  assert.deepEqual(fs.readFileSync(h.userConfig), original);
  assert.deepEqual(backups(h), []);
});

test('confirm --write 原地补全确认，保留其他配置和一项一行的写法', async (t) => {
  const raw = {
    agents: { helper: { type: 'codex cli', model: 'fake-model' } },
    dispatch: { intro: false, auto: true, timeout_min: 30, confirm: partial, watch: { terminal: false } },
    modules: { default: { run: { complex: [{ agent: 'helper' }] } } },
  };
  const h = configured(t, raw);
  const original = fs.readFileSync(h.userConfig);
  const result = output(await h.bridge(['confirm', '--write']));
  const { backup } = result;
  assert.deepEqual(result, {
    file: h.userConfig, confirm: defaults, before: partial, auto_before: true,
    changed: true, written: true, removed_auto: true, backup,
  });
  assert.equal(path.dirname(backup), path.dirname(h.userConfig));
  assert.match(path.basename(backup), /^config\.json\.setup-\d{8}-\d{6}\.bak$/);
  assert.deepEqual(fs.readFileSync(backup), original);
  const text = read(h.userConfig), saved = JSON.parse(text);
  assert.equal(isOneLine(text), true);
  assert.deepEqual(saved, { ...raw, dispatch: { intro: false, timeout_min: 30, confirm: defaults, watch: { terminal: false } } });
  assert.deepEqual(Object.keys(saved.dispatch), ['intro', 'timeout_min', 'confirm', 'watch']);
  assert.equal(JSON.stringify(saved.dispatch.confirm), JSON.stringify(defaults));
});

test('再次 confirm --write 时配置字节和备份列表都不变', async (t) => {
  const h = configured(t, { dispatch: { auto: true } });
  const first = output(await h.bridge(['confirm', '--write']));
  const original = fs.readFileSync(h.userConfig);
  const result = output(await h.bridge(['confirm', '--write']));
  assert.deepEqual(result, {
    file: h.userConfig, confirm: defaults, before: defaults, auto_before: null,
    changed: false, written: false, removed_auto: false, backup: null,
  });
  assert.deepEqual(fs.readFileSync(h.userConfig), original);
  assert.deepEqual(backups(h), [path.basename(first.backup)]);
});

test('auto: false 不影响 start，在原 auto 的位置写默认七项', async (t) => {
  const h = configured(t, { dispatch: { intro: false, auto: false, timeout_min: 30 } });
  const result = output(await h.bridge(['confirm', '--write']));
  assert.deepEqual(result.confirm, defaults);
  assert.equal(result.auto_before, false);
  assert.equal(result.changed, true);
  assert.equal(result.removed_auto, true);
  const { dispatch } = json(h.userConfig);
  assert.deepEqual(dispatch, { intro: false, confirm: defaults, timeout_min: 30 });
  assert.deepEqual(Object.keys(dispatch), ['intro', 'confirm', 'timeout_min']);
});

test('confirm 先应用预设，再应用重复传入的 --set', async (t) => {
  const h = configured(t, { dispatch: { intro: false } });
  for (const preset of ['auto', 'ask']) {
    const expected = {
      discuss: { start: preset, adopt: preset }, run: { start: preset },
      review: { start: preset, adopt: preset }, roles: preset, image: preset,
    };
    const result = output(await h.bridge(['confirm', '--write', '--preset', preset]));
    assert.deepEqual(result.confirm, expected);
    assert.deepEqual(json(h.userConfig).dispatch.confirm, expected);
  }
  const result = output(await h.bridge(['confirm', '--write', '--preset', 'default',
    '--set', 'review.adopt=complex', '--set', 'roles=ask']));
  const expected = { ...defaults, review: { ...defaults.review, adopt: 'complex' }, roles: 'ask' };
  assert.deepEqual(result.confirm, expected);
  const { dispatch } = json(h.userConfig);
  assert.deepEqual(dispatch, { confirm: expected, intro: false });
  assert.deepEqual(Object.keys(dispatch), ['confirm', 'intro']);
});

test('无效的 --set 或 --preset 报错，配置和备份不变', async (t) => {
  const h = configured(t, { dispatch: { auto: true } });
  const original = fs.readFileSync(h.userConfig);
  for (const arg of ['unknown=auto', 'roles=normal', 'discuss.start=maybe']) {
    failed(await h.bridge(['confirm', '--write', '--set', arg]), MESSAGES.zh.confirmBadSet(arg));
    assert.deepEqual(fs.readFileSync(h.userConfig), original);
  }
  failed(await h.bridge(['confirm', '--write', '--preset', 'maybe']), MESSAGES.zh.confirmBadPreset('maybe'));
  assert.deepEqual(fs.readFileSync(h.userConfig), original);
  assert.deepEqual(backups(h), []);
});

test('有改动但配置不是一项一行时，confirm --write 报错并保留原文', async (t) => {
  const h = sandbox(t, { config: false });
  h.config('{"dispatch":{"auto":false}}\n');
  const original = fs.readFileSync(h.userConfig);
  failed(await h.bridge(['confirm', '--write']), MESSAGES.zh.confirmNotOneLine(h.userConfig));
  assert.deepEqual(fs.readFileSync(h.userConfig), original);
  assert.deepEqual(backups(h), []);
});

test('confirm --write --no-backup 可以创建 dispatch，不建备份', async (t) => {
  const h = configured(t, { agents: {} });
  const result = output(await h.bridge(['confirm', '--write', '--no-backup']));
  assert.equal(result.written, true);
  assert.equal(result.backup, null);
  assert.deepEqual(json(h.userConfig), { agents: {}, dispatch: { confirm: defaults } });
  assert.deepEqual(backups(h), []);
});

test('原文 confirm 不合法时，即使指定预设也报 confirmShape', async (t) => {
  const h = configured(t, { dispatch: { confirm: 5 } });
  const original = fs.readFileSync(h.userConfig);
  failed(await h.bridge(['confirm', '--write', '--preset', 'auto']), MESSAGES.zh.confirmShape);
  assert.deepEqual(fs.readFileSync(h.userConfig), original);
  assert.deepEqual(backups(h), []);
});
