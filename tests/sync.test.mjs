import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { sandbox, ROOT } from './helpers.mjs';

test('单插件的正文、文案、schema、看板和 marketplace 通过检查', async (t) => {
  const h = sandbox(t);
  const r = await h.start(path.join(ROOT, 'tools/check-package.mjs'), ['--json']).done;
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).ok, true);
});
