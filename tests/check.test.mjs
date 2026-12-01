import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, output, baseConfig, apiAgent, opencodeAgent, MESSAGES } from './helpers.mjs';
import { apiServer } from './fake/api-server.mjs';
const M = MESSAGES.zh;
const sandboxProbe = (mode, extra = []) => ['sandbox', ...extra, '-c', `sandbox_mode="${mode}"`, '--', ...(process.platform === 'win32' ? ['cmd', '/c', 'echo', 'foreman-sandbox-ok'] : ['echo', 'foreman-sandbox-ok'])];

for (const lang of ['zh', 'en']) {
  test(`check opencode 检查两个档位并报告拒绝项 (${lang})`, async (t) => {
    const h = sandbox(t), c = baseConfig(), messages = MESSAGES[lang];
    c.agents.oc = opencodeAgent();
    c.agents.oc.run_access = 'edit';
    c.modules.default.run.complex = { agent: 'oc', effort: 'low' };
    c.modules.default.review.normal = { agent: 'oc', effort: 'medium', model: 'fake/override' };
    h.config(c);
    const s = h.scenario({ reject_variants: ['medium'], last_message: 'OK' });
    const r = output(await h.bridge(['check', '--agent', 'oc'], { env: { ...s.env, FOREMAN_LANG: lang } }), 1);
    const error = 'Variant unavailable for fake/override: medium';
    assert.equal(r.ok, false);
    assert.equal(r.agents.oc.ok, false);
    assert.equal(r.agents.oc.error, error);
    assert.deepEqual(r.agents.oc.variants, [
      { model: 'fake/model', variant: 'low', used_at: ['modules.default.run.complex[0]'], ok: true, error: null },
      { model: 'fake/override', variant: 'medium', used_at: ['modules.default.review.normal[0]'], ok: false, error },
    ]);
    assert.equal(r.agents.oc.fix, messages.fixOpencodeVariant('oc', lang === 'en'
      ? 'medium (modules.default.review.normal[0])' : 'medium（modules.default.review.normal[0]）'));
    const calls = s.calls().filter((c) => c.operation === 'run');
    assert.deepEqual(calls.map((c) => c.args[c.args.indexOf('-m') + 1]), ['fake/model', 'fake/model#low', 'fake/override#medium']);
    // check 用带随机后缀的讨论代理，同一个进程里几次请求共用后缀，权限是讨论的只读白名单。
    const agentNames = calls.map((c) => c.args[c.args.indexOf('--agent') + 1]);
    assert.ok(agentNames.every((name) => /^foreman-discuss-[0-9a-f]{8}$/.test(name) && name === agentNames[0]), JSON.stringify(agentNames));
    for (const c of calls) {
      assert.deepEqual(JSON.parse(c.env.OPENCODE_CONFIG_CONTENT).agent[agentNames[0]].permission,
        { '*': 'deny', read: 'allow', grep: 'allow', glob: 'allow', list: 'allow' });
    }
    assert.ok(calls.every((c) => c.stdin === 'Reply with the single word OK.'));
  });
}

test('check opencode 按模型和档位去重并保留所有等级位置', async (t) => {
  const h = sandbox(t), c = baseConfig(), usedAt = [];
  c.agents.oc = opencodeAgent();
  c.agents.oc.run_access = 'edit';
  for (const mode of ['discuss', 'run', 'review']) {
    for (const level of ['simple', 'normal', 'complex']) {
      const entry = { agent: 'oc', effort: 'high' };
      c.modules.default[mode][level] = mode === 'discuss' ? [{ agent: 'codex' }, entry] : entry;
      usedAt.push(`modules.default.${mode}.${level}${mode === 'discuss' ? '[1]' : '[0]'}`);
    }
  }
  c.modules.default.discuss.complex[1].model = 'fake/other';
  const overrideAt = usedAt.splice(usedAt.indexOf('modules.default.discuss.complex[1]'), 1)[0];
  h.config(c);
  const r = output(await h.bridge(['check', '--agent', 'oc']));
  assert.equal(r.agents.oc.ok, true);
  assert.deepEqual(r.agents.oc.variants, [
    { model: 'fake/model', variant: 'high', used_at: usedAt, ok: true, error: null },
    { model: 'fake/other', variant: 'high', used_at: [overrideAt], ok: true, error: null },
  ]);
  assert.deepEqual(h.calls().filter((c) => c.operation === 'run').map((c) => c.args[c.args.indexOf('-m') + 1]),
    ['fake/model', 'fake/model#high', 'fake/other#high']);
});

test('check opencode 没有配置档位时只发默认请求', async (t) => {
  const h = sandbox(t), c = baseConfig();
  c.agents.oc = opencodeAgent();
  c.modules.default.review.simple = { agent: 'oc', effort: null };
  c.modules.default.discuss.normal = [{ agent: 'oc' }];
  h.config(c);
  const r = output(await h.bridge(['check', '--agent', 'oc']));
  assert.deepEqual(r.agents.oc.variants, []);
  assert.equal(h.calls().filter((c) => c.operation === 'run').length, 1);
});

test('check opencode 默认请求失败时不发档位请求', async (t) => {
  const h = sandbox(t), c = baseConfig();
  c.agents.oc = opencodeAgent();
  c.modules.default.review.normal = { agent: 'oc', effort: 'high' };
  h.config(c);
  const s = h.scenario({ exit_code: 1, steps: [{ event: { type: 'error', error: { message: 'default failed' } } }] });
  const r = output(await h.bridge(['check', '--agent', 'oc'], { env: s.env }), 1);
  assert.equal(r.agents.oc.ok, false);
  assert.equal(r.agents.oc.error, 'default failed');
  assert.equal(r.agents.oc.fix, M.fixOpencodeRun('oc', 'default failed'));
  assert.deepEqual(r.agents.oc.variants, []);
  const calls = s.calls().filter((c) => c.operation === 'run');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[calls[0].args.indexOf('-m') + 1], 'fake/model');
});

for (const loggedIn of [true, false]) {
  test(`check 识别 Codex ${loggedIn ? '已登录' : '未登录'}状态`, async (t) => {
    const h = sandbox(t), s = h.scenario({ logged_in: loggedIn });
    const r = output(await h.bridge(['check'], { env: s.env }), loggedIn ? 0 : 1);
    assert.equal(r.ok, loggedIn);
    assert.equal(r.agents.codex.ok, loggedIn);
    assert.equal(r.node.ok, true);
    assert.equal(r.git.ok, true);
    assert.equal(r.agents.codex.version, 'codex-cli synthetic-1.0');
    assert.equal(r.agents.codex.fix, loggedIn ? null : M.fixCodexLogin);
    // 已登录时还会读一次模型清单、探测沙箱并发一次最小真实请求，避免假阳性
    assert.deepEqual(s.calls().map((c) => c.args), loggedIn
      ? [['--version'], ['login', 'status'], ['debug', 'models'], sandboxProbe('read-only'),
        ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '-m', 'fake-codex', '-c', 'approval_policy="never"', '-c', 'sandbox_mode="read-only"', '-']]
      : [['--version'], ['login', 'status']]);
  });
}

test('check Codex 真实探测发现 401 认证失败并给出修复提示，不再假阳性', async (t) => {
  const h = sandbox(t);
  const steps = ['unexpected status 401', 'request failed'].map((message) => ({ event: { type: 'turn.failed', error: { message } } }));
  steps.push({ event: { type: 'error', message: 'secondary error' } });
  const s = h.scenario({ steps });
  const r = output(await h.bridge(['check', '--agent', 'codex'], { env: s.env }), 1);
  assert.equal(r.ok, false);
  assert.equal(r.agents.codex.ok, false);
  assert.equal(r.agents.codex.auth_error, true);
  assert.equal(r.agents.codex.error, 'request failed');
  assert.ok(r.agents.codex.fix.includes('401'));
});

test('check Codex 接受已完成的请求，空回复报错，没写模型时不传 -m 和推理强度', async (t) => {
  const h = sandbox(t), c = baseConfig();
  c.agents.codex.model = null; h.config(c);
  fs.writeFileSync(path.join(h.home, '.codex/config.toml'), 'model = "native-model"\n');
  const codex_catalog = { models: [{ slug: 'native-model',
    supported_reasoning_levels: ['low', 'medium', 'high', 'max', 'xhigh'].map((effort) => ({ effort })) }] };
  const completed = h.scenario({ codex_catalog, last_message: '', usage: {}, steps: [{ event: { type: 'error', message: 'transient error' } }] }, 'completed');
  const checked = output(await h.bridge(['check', '--agent', 'codex'], { env: completed.env })).agents.codex;
  assert.equal(checked.ok, true);
  assert.equal(checked.model, 'native-model');
  assert.equal(checked.reply, '');
  const args = completed.calls().find((call) => call.operation === 'exec').args;
  assert.ok(!args.includes('-m') && !args.some((a) => a.startsWith('model_reasoning_effort=')));
  // 后来的空回复不冲掉已经收到的回复
  const late = h.scenario({ last_message: ' ', steps: [{ event: { type: 'item.completed', item: { type: 'agent_message', text: 'OK' } } }] }, 'late');
  const kept = output(await h.bridge(['check', '--agent', 'codex'], { env: late.env })).agents.codex;
  assert.equal(kept.ok, true);
  assert.equal(kept.reply, 'OK');
  const silent = h.scenario({ last_message: ' ' }, 'silent');
  assert.equal(output(await h.bridge(['check', '--agent', 'codex'], { env: silent.env }), 1).agents.codex.error, M.codexProbeNoReply);
});

test('check Codex 只在发出 JSON 事件前拒绝 --ephemeral 时重试', async (t) => {
  const h = sandbox(t), tail = 'detail one\ndetail two\ndetail three\n';
  const flags = (s) => s.calls().filter((c) => c.operation === 'exec').map((c) => c.args.includes('--ephemeral'));
  const legacy = h.scenario({ ephemeral_error: 'flag --ephemeral is unavailable\n' + tail }, 'legacy');
  output(await h.bridge(['check', '--agent', 'codex'], { env: legacy.env }));
  assert.deepEqual(flags(legacy), [true, false]);
  const message = 'unknown --ephemeral server response';
  const steps = ['first error', message].map((m) => ({ event: { type: 'error', message: m } }));
  const server = h.scenario({ exit_code: 1, stderr: 'status code 401 for --ephemeral\n' + tail, steps }, 'server');
  const failed = output(await h.bridge(['check', '--agent', 'codex'], { env: server.env }), 1).agents.codex;
  assert.deepEqual(flags(server), [true]);
  assert.equal(failed.error, message);
  assert.equal(failed.auth_error, true);
  // 重连重试行里的 401 不算认证失败
  const retried = h.scenario({ exit_code: 1, stderr: 'Reconnecting... 1/5: status 401\n' + tail, steps: [{ event: { type: 'turn.failed', error: { message: 'request timed out' } } }] }, 'retried');
  assert.equal(output(await h.bridge(['check', '--agent', 'codex'], { env: retried.env }), 1).agents.codex.auth_error, undefined);
});

test('Codex ChatGPT 登录时保留 CODEX_API_KEY 并按 provider 给提示；401 派发归为 auth_failed', async (t) => {
  const h = sandbox(t);
  const codexHome = path.join(h.home, '.codex');
  fs.mkdirSync(codexHome, { recursive: true });
  fs.writeFileSync(path.join(codexHome, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { access_token: 'tok' } }));
  fs.writeFileSync(path.join(codexHome, 'config.toml'), 'model_provider = "custom"\n[model_providers.custom]\nrequires_openai_auth = true\n');
  const s = h.scenario({ last_message: 'OK' });
  const checked = output(await h.bridge(['check', '--agent', 'codex'], { env: { ...s.env, CODEX_API_KEY: 'sk-stale-key' } }));
  assert.equal(checked.agents.codex.ok, true);
  assert.equal(checked.agents.codex.fix, null);
  assert.equal(checked.agents.codex.api_key_note, M.codexApiKeyNote);
  const execCall = s.calls().find((c) => c.operation === 'exec');
  assert.equal(execCall.env.CODEX_API_KEY, 'sk-stale-key');

  // provider 显式声明 env_key = "CODEX_API_KEY" 时保留 key 且不提示
  fs.writeFileSync(path.join(codexHome, 'config.toml'), 'model_provider = "custom"\n[model_providers.custom] # custom provider\nenv_key = "CODEX_API_KEY"\n');
  const s2 = h.scenario({ last_message: 'OK' });
  const explicit = output(await h.bridge(['check', '--agent', 'codex'], { env: { ...s2.env, CODEX_API_KEY: 'sk-custom-key' } }));
  assert.equal(explicit.agents.codex.api_key_note, undefined);
  const execCall2 = s2.calls().filter((c) => c.operation === 'exec').at(-1);
  assert.equal(execCall2.env.CODEX_API_KEY, 'sk-custom-key');

  // 派发遇到 401 归类为 auth_failed 并附带修复提示
  const s3 = h.scenario({ exit_code: 1, steps: [{ event: { type: 'turn.failed', error: { message: 'unexpected status 401 Unauthorized: Incorrect API key provided: sk-bad, auth error code: invalid_api_key' } } }] });
  const run = output(await h.bridge(['run', '--cwd', h.cwd, '--level', 'complex', '--brief', '-'], { env: s3.env, input: 'test' }), 1);
  assert.equal(run.status, 'auth_failed');
  assert.ok(run.errors.some((e) => e.includes('401') && e.includes('codex login')), JSON.stringify(run.errors));
});

test('check 找不到指定 Codex 时提示安装且不调用真实 CLI', async (t) => {
  const h = sandbox(t), c = baseConfig();
  c.agents.codex.bin = path.join(h.home, 'missing-codex.exe');
  h.config(c);
  const r = output(await h.bridge(['check']), 1);
  assert.equal(r.ok, false);
  assert.equal(r.agents.codex.version, null);
  assert.equal(r.agents.codex.login, null);
  assert.equal(r.agents.codex.fix, M.fixCodexMissing);
  assert.equal(h.calls().length, 0);
});

for (const status of [200, 401]) {
  test(`check 报告 API ${status === 200 ? '可连通' : '认证失败'}且未被等级引用时不改变总体结果`, async (t) => {
    const h = sandbox(t), api = await apiServer(t, [status === 200 ? { answer: 'OK' } : { status, message: 'synthetic auth' }]);
    const c = baseConfig();
    c.agents.api = apiAgent(api.url);
    h.config(c);
    const r = output(await h.bridge(['check', '--agent', 'api']));
    assert.equal(r.ok, true);
    assert.equal(r.agents.api.ok, status === 200);
    assert.equal(api.requests.length, 1);
    assert.equal(api.requests[0].body.messages[0].content, 'Reply with the single word OK.');
    if (status === 200) {
      assert.equal(r.agents.api.reply, 'OK');
      assert.equal(r.agents.api.usage.input_tokens, 100);
    }
    else {
      assert.equal(r.agents.api.error, 'auth 401: synthetic auth');
      assert.equal(r.agents.api.fix, M.fixApiAuth('api', 'config'));
    }
  });
}

for (const listed of [true, false]) {
  test(`check 检查 opencode 模型${listed ? '存在' : '不存在'}于 models`, async (t) => {
    const h = sandbox(t), c = baseConfig();
    c.agents.oc = opencodeAgent();
    h.config(c);
    const s = h.scenario({ models: listed ? ['fake/other', 'fake/model'] : ['fake/other'], last_message: 'OK' });
    const r = output(await h.bridge(['check', '--agent', 'oc'], { env: s.env }));
    assert.equal(r.ok, true);
    assert.equal(r.agents.oc.ok, listed);
    assert.equal(r.agents.oc.model_listed, listed);
    assert.equal(r.agents.oc.version, 'synthetic-opencode-1.0');
    const calls = s.calls().filter((c) => c.tool === 'opencode');
    assert.deepEqual(calls.slice(0, 2).map((c) => c.args), [['--version'], ['models']]);
    if (listed) {
      assert.equal(r.agents.oc.reply, 'OK');
      assert.equal(calls[2].stdin, 'Reply with the single word OK.');
    }
    else {
      assert.equal(r.agents.oc.fix, M.fixOpencodeModel('oc', 'fake/model'));
      assert.equal(calls.length, 2);
    }
  });
}

test('check 不调模型地探测 Codex 沙箱：坏了判不通过并给出修法，Windows 上顺带试 unelevated', async (t) => {
  const h = sandbox(t), c = baseConfig();
  c.agents.codex.sandbox = { run: 'workspace-write', review: null, discuss: 'danger-full-access' };
  h.config(c);
  const broken = h.scenario({ sandbox_broken: true, unelevated_ok: true });
  const r = output(await h.bridge(['check'], { env: broken.env }), 1), codex = r.agents.codex;
  const win = process.platform === 'win32';
  assert.equal(codex.ok, false);
  // 执行用 workspace-write，审查没写、按只读探测，讨论是 danger-full-access 不探测
  assert.deepEqual(codex.sandbox.checked.map((x) => [x.mode, x.used_in, x.ok]), [['workspace-write', ['run'], false], ['read-only', ['review'], false]]);
  assert.equal(codex.sandbox.unelevated_ok, win ? true : null);
  const error = 'windows sandbox failed: helper_unknown_error: setup refresh had errors';
  assert.equal(codex.fix, M.fixCodexSandbox('codex', error, M.list([M.modeNames.run, M.modeNames.review]), win ? true : null));
  assert.ok(!broken.calls().some((x) => x.operation === 'exec'));
  if (win) assert.ok(broken.calls().some((x) => x.operation === 'sandbox' && x.args.includes('windows.sandbox="unelevated"')));
  const fine = output(await h.bridge(['check'], { env: h.scenario({}).env }));
  assert.equal(fine.agents.codex.ok, true);
  assert.ok(fine.agents.codex.sandbox.checked.every((x) => x.ok === true));
  // Codex 自己配了 danger-full-access、foreman 没另配时，不进沙箱，不用探测
  c.agents.codex.sandbox = { run: null, review: null, discuss: null }; h.config(c);
  fs.mkdirSync(path.join(h.home, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(h.home, '.codex', 'config.toml'), 'sandbox_mode = "danger-full-access"\n\n[windows]\nsandbox = "elevated"\n');
  const skipped = h.scenario({ sandbox_broken: true });
  const probes = () => skipped.calls().filter((x) => x.operation === 'sandbox').length, before = probes(); // 调用记录按沙箱累计
  const r2 = output(await h.bridge(['check'], { env: skipped.env }));
  assert.equal(r2.agents.codex.sandbox, undefined);
  assert.equal(probes(), before);
});

// macOS 上可用内存不参与判断（空闲页不含可回收的缓存），只看总内存
const darwin = process.platform === 'darwin';
for (const [lang, web, memory, total, available, enough, state] of [
  ['zh', true, '8,2', 8, 2, true, 'reportWebOn'],
  ['en', true, '7.9,2', 7.9, 2, false, 'reportWebOnLow'],
  ['zh', false, '16.26,4.14', 16.3, 4.1, true, 'reportWebOff'],
  ['zh', false, '8,1.9', 8, 1.9, darwin, darwin ? 'reportWebOff' : 'reportWebOffLow'],
]) {
  test(`check 内存和网页看板状态 ${state} (${lang})`, async (t) => {
    const h = sandbox(t), messages = MESSAGES[lang];
    h.config({ dispatch: { web } });
    const options = { env: { FOREMAN_LANG: lang, FOREMAN_TEST_MEMORY: memory } };
    const result = output(await h.bridge(['check'], options));
    assert.deepEqual(result.memory, { total_gb: total, available_gb: available, enough, web });
    assert.equal(result.ok, true);
    const md = await h.bridge(['check', '--format', 'md'], options);
    assert.equal(md.code, 0, md.stderr);
    assert.ok(md.stdout.includes(`| ${messages.reportMemoryLabel} | ${messages.reportMemory(total, available)} |`));
    assert.ok(md.stdout.includes(`| ${messages.reportWebLabel} | ${messages[state]} |`));
    const issue = `⚠ ${messages.reportIssue(messages.reportEnvironmentItems.web, messages.fixWebLowMemory)}`;
    assert.equal(md.stdout.includes(issue), web && !enough);
    // 这份配置没有在用的 Codex 协作方，环境正常时写的是不提沙箱的那句
    assert.equal(md.stdout.includes(messages.reportEnvironmentOkNoSandbox), !web || enough);
    assert.equal(fs.existsSync(path.join(h.runs, 'board.lock.json')), false);
  });
}
