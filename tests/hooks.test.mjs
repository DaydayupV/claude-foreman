import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { sandbox, output, write, seedRun, ROOT } from './helpers.mjs';

const reminder = (h, language) => h.hook('session-reminder.mjs', { cwd: h.cwd }, { env: { FOREMAN_LANG: language } });

const startText = {
  zh: {
    auto: '主动发起的派活、讨论和审查直接做（用户配置里开始前不用确认），派出后在回复正文里告诉用户一句。',
    ask: '主动发起派活、讨论或审查之前，先问用户要不要做（用户配置里开始前要确认）；用户自己点名的照做。',
    mixed: (list) => `主动发起派活、讨论或审查之前，按用户配置的开始前确认（dispatch.confirm）：${list}要先问用户；其余直接做，派出后在回复正文里告诉用户一句；用户自己点名的照做。`,
  },
  en: {
    auto: 'Start handoffs, discussions and reviews on your own directly (the user config asks for no confirmation before starting), and once started, say so to the user in one sentence of reply text.',
    ask: 'Before starting a handoff, discussion or review on your own, ask the user whether to go ahead (the user config asks for confirmation before starting); do what the user names directly.',
    mixed: (list) => `Before starting a handoff, discussion or review on your own, ask the user first where the user config's confirmation before starting (dispatch.confirm) says so: ${list}; start the rest directly and say so in one sentence of reply text; do what the user names directly.`,
  },
};

test('会话提醒首次使用并且不创建配置或迁移目录', async (t) => {
  const h = sandbox(t, { config: false });
  const r = output(await h.hook('session-reminder.mjs')).hookSpecificOutput;
  assert.equal(r.hookEventName, 'SessionStart');
  assert.ok(r.additionalContext.includes(`没有配置文件 ${h.userConfig}`));
  assert.ok(r.additionalContext.includes('/foreman:setup'));
  assert.ok(r.additionalContext.includes('foreman:dispatch'));
  assert.equal(fs.existsSync(path.join(h.home, '.claude/foreman')), false);
});

for (const legacy of [false, true]) {
  test(`会话提醒带上${legacy ? '旧位置' : '新位置'}偏好并说明项目优先与场景块替换`, async (t) => {
    const h = sandbox(t, { config: false });
    const configFile = legacy ? path.join(h.home, '.claude/codex-bridge.json') : h.userConfig;
    write(configFile, legacy ? { auto_dispatch: false } : { dispatch: { confirm: 'ask' }, agents: { model: { type: 'codex cli' } } });
    const user = write(path.join(h.home, legacy ? '.claude/codex-bridge.md' : '.claude/foreman/preferences.md'), '合成用户偏好');
    const project = h.write(legacy ? '.claude/codex-bridge.md' : '.claude/foreman.md', '合成项目偏好');
    const context = output(await h.hook('session-reminder.mjs')).hookSpecificOutput.additionalContext;
    assert.ok(context.includes(legacy ? startText.zh.auto : startText.zh.ask));
    for (const [file, text, source] of [[user, '合成用户偏好', '用户'], [project, '合成项目偏好', '项目']]) {
      assert.ok(context.includes(`${source}偏好文件 ${file}`));
      assert.ok(context.includes(text));
    }
    assert.ok(context.includes('和用户偏好冲突时以它为准，场景块有就只用它的；同样只在插件的硬规则以内调整做法'));
    assert.ok(context.includes('必选、材料外发、只读、要不要弹窗确认（只看用户配置）和席位上限不受偏好文件影响'));
    assert.ok(!context.includes('用户还没有用过本插件'));
    if (legacy) assert.equal(fs.existsSync(h.userConfig), false);
  });
}

test('英文偏好说明项目优先、场景块替换和硬规则，plans 不算未完成任务', async (t) => {
  const h = sandbox(t);
  const user = write(path.join(h.home, '.claude/foreman/preferences.md'), 'synthetic user preferences');
  const project = h.write('.claude/foreman.md', 'synthetic project preferences');
  write(path.join(h.runs, 'plans/20000101-plan.json'), { plan_id: '20000101-plan', status: 'timeout', cwd: h.cwd });
  const context = output(await reminder(h, 'en')).hookSpecificOutput.additionalContext;
  assert.ok(context.includes(`User preference file ${user} (adjusts how things are done within the plugin's hard rules`));
  assert.ok(context.includes(`Project preference file ${project} (wins over the user preferences where they conflict, and its scene block, if any, replaces the user's; it too only adjusts things within the plugin's hard rules`));
  assert.ok(context.includes("required seats, sending material out, read-only, whether to confirm in a pop-up (set only in the user config) and the seat limit can't be changed by preference files"));
  assert.ok(!context.includes('20000101-plan'));
});

for (const lang of ['zh', 'en']) test(`会话在两份偏好之后注入并截断用户模型特长文档 (${lang})`, async (t) => {
  const h = sandbox(t);
  const custom = write(path.join(h.home, 'custom', 'config.json'), h.config());
  h.env.FOREMAN_CONFIG = custom;
  const file = path.join(path.dirname(custom), 'models.md');
  write(path.join(path.dirname(custom), 'preferences.md'), 'user preferences marker');
  h.write('.claude/foreman.md', 'project preferences marker');
  const context = async () => output(await reminder(h, lang)).hookSpecificOutput.additionalContext;
  const title = lang === 'zh'
    ? `模型特长文档 ${file}（各模型的擅长和短处。标题是模型名，可以只写一部分或用逗号并列几个：写出的每一段按顺序出现在模型名里就算对得上，版本号按前缀比；几节都对得上时都读，说法冲突时以更具体的为准。挑人、写任务说明、验收、权衡审查和讨论意见时参考，问题成不成立仍以核实为准）：`
    : `Model notes ${file} (each model's strengths and weaknesses. Headings are model names, possibly partial or several separated by commas: a heading fits a model when each of its parts appears in the model name in the same order, versions matching by prefix; read every section that fits, and where they disagree the more specific one wins. Consult them when picking agents, writing briefs, accepting work and weighing review and discussion points; whether a finding holds still rests on verification):`;
  const baseline = await context();
  write(file, ' \n');
  assert.equal(await context(), baseline);
  const notes = '合成模型笔记';
  write(file, notes);
  assert.equal(await context(), `${baseline}\n\n${title}\n${notes}`);
  assert.ok(baseline.endsWith('project preferences marker'));
  const long = '长'.repeat(4000);
  write(file, long + 'should be truncated');
  const truncated = lang === 'zh' ? '（内容过长，后面已截断，完整内容请读原文件）'
    : '(Truncated because it is long; read the file for the rest)';
  assert.equal(await context(), `${baseline}\n\n${title}\n${long}\n${truncated}`);
});

for (const lang of ['zh', 'en']) test(`会话提醒按开始前确认配置选择问法并按模块顺序列等级 (${lang})`, async (t) => {
  const h = sandbox(t), c = h.config(), text = startText[lang];
  const list = lang === 'zh' ? '讨论每次、执行 1 级及以上、审查 2 级及以上'
    : 'discussions every time, handoffs at level 1 and up, reviews at level 2 and up';
  const partial = lang === 'zh' ? '执行 3 级' : 'handoffs at level 3';
  for (const [confirm, expected] of [
    ['ask', text.ask],
    [{ review: { start: 'normal' }, run: { start: 'simple' }, discuss: { start: 'ask' } }, text.mixed(list)],
    [{ discuss: { start: 'auto' }, run: { start: 'complex' } }, text.mixed(partial)],
  ]) {
    c.dispatch.confirm = confirm; h.config(c);
    const context = output(await reminder(h, lang)).hookSpecificOutput.additionalContext;
    assert.ok(context.split('\n').includes(expected), context);
  }
});

for (const lang of ['zh', 'en']) test(`图像会话提醒只认用户的 auto，项目配置和偏好不能开启 (${lang})`, async (t) => {
  const h = sandbox(t), context = async () => output(await reminder(h, lang)).hookSpecificOutput.additionalContext;
  const reminderText = async () => (await context()).split('\n\n')[1];
  const ask = lang === 'zh'
    ? '图形内容走图像模块：每个新的图形交付物开工前先弹窗让用户选路线（开始前节点设成不问也要弹），不用 run 出图。'
    : 'Graphics go through the image module: before work starts on each new graphic deliverable, have the user choose the route in a pop-up (even when the start points are set not to ask), and never generate images through run.';
  const auto = lang === 'zh'
    ? '图形内容走图像模块：每个新的图形交付物开工前，按用户配置的 dispatch.confirm.image=auto 由你选路线，在回复正文写明路线和理由后直接开工（仍要停下来问的情况见 image.md），不用 run 出图。'
    : 'Graphics go through the image module: before work starts on each new graphic deliverable, pick the route yourself (the user config sets dispatch.confirm.image to auto), state the route and why in your reply and go ahead (image.md lists when to still stop and ask), and never generate images through run.';
  const baseline = await reminderText(); assert.ok(baseline.includes(ask));
  h.write('.claude/foreman.json', { dispatch: { confirm: { image: 'auto' } } });
  assert.equal(await reminderText(), baseline);
  write(path.join(path.dirname(h.userConfig), 'preferences.md'), 'dispatch.confirm.image=auto');
  h.write('.claude/foreman.md', 'dispatch.confirm.image=auto');
  assert.equal(await reminderText(), baseline);
  const c = h.config(); c.dispatch.confirm = { image: true }; h.config(c);
  assert.equal(await reminderText(), baseline);
  c.dispatch.confirm.image = 'auto'; h.config(c);
  const automatic = await reminderText();
  assert.ok(automatic.includes(auto));
  assert.ok(automatic.includes(startText[lang].auto));
  assert.equal(automatic.includes(lang === 'zh' ? '开始前节点设成不问也要弹' : 'even when the start points are set not to ask'), false);
  assert.equal(automatic.replace(auto, ask), baseline);
  c.dispatch.confirm = 'auto'; h.config(c);
  assert.equal(await reminderText(), automatic);
});

test('confirm 有非法值或未知键时，图像照常询问，start 按默认值补齐', async (t) => {
  const h = sandbox(t), c = h.config();
  c.dispatch.auto = false; h.config(c);
  const context = async () => output(await h.hook('session-reminder.mjs')).hookSpecificOutput.additionalContext;
  const baseline = await context();
  assert.ok(baseline.includes('图形内容走图像模块：每个新的图形交付物开工前先弹窗让用户选路线（开始前节点设成不问也要弹），不用 run 出图。'));
  assert.ok(baseline.includes(startText.zh.auto));
  for (const confirm of [{ image: 'auto', roles: 'bogus' }, { image: 'auto', extra: 'ask' },
    { image: 'auto', discuss: { start: 'auto' }, run: { adopt: 'ask' } }]) {
    c.dispatch.confirm = confirm; h.config(c);
    assert.equal(await context(), baseline);
  }
});

test('会话提醒列出未正常结束的执行任务，取消后不再列出', async (t) => {
  const h = sandbox(t);
  for (const status of ['timeout', 'stalled', 'quota_exhausted', 'interrupted']) seedRun(h, `exec-${status}`, { status });
  seedRun(h, 'exec-auth_failed', { status: 'auth_failed' });
  seedRun(h, 'ignored-discuss', { kind: 'discuss', mode: 'discuss', status: 'timeout' });
  seedRun(h, 'ignored-cancelled', { status: 'cancelled' });
  seedRun(h, 'ignored-other-project', { status: 'timeout', cwd: path.join(h.home, 'other-project') });
  seedRun(h, 'ignored-old', { status: 'timeout', started_at: new Date(Date.now() - 8 * 86400000).toISOString() });
  const context = () => h.hook('session-reminder.mjs').then((r) => output(r).hookSpecificOutput.additionalContext);
  const before = await context();
  for (const status of ['timeout', 'stalled', 'quota_exhausted', 'interrupted']) assert.ok(before.includes(`exec-${status}`));
  assert.ok(before.includes('exec-auth_failed｜run｜合成任务｜认证失败（401）'));
  assert.ok(!before.includes('ignored-'));
  const result = output(await h.bridge(['cancel', '--run', 'exec-timeout']));
  assert.equal(result.dismissed, true);
  const after = await context();
  assert.ok(!after.includes('exec-timeout'));
  assert.ok(after.includes('exec-stalled'));
});

test('会话提醒以已退出任务的结果为准，没有结果仍提醒中断', async (t) => {
  const h = sandbox(t), meta = { status: 'running', pid: 2147483647 };
  seedRun(h, 'completed-result', meta, { status: 'done' }); seedRun(h, 'missing-result', meta);
  const context = output(await h.hook('session-reminder.mjs')).hookSpecificOutput.additionalContext;
  assert.equal(context.includes('completed-result'), false);
  assert.ok(context.includes('missing-result｜run｜合成任务｜调度进程已退出，没有结果'));
});

test('会话提醒批量识别复用进程号的旧 running，保留当前 runner 且不回写记录', async (t) => {
  const h = sandbox(t), sleeper = h.start('-e', ['setInterval(() => {}, 1000)'], { timeout: 180000 });
  await once(sleeper.child, 'spawn');
  const meta = { status: 'running', pid: sleeper.child.pid, ended_at: undefined };
  const started_at = new Date(Date.now() - 3600000).toISOString();
  const dirs = ['old-runner-a', 'old-runner-b'].map((id) => seedRun(h, id, { ...meta, started_at }));
  seedRun(h, 'current-runner', { ...meta, started_at: new Date().toISOString() });
  seedRun(h, 'finished-runner', { ...meta, started_at }, { status: 'done' });
  seedRun(h, 'other-project-runner', { ...meta, started_at, cwd: path.join(h.home, 'other') });
  const before = dirs.map((dir) => fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  // 进程查询照样走真实的 PowerShell 或 ps，只在这里放宽钩子的 3 秒上限（上限由下一个测试核对）：测试并发跑满时
  // 一次查询会超过 3 秒，钩子就认不出复用的进程号。顺带核对这一批记录只查了一次。
  const capture = path.join(h.home, 'process-queries.json');
  const script = h.write('hook-batch.mjs', `import fs from 'node:fs';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const spawn = childProcess.spawnSync, queries = [];
childProcess.spawnSync = (file, args, options) => {
  if (file === 'ps' || String(file).endsWith('powershell.exe')) {
    queries.push(options.timeout);
    fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify(queries));
    options = { ...options, timeout: 60000 };
  }
  return spawn(file, args, options);
};
syncBuiltinESMExports();
await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'foreman/hooks/session-reminder.mjs')).href)});`);
  const context = output(await h.start(script, [], { input: JSON.stringify({ cwd: h.cwd }), timeout: 90000 }).done).hookSpecificOutput.additionalContext;
  assert.deepEqual(JSON.parse(fs.readFileSync(capture, 'utf8')), [3000]);
  for (const id of ['old-runner-a', 'old-runner-b']) assert.ok(context.includes(`${id}｜run｜合成任务｜调度进程已退出，没有结果`));
  for (const id of ['current-runner', 'finished-runner', 'other-project-runner']) assert.equal(context.includes(id), false);
  assert.deepEqual(dirs.map((dir) => fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')), before);
  assert.doesNotThrow(() => process.kill(sleeper.child.pid, 0));
});

test('会话提醒以 3000 毫秒查询，查询失败仍输出其余提醒', async (t) => {
  const h = sandbox(t), sleeper = h.start('-e', ['setInterval(() => {}, 1000)']);
  await once(sleeper.child, 'spawn');
  seedRun(h, 'query-timeout', { status: 'running', pid: sleeper.child.pid, started_at: new Date(Date.now() - 3600000).toISOString() });
  seedRun(h, 'already-interrupted', { status: 'interrupted' });
  const capture = path.join(h.home, 'query-timeouts.json');
  const script = h.write('hook-timeout.mjs', `import fs from 'node:fs';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const spawn = childProcess.spawnSync, timeouts = [];
childProcess.spawnSync = (...args) => {
  timeouts.push(args[2].timeout);
  fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify(timeouts));
  const result = spawn(...args);
  // 保留真实查询输出模拟超时，不实际等满超时。
  return { ...result, error: Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }) };
};
syncBuiltinESMExports();
await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'foreman/hooks/session-reminder.mjs')).href)});`);
  const r = output(await h.start(script, [], { input: JSON.stringify({ cwd: h.cwd }), timeout: 10000 }).done);
  const context = r.hookSpecificOutput.additionalContext;
  assert.deepEqual(JSON.parse(fs.readFileSync(capture, 'utf8')), [3000]);
  assert.ok(context.includes('foreman:dispatch'));
  assert.ok(context.includes('already-interrupted'));
  assert.equal(context.includes('query-timeout｜'), false);
  assert.doesNotThrow(() => process.kill(sleeper.child.pid, 0));
});

test('会话提醒优先采用活进程号对应记录的中断结果，不回写元数据', async (t) => {
  const h = sandbox(t), id = 'interrupted-with-live-pid';
  const dir = seedRun(h, id, { status: 'running', pid: process.pid }, { status: 'interrupted' });
  seedRun(h, 'done-with-live-pid', { status: 'running', pid: process.pid }, { status: 'done' });
  const file = path.join(dir, 'meta.json'), before = fs.readFileSync(file, 'utf8');
  const context = output(await h.hook('session-reminder.mjs')).hookSpecificOutput.additionalContext;
  assert.ok(context.includes(`${id}｜run｜合成任务｜调度进程已退出，没有结果`));
  assert.equal(context.includes('done-with-live-pid'), false);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

for (const [label, command] of [
  ['codex exec', 'codex exec "synthetic"'], ['codex review', 'codex review --uncommitted'],
  ['node codex.js exec', 'node "C:/synthetic/bin/codex.js" exec -'], ['npx Codex', 'npx @openai/codex exec -'],
  ['npx -y Codex', 'npx -y @openai/codex exec -'], ['npx -p Codex', 'npx -p @openai/codex codex exec -'],
  ['opencode run', 'opencode run "synthetic"'], ['opencode.exe run', 'opencode.exe run -m fake/model'],
  ['opencode.cmd run', 'opencode.cmd run -'], ['opencode.ps1 run', '& "C:/synthetic/opencode.ps1" run -'],
  ['npx opencode-ai', 'npx opencode-ai run -'], ['npx @opencode/cli', 'npx @opencode/cli run -'],
  ['npx --yes opencode-ai', 'npx --yes opencode-ai run "synthetic"'],
  ['npx --package 后带 --yes', 'npx --package=opencode-ai --yes opencode run task'],
  ['npx -p 后带 -y', 'npx -p opencode-ai -y opencode run task'],
  ['npx 带值的选项', 'npx --package=opencode-ai --cache C:/cache opencode run task'],
  ['npx 写了几个 -p', 'npx -p opencode-ai -p other-package opencode run task'],
  ['npx --registry 后的包名', 'npx --registry https://registry.example @openai/codex exec -'],
  ['npx -c 整条命令', 'npx -c "codex exec -"'], ['npx --call= 整条命令', 'npx --call="opencode run task"'],
  ['opencode 全局选项', 'opencode --log-level debug run -'],
  ['heredoc 之后的调用', "cat > notes.md <<'EOF'\n| pi · deepseek |\nEOF\npi -p hello"],
  ['bash here-string 不算 heredoc', 'cat <<<EOF\npi -p hello'],
  ['引号里的 << 不算 heredoc', 'echo "<<EOF"\ncodex exec "check"'],
  ['注释里的 << 不算 heredoc', 'ls # see <<EOF\nopencode run task'],
  ['会展开的 heredoc 里的命令替换', 'cat <<EOF\n$(codex exec "check")\nEOF'],
  ['会展开的 heredoc 里的反引号', 'cat <<-END\n\t`pi -p hello`\n\tEND'],
  ['PowerShell 双引号 here-string 里的子表达式', 'Set-Content a.md @"\n$(codex exec "check")\n"@'],
]) {
  test(`直接调用守卫拦截 ${label}`, async (t) => {
    const h = sandbox(t), r = await h.hook('guard-direct-calls.mjs', { tool_input: { command } });
    assert.equal(r.code, 2);
    assert.equal(r.stdout, '');
    assert.ok(r.stderr.includes('已拦截：不要直接调用 codex exec / codex review'));
    assert.ok(r.stderr.includes('foreman:dispatch'));
    assert.ok(r.stderr.includes('cli.mjs'));
  });
}

for (const [label, command] of [
  ['版本查询', 'codex --version'], ['登录状态', 'codex login status'],
  ['npx Codex 帮助', 'npx -y @openai/codex --help'], ['npx -c 别的命令', 'npx -c "echo hi"'],
  ['普通文本提及', 'echo "codex exec"'], ['带分隔符的文字', 'node -e "console.log(\'codex exec; codex review\')"'],
  ['opencode 版本', 'opencode --version'], ['opencode 模型', 'opencode models'],
  ['opencode 会话', 'opencode session export run'], ['opencode 认证', 'opencode auth list'],
  ['opencode 调试', 'opencode debug run'], ['opencode 服务', 'opencode service status'],
  ['opencode 帮助', 'opencode run --help'], ['opencode 总帮助', 'opencode --help'],
  ['opencode 文字提及', 'echo "opencode run"'], ['opencode 带分隔符的文字', 'node -e "console.log(\'opencode run; codex exec\')"'],
  ['heredoc 正文里的表格', "cat >> notes.md <<'EOF'\n| 席 | 协作方 |\n| 2 | pi · deepseek-flash |\ncodex exec 只是文字\nEOF"],
  ['<<- 带缩进的结束行', 'cat <<-END > a.txt\n\topencode run x\n\tEND'],
  ['PowerShell here-string', "Set-Content a.md @'\n| pi · deepseek |\n'@"],
  ['<<\\WORD 的正文原样是文字', 'cat <<\\EOF > a.md\n| pi · deepseek |\n$(codex exec "x")\nEOF'],
  ['加了引号的 heredoc 里的命令替换不执行', "cat <<'EOF' > a.md\n$(codex exec \"x\")\nEOF"],
  ['PowerShell 双引号 here-string 里没有子表达式', 'Set-Content a.md @"\n| pi · deepseek |\n"@'],
]) {
  test(`直接调用守卫放行${label}`, async (t) => {
    const h = sandbox(t), r = await h.hook('guard-direct-calls.mjs', { tool_input: { command } });
    assert.equal(r.code, 0);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, '');
  });
}

test('agy 的查询带上 shell 重定向照样放行，重定向不掩盖模型参数', async (t) => {
  const h = sandbox(t);
  for (const command of ['agy --version 2>&1', 'agy --version 2>&1 | head -2', 'agy --version > v.txt', 'agy --version 2> err.txt', 'agy models >models.txt 2>&1',
    'agy --version *> $null', 'agy --version *>&1', 'agy models *>$null', 'agy>v.txt --version',
    // 程序名末尾的数字属于程序名：agy2、opencode2 是别的程序
    'agy2>out.txt -p hi', 'opencode2>o.txt run hi'])
    assert.equal((await h.hook('guard-direct-calls.mjs', { tool_input: { command } })).code, 0, command);
  // 带引号的 '>' 是传给程序的普通参数，不能当成重定向把后面的模型参数吞掉；紧贴程序名的重定向也要先拆开再认程序
  for (const command of ['agy --version 2>&1 -p hi', 'agy -p hi 2>&1', 'agy > out.txt', 'agy models > m.txt -p hi',
    "agy models '>' -p hi", 'agy help ">" --prompt hi', 'agy --version "*>" -p hi', 'agy>out.txt -p hi', 'agy>out.txt',
    'codex>log.txt exec hi', 'opencode>o.txt run hi', 'opencode run > o.txt hi', '"agy">out.txt -p hi', "'agy'>out.txt -p hi"])
    assert.equal((await h.hook('guard-direct-calls.mjs', { tool_input: { command } })).code, 2, command);
});

// 派发命令要在后台运行：实际出过用户点名派出后，Claude Code 在前台挂着等了十分钟
const OWN_CLI = path.join(ROOT, 'foreman', 'skills', 'dispatch', 'scripts', 'cli.mjs');
const fg = (command, extra = {}) => ({ tool_name: 'Bash', tool_input: { command, ...extra } });
test('派发守卫拦下前台运行或用 & 放到后台的派发命令', async (t) => {
  const h = sandbox(t), cli = OWN_CLI.replace(/\\/g, '/');
  const blocked = [
    [fg(`node "${cli}" run --cwd . --brief b.md --title t --level simple`), 'run'],
    [fg(`node "${OWN_CLI}" review --plan p --seat 1 --brief b.md`), 'review'],
    [fg(`CLI="${cli}"; cd proj && node "$CLI" discuss --plan p --seat 2 --brief b.md`), 'discuss'],
    [fg(`node "${cli}" resume --run x --brief b.md --level normal --reason rework`, { run_in_background: false }), 'resume'],
    [fg(`node "${cli}" image --plan p --seat 1 --brief b.md`), 'image'],
    [fg(`node "${cli}" await-busy --group g`), 'await-busy'],
    [fg('node "${CLAUDE_PLUGIN_ROOT}/skills/dispatch/scripts/cli.mjs" run --level simple'), 'run'],
    [{ tool_name: 'PowerShell', tool_input: { command: `$cli = "${cli}"; & node $cli review --plan p --seat 1` } }, 'review'],
    // 命令里用 & 放到 shell 后台：工具调用马上返回，任务结束时没有完成通知
    [fg(`node "${cli}" review --plan p --seat 4 --brief b.md > out.txt 2>&1 &\nsleep 8; head -4 out.txt`), 'review'],
    [fg(`node "${cli}" run --level simple > out.txt 2>&1 &`, { run_in_background: true }), 'run'],
  ];
  if (process.platform === 'win32') blocked.push([fg(`node "/${cli[0].toLowerCase()}${cli.slice(2)}" run --level simple`), 'run']);
  for (const [input, sub] of blocked) {
    const r = await h.hook('guard-direct-calls.mjs', input);
    assert.equal(r.code, 2, input.tool_input.command);
    assert.ok(r.stderr.includes(`已拦截：foreman 的派发命令（这次是 ${sub}）要在后台运行`), r.stderr);
    assert.ok(r.stderr.includes('run_in_background: true'));
  }
  const en = await h.hook('guard-direct-calls.mjs', blocked[0][0], { env: { FOREMAN_LANG: 'en' } });
  assert.equal(en.code, 2);
  assert.ok(en.stderr.includes("Blocked: foreman's dispatch commands (run here) run in the background"), en.stderr);
});

test('派发守卫放行后台运行、帮助、短命令和别的副本', async (t) => {
  const h = sandbox(t), cli = OWN_CLI.replace(/\\/g, '/');
  const allowed = [
    fg(`node "${cli}" run --cwd . --brief b.md --level simple`, { run_in_background: true }),
    { tool_name: 'PowerShell', tool_input: { command: `& node "${cli}" review --plan p --seat 1`, run_in_background: true } },
    fg(`node "${cli}" run --help`), fg(`node "${cli}" review -h`),
    ...['status --run x', 'plan --cwd . --module review --cell normal --group g --seat codex', 'config --cwd .', 'check', 'board',
      'submit --plan p --report r.json', 'judge --run x --accept F1', 'cancel --run x', 'models'].map((args) => fg(`node "${cli}" ${args}`)),
    // 开发和测试时用别的副本在前台跑假协作方
    fg('node "O:/work/claude-foreman/foreman/skills/dispatch/scripts/cli.mjs" run --level simple'),
    fg(`grep -n "run" "${cli}"`), fg(`echo node "${cli}" run`),
    { tool_name: 'Read', tool_input: { command: `node "${cli}" run` } },
  ];
  for (const input of allowed) {
    const r = await h.hook('guard-direct-calls.mjs', input);
    assert.equal(r.code, 0, `${input.tool_input.command}\n${r.stderr}`);
    assert.equal(r.stderr, '');
  }
  // 跟在 --title 后面的 --help 是标题，命令照样会派出，照样要后台
  const titled = await h.hook('guard-direct-calls.mjs', fg(`node "${cli}" run --title --help --level simple`));
  assert.equal(titled.code, 2);
});

test('Claude Code 关掉后台任务时派发守卫放行前台派发，没关时照样拦', async (t) => {
  const h = sandbox(t), cli = OWN_CLI.replace(/\\/g, '/');
  const inputs = [fg(`node "${cli}" run --level simple`), fg(`node "${cli}" review --plan p --seat 1 > out.txt 2>&1 &`),
    { tool_name: 'PowerShell', tool_input: { command: `& node "${cli}" discuss --plan p --seat 1` } }];
  // 和 Claude Code 的取值一样：1、true、yes、on 算开；精简模式（CLAUDE_CODE_SIMPLE）也没有后台任务
  const off = [{ CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' }, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: 'TRUE' },
    { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: ' yes ' }, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: 'on' }, { CLAUDE_CODE_SIMPLE: '1' }];
  for (const env of off) for (const input of inputs) {
    const r = await h.hook('guard-direct-calls.mjs', input, { env });
    assert.equal(r.code, 0, `${JSON.stringify(env)} ${input.tool_input.command}\n${r.stderr}`);
    assert.equal(r.stderr, '');
  }
  for (const env of [{ CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '0' }, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: 'false' }, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '' }, { CLAUDE_CODE_SIMPLE: 'no' }])
    assert.equal((await h.hook('guard-direct-calls.mjs', inputs[0], { env })).code, 2, JSON.stringify(env));
  // 关掉后台任务不影响直接调用协作方的拦截
  assert.equal((await h.hook('guard-direct-calls.mjs', fg('codex exec "check"'), { env: { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' } })).code, 2);
});

test('会话提醒核对期间任务写好结果时以结果为准，不误报中断', async (t) => {
  const h = sandbox(t), sleeper = h.start('-e', ['setInterval(() => {}, 1000)']);
  await once(sleeper.child, 'spawn');
  const dir = seedRun(h, 'finished-during-query', { status: 'running', pid: sleeper.child.pid, started_at: new Date(Date.now() - 3600000).toISOString() });
  const script = h.write('hook-finish-during-query.mjs', `import fs from 'node:fs';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const spawn = childProcess.spawnSync;
childProcess.spawnSync = (...args) => {
  // 查询期间 runner 写好结果退出，进程号又被别的程序占着
  fs.writeFileSync(${JSON.stringify(path.join(dir, 'result.json'))}, JSON.stringify({ status: 'done' }));
  return spawn(...args);
};
syncBuiltinESMExports();
await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'foreman/hooks/session-reminder.mjs')).href)});`);
  const r = output(await h.start(script, [], { input: JSON.stringify({ cwd: h.cwd }), timeout: 10000 }).done);
  assert.equal(r.hookSpecificOutput.additionalContext.includes('finished-during-query'), false);
});
