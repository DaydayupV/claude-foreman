import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { plannedSandbox as sandbox, baseConfig, taskArgs, output, failed, read, lines, write, poll, ROOT, AGY, MESSAGES, seedRun } from './helpers.mjs';
import { D } from '../foreman/skills/dispatch/scripts/format.mjs';
import { agentConfigLinks, agentPathCases, agentShortName, fillAgentConfig } from './fixtures/protected-paths.mjs';
import { discussion, report } from './fixtures/reports.mjs';
import { AGY_EFFORTS, splitAgyModel, agyFamilies, agyModelId } from '../foreman/skills/dispatch/scripts/adapters/agy-models.mjs';
import { protectedSegment } from '../foreman/skills/dispatch/scripts/adapters/protected-paths.mjs';

const SCRIPTS = path.join(ROOT, 'foreman/skills/dispatch/scripts'), GUARD = path.join(SCRIPTS, 'adapters/agy-guard.mjs'), M = MESSAGES.zh;
const agent = () => ({ type: 'agy cli', model: 'gemini-3.8-flash', bin: AGY });
const permissionsOutput = (permissions) => JSON.stringify({ command: { name: 'permissions', data: { permissions } } });
const sandboxWithProbe = (t) => {
  const h = sandbox(t);
  if (process.platform === 'win32') h.env.FOREMAN_TEST_AGY_WINDOWS_SANDBOX = '1';
  return h;
};
const configure = (h, change = () => {}) => {
  const tmp = path.join(h.home, 'tmp'); fs.mkdirSync(tmp, { recursive: true });
  Object.assign(h.env, { TMP: tmp, TEMP: tmp, TMPDIR: tmp });
  if (process.platform === 'win32') {
    h.env.ProgramData = path.join(h.home, 'ProgramData');
    fs.mkdirSync(h.env.ProgramData, { recursive: true });
  }
  // 宿主网络对照也隔离：只模拟 DNS/HTTPS，不让测试访问公网。
  const network = h.write('network-fixture.mjs', `import fs from 'node:fs';
import dns from 'node:dns/promises';
import https from 'node:https';
import { EventEmitter } from 'node:events';
let index=0, current={};
const scenario=()=>JSON.parse(fs.readFileSync(process.env.FAKE_SCENARIO,'utf8'));
const record=(stage,target)=>{const file=scenario().network_capture;if(file)fs.appendFileSync(file,JSON.stringify({stage,target,index})+'\\n');};
async function resolveFixture(host){current=scenario().network_controls?.[index++]||{};record('dns',host);if(current.dns_hang)return new Promise(()=>{});if(current.dns_error)throw Object.assign(new Error(current.dns_error),{code:current.dns_error});return ['127.0.0.1'];}
if(process.platform==='win32'){
  dns.lookup=async(host)=> (await resolveFixture(host)).map(address=>({address,family:4}));
  dns.Resolver=class{constructor(){throw Error('expected Windows system resolver')}};
}else dns.Resolver=class{cancel(){}resolve4(host){return resolveFixture(host)}};
https.get=(url,options,callback)=>{const req=new EventEmitter();req.destroy=()=>{};record('https',url);queueMicrotask(()=>{if(current.https_error)req.emit('error',Object.assign(new Error(current.https_error),{code:current.https_error}));else{const response=new EventEmitter();response.resume=()=>{if(current.response_error)queueMicrotask(()=>response.emit('error',new Error('closed')));};callback(response);}});return req;};
`);
  h.env.NODE_OPTIONS = `--import=${pathToFileURL(network).href}`;
  const c = baseConfig(); c.agents.agy = agent();
  c.modules.default.discuss.complex = [{ agent: 'agy', effort: 'high' }];
  c.modules.default.review.complex = [{ agent: 'agy', effort: 'high' }];
  change(c); h.config(c); return c;
};
const globalDir = (h) => path.join(h.home, '.gemini/config');
const stateDir = (h) => path.join(h.home, '.claude/foreman');
const guardWorkspace = (h) => path.join(stateDir(h), 'agy-guard');
const guardDir = (h) => path.join(guardWorkspace(h), '.agents');
const install = async (h) => output(await h.bridge(['agy-guard', 'install']));
const modelCalls = (h) => h.calls().filter((c) => c.tool === 'agy' && ['run', 'probe'].includes(c.operation));
const addedDirs = ({ args }) => args.flatMap((arg, i) => arg === '--add-dir' ? [args[i + 1]] : []);
const moduleCall = (h, file, code) => {
  const script = `import * as x from ${JSON.stringify(pathToFileURL(path.join(SCRIPTS, file)).href)}; ${code}`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: h.cwd, env: h.env, encoding: 'utf8', windowsHide: true, timeout: 20000 });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout);
};
const policy = (h, extra = {}) => ({ root: h.cwd, add_dirs: [], access: 'read', run_dir: h.cwd, log_file: path.join(h.cwd, 'agy.log'), nonce: 'synthetic', ...extra });
const guard = (h, p, tool = 'read_file', args = { Path: path.join(h.cwd, 'source.txt') }, inputExtra = {}) => {
  const r = spawnSync(process.execPath, [GUARD], { cwd: h.cwd, env: { ...h.env, ...(p === undefined ? {} : { FOREMAN_AGY_GUARD: typeof p === 'string' ? p : JSON.stringify(p) }) },
    input: JSON.stringify({ workspacePaths: [h.cwd], toolCall: { name: tool, args }, ...inputExtra }), encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout);
};
const run = (h, extra = [], opts) => h.bridge(taskArgs(h, 'discuss', ['--agent', 'agy', ...extra]), opts);

test('agy 模型族只拆词表后缀，按档位排序并解析单档、无档和旧完整 ID', () => {
  const ids = ['gemini-3.8-flash-high', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-low',
    'claude-sonnet-4-6', 'claude-opus-4-6-thinking', 'gpt-oss-120b-medium'];
  const families = agyFamilies(ids), levels = 'low / medium / high';
  assert.deepEqual(AGY_EFFORTS, ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
  for (const effort of AGY_EFFORTS) assert.deepEqual(splitAgyModel(`model-${effort}`), { family: 'model', effort });
  assert.deepEqual(splitAgyModel('claude-opus-4-6-thinking'), { family: 'claude-opus-4-6-thinking', effort: null });
  assert.deepEqual(families, [
    { id: 'gemini-3.8-flash', efforts: ['low', 'medium', 'high'], ids: { high: ids[0], medium: ids[1], low: ids[2] } },
    { id: ids[3], efforts: [], ids: {}, plain: ids[3] }, { id: ids[4], efforts: [], ids: {}, plain: ids[4] },
    { id: 'gpt-oss-120b', efforts: ['medium'], ids: { medium: ids[5] } },
  ]);
  for (const effort of [undefined, null, 'default']) {
    assert.equal(agyModelId(ids[0], effort, families), ids[0]);
    assert.equal(agyModelId('gpt-oss-120b', effort, families), ids[5]);
    assert.equal(agyModelId(ids[3], effort, families), ids[3]);
    assert.throws(() => agyModelId('gemini-3.8-flash', effort, families), { message: M.agyEffortMissing('gemini-3.8-flash', levels) });
  }
  assert.equal(agyModelId('gemini-3.8-flash', 'low', families), ids[2]);
  assert.throws(() => agyModelId(ids[0], 'high', families), { message: M.agyEffortFullId(ids[0], 'high', 'gemini-3.8-flash') });
  assert.throws(() => agyModelId('gemini-3.8-flash', 'max', families), { message: M.agyEffortUnknown('gemini-3.8-flash', 'max', levels) });
  assert.throws(() => agyModelId(ids[4], 'high', families), { message: M.agyEffortUnknown(ids[4], 'high', '') });
  assert.throws(() => agyModelId('missing', null, families), { code: 'agyModelMissing' });
});

test('agy 同族的原始无后缀 ID 优先于单档或多档默认选择', () => {
  for (const ids of [['synthetic-medium', 'synthetic'], ['synthetic', 'synthetic-high', 'synthetic-medium']]) {
    const families = agyFamilies(ids);
    assert.equal(families.length, 1); assert.equal(families[0].plain, 'synthetic');
    for (const effort of [undefined, null, 'default']) assert.equal(agyModelId('synthetic', effort, families), 'synthetic');
    assert.equal(agyModelId('synthetic', 'medium', families), 'synthetic-medium');
  }
  assert.equal(Object.hasOwn(agyFamilies(['synthetic-medium'])[0], 'plain'), false);
});

test('agy --model 完整 ID 覆盖格子和上一轮档位，派出和续接都按 ID 选档', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  const first = output(await run(h, ['--model', 'gemini-3.8-flash-low']));
  assert.equal(first.effort, 'low');
  for (const call of modelCalls(h)) assert.equal(call.args[call.args.indexOf('--model') + 1], 'gemini-3.8-flash-low');
  const before = modelCalls(h).length;
  const next = output(await h.bridge(['resume', '--run', first.run_id, '--level', 'complex', '--brief', '-', '--model', 'gemini-3.8-flash-medium']));
  assert.equal(next.effort, 'medium');
  for (const call of modelCalls(h).slice(before)) assert.equal(call.args[call.args.indexOf('--model') + 1], 'gemini-3.8-flash-medium');
});

test('agy 续接旧完整 ID 协作方时不迁移到同族的新写法协作方', async (t) => {
  const h = sandbox(t), full = 'gemini-3.8-flash-low';
  configure(h, (c) => {
    delete c.agents.agy; c.agents.legacy = { ...agent(), model: full }; c.agents.family = agent();
    c.modules.default.discuss.complex = c.modules.default.review.complex = [{ agent: 'legacy' }, { agent: 'family', effort: 'high' }];
    c.modules.default.discuss.seats.complex = 1;
  }); await install(h);
  const first = output(await h.bridge(taskArgs(h, 'discuss', ['--agent', 'legacy'])));
  const next = output(await h.bridge(['resume', '--run', first.run_id, '--level', 'complex', '--brief', '-']));
  for (const result of [first, next]) {
    assert.equal(result.agent, 'legacy'); assert.equal(result.effort, 'low');
    const meta = JSON.parse(read(path.join(result.run_dir, 'meta.json')));
    assert.equal(meta.model, 'gemini-3.8-flash'); assert.equal(meta.agy_model_id, full);
  }
  for (const call of modelCalls(h)) assert.equal(call.args[call.args.indexOf('--model') + 1], full);
});

test('agy 开工行先于看板且只打一次，未写档位不预报推断值，解析失败也有开工行', async (t) => {
  const h = sandbox(t); configure(h, (c) => {
    c.dispatch.watch.web = true; c.agents.agy.model = 'gpt-oss-120b';
    c.modules.default.discuss.complex = c.modules.default.review.complex = [{ agent: 'agy' }];
  }); await install(h);
  write(path.join(h.runs, 'board.lock.json'), { port: 12345, token: 'synthetic-agy-board', pid: process.pid });
  const launched = await run(h); assert.equal(output(launched).effort, 'medium');
  const rejected = await run(h, ['--model', 'gemini-3.8-flash', '--effort', 'max']);
  assert.ok(output(rejected, 1).errors.includes(M.agyEffortUnknown('gemini-3.8-flash', 'max', 'low / medium / high')));
  for (const result of [launched, rejected]) {
    const rows = result.stderr.split('\n'), started = rows.findIndex((s) => s.includes(' started ·'));
    assert.ok(started >= 0 && started < rows.findIndex((s) => s.startsWith('foreman: web board ')), result.stderr);
    assert.equal(rows.filter((s) => s.includes(' started ·')).length, 1);
  }
  assert.ok(launched.stderr.includes('gpt-oss-120b · Agy CLI')); assert.equal(launched.stderr.includes('gpt-oss-120b medium · Agy CLI'), false);
});

test('agy 旧完整 ID 不写 effort 仍可派出、列入清单并续接，记录拆成模型族和档位', async (t) => {
  const h = sandbox(t), full = 'gemini-3.8-flash-high';
  configure(h, (c) => { c.agents.agy.model = full; c.modules.default.discuss.complex = c.modules.default.review.complex = [{ agent: 'agy' }]; });
  await install(h); h.scenario({});
  const first = output(await run(h));
  assert.equal(first.model, 'gemini-3.8-flash'); assert.equal(first.effort, 'high');
  assert.equal(output(await h.bridge(['models'])).agents.agy.listed, true);
  const md = await h.bridge(['models', '--format', 'md']); assert.ok(md.stdout.includes('| gemini-3.8-flash | low / medium / high | — | agy |'));
  const next = output(await h.bridge(['resume', '--run', first.run_id, '--level', 'complex', '--brief', '-']));
  assert.equal(next.model, first.model); assert.equal(next.effort, first.effort);
  for (const call of modelCalls(h)) assert.equal(call.args[call.args.indexOf('--model') + 1], full);
});

test('agy 派出拼回覆盖的档位，单档和无档自动选择，清单不可读时仍交给 agy', async (t) => {
  const h = sandbox(t); configure(h); await install(h); h.scenario({});
  const launched = await run(h, ['--effort', 'low']), result = output(launched);
  assert.equal(result.model, 'gemini-3.8-flash'); assert.equal(result.effort, 'low');
  const meta = JSON.parse(read(path.join(result.run_dir, 'meta.json')));
  assert.equal(meta.model, result.model); assert.equal(meta.effort, result.effort);
  assert.ok(launched.stderr.includes('gemini-3.8-flash low · Agy CLI'));
  assert.equal(h.calls().filter((c) => c.operation === 'catalog').length, 1);
  for (const call of modelCalls(h)) { assert.equal(call.args[call.args.indexOf('--model') + 1], 'gemini-3.8-flash-low'); assert.equal(call.args.includes('--effort'), false); }
  for (const [model, effort] of [['gpt-oss-120b', 'medium'], ['claude-sonnet-4-6', null], ['claude-opus-4-6-thinking', null]]) {
    configure(h, (c) => { c.agents.agy.model = model; c.modules.default.discuss.complex = c.modules.default.review.complex = [{ agent: 'agy' }]; }); h.scenario({});
    const r = output(await run(h)); assert.equal(r.model, model); assert.equal(r.effort, effort);
    assert.equal(modelCalls(h).at(-1).args[modelCalls(h).at(-1).args.indexOf('--model') + 1], effort ? `${model}-${effort}` : model);
  }
  configure(h); h.scenario({ agy_catalog: [] });
  assert.equal(output(await run(h, ['--effort', 'medium'])).effort, 'medium');
  assert.equal(modelCalls(h).at(-1).args[modelCalls(h).at(-1).args.indexOf('--model') + 1], 'gemini-3.8-flash-medium');
  h.scenario({ agy_catalog: [], invalid_model: true }); assert.ok(output(await run(h), 1).errors.some((e) => e.includes('invalid model')));
});

test('agy check 和派出按每格组合拒绝缺档位、未知档位，单档和无档格子也核对', async (t) => {
  const h = sandbox(t); configure(h, (c) => {
    c.modules.default.discuss.complex = [{ agent: 'agy' }]; c.modules.default.review.complex = [{ agent: 'agy', effort: 'max' }];
    c.modules.default.discuss.normal = [{ agent: 'agy', model: 'gpt-oss-120b' }]; c.modules.default.review.normal = [{ agent: 'agy', model: 'claude-sonnet-4-6' }];
  }); await install(h); h.scenario({});
  const result = output(await h.bridge(['check', '--agent', 'agy']), 1), checked = result.agents.agy;
  assert.ok(checked.efforts.find((e) => e.variant === 'default' && e.model === 'gemini-3.8-flash').problem.includes('要在格子里写 effort'));
  assert.ok(checked.efforts.find((e) => e.variant === 'max').problem.includes('能选的：low / medium / high'));
  for (const entry of checked.efforts.filter((e) => !e.ok)) assert.equal(entry.error, entry.problem);
  assert.equal(result.summary.modules.discuss.complex[0].ok, false);
  assert.equal(result.summary.modules.discuss.complex[0].problem, M.agyEffortMissing('gemini-3.8-flash', 'low / medium / high'));
  const md = await h.bridge(['check', '--agent', 'agy', '--format', 'md']); assert.equal(md.code, 1, md.stderr);
  assert.ok(md.stdout.includes(M.agyEffortMissing('gemini-3.8-flash', 'low / medium / high')));
  assert.ok(md.stdout.includes(M.agyEffortUnknown('gemini-3.8-flash', 'max', 'low / medium / high')));
  assert.ok(md.stdout.includes(`${M.reportDefault} ⚠`));
  for (const model of ['gpt-oss-120b', 'claude-sonnet-4-6']) assert.equal(checked.efforts.find((e) => e.model === model).ok, true);
  assert.ok(output(await run(h), 1).errors.includes(M.agyEffortMissing('gemini-3.8-flash', 'low / medium / high')));
  assert.ok(output(await run(h, ['--effort', 'max']), 1).errors.includes(M.agyEffortUnknown('gemini-3.8-flash', 'max', 'low / medium / high')));
});

test('agy check 按最低一档核对当前项目没用到的多档协作方，模型不在清单里的照旧报错', async (t) => {
  // 只在别的项目的格子里用到的协作方，在这个项目里拿不到档位；多档族没有不带档位的 ID，以前会显示 ❌。
  const h = sandbox(t); configure(h, (c) => {
    c.agents.spare = agent();
    c.agents.gone = { ...agent(), model: 'gemini-9-nope' };
  }); await install(h); h.scenario({});
  const before = h.calls().length;
  const result = output(await h.bridge(['check', '--agent', 'spare'])), spare = result.agents.spare;
  assert.equal(spare.ok, true, spare.error);
  assert.deepEqual(spare.efforts, []);
  assert.ok(spare.notes.includes(M.agyCheckUnusedLevel('low')), JSON.stringify(spare.notes));
  const call = h.calls().slice(before).find((c) => c.tool === 'agy' && c.args.includes('--model'));
  assert.equal(call.args[call.args.indexOf('--model') + 1], 'gemini-3.8-flash-low');
  // 用到的协作方不受影响：格子写了 high 就按 high 查，也不加这条说明。
  const used = output(await h.bridge(['check', '--agent', 'agy'])).agents.agy;
  assert.equal(used.ok, true, used.error);
  assert.equal(used.notes.includes(M.agyCheckUnusedLevel('low')), false);
  const usedCall = h.calls().filter((c) => c.tool === 'agy' && c.args.includes('--model')).at(-1);
  assert.equal(usedCall.args[usedCall.args.indexOf('--model') + 1], 'gemini-3.8-flash-high');
  // 没用到、但配置真坏了：照旧 ❌，不因为没用到就放过。
  const gone = output(await h.bridge(['check', '--agent', 'gone'])).agents.gone;
  assert.equal(gone.ok, false);
  assert.match(gone.error, /gemini-9-nope/);
  assert.equal(gone.notes.includes(M.agyCheckUnusedLevel('low')), false);
});

test('项目配置可以调低、调高或改用 agy 默认档位', async (t) => {
  const h = sandbox(t); configure(h);
  for (const effort of ['low', 'max', 'default']) {
    h.write('.claude/foreman.json', { modules: { default: { discuss: { complex: [{ agent: 'agy', effort }] } } } });
    const r = await h.bridge(['config', '--cwd', h.cwd]), cfg = output(r);
    assert.equal(cfg.resolved_modules.discuss.complex[0].effort, effort);
    assert.equal(r.stderr, '');
  }
});

test('agy 同族不同档位在 stats 合并，不能再充当不同基础模型的补漏席', async (t) => {
  const h = sandbox(t); configure(h, (c) => {
    c.agents.other = { ...agent(), model: 'gemini-3.8-flash-low' };
    c.modules.default.review.complex.push({ agent: 'other' }); c.modules.default.review.seats.complex = 1;
  });
  for (const [i, model] of ['gemini-3.8-flash-high', 'gemini-3.8-flash-low', 'gemini-3.8-flash'].entries())
    seedRun(h, `agy-${i}`, { model, agent_type: 'agy cli', module: 'discuss', mode: 'discuss', kind: 'discuss' }, { status: 'done', report: discussion });
  const stats = output(await h.bridge(['stats'])); assert.deepEqual(stats.rows.map((r) => [r.model, r.seats]), [['gemini-3.8-flash', 3]]);
  h.write('source.txt', 'source');
  failed(await h.bridge(['plan', '--cwd', h.cwd, '--module', 'review', '--cell', 'complex', '--group', 'agy-family',
    '--seat', 'agy', '--seat', 'other=gap', '--target', 'files', '--file', 'source.txt']), M.gapSeatSameModel(2, 'gemini-3.8-flash'));
});

test('agy 守卫逐档逐工具校验放行范围，拒绝未知工具和涉及权限的新参数', (t) => {
  const h = sandbox(t); h.write('source.txt', 'readable');
  const url = 'https://example.invalid', webMcp = { ServerName: 'web', ToolName: 'read_url_content', Arguments: { url }, toolSummary: 'read page' };
  const inputs = { read_file: { Path: path.join(h.cwd, 'source.txt') }, view_file: { Path: path.join(h.cwd, 'source.txt') },
    run_command: { CommandLine: 'git --version' }, edit_file: { Path: path.join(h.cwd, 'source.txt'), Target: 'readable', Replacement: 'bad' },
    write_file: { Path: path.join(h.cwd, 'other.txt'), Content: 'bad', Overwrite: true }, manage_task: {}, ask_question: {},
    define_subagent: {}, read_url: {}, list_resources: {}, read_resource: {},
    list_dir: {}, grep_search: {}, call_mcp_tool: {}, generate_image: {}, notebook_edit: {}, unknown: {} };
  const webCalls = [
    ['search_web', { query: 'synthetic query', domain: 'example.invalid', toolSummary: 'search' }],
    ['read_url_content', { Url: url, toolSummary: 'read page' }],
    ['call_mcp_tool', webMcp],
    ['invoke_subagent', { Prompt: 'synthetic prompt', Role: 'Browser Assistant', TypeName: 'browser' }],
    ['mcp_chrome_devtools_list_pages', { toolSummary: 'list pages' }],
    ['mcp_chrome_devtools_new_page', { toolSummary: 'new page', url }],
    ['mcp_chrome_devtools_navigate_page', { pageId: 0, toolSummary: 'navigate', type: 'url', url }],
    ['call_mcp_tool', { ServerName: 'chrome_devtools', ToolName: 'list_pages', Arguments: {} }],
    ['call_mcp_tool', { ServerName: 'web', ToolName: 'open_browser_url', Arguments: { url } }],
    ['list_resources', { ServerName: 'chrome_devtools' }],
    ['send_message', { Message: 'synthetic result' }],
    ['schedule', { DurationSeconds: 10, Prompt: 'synthetic follow-up' }],
    ['manage_subagents', { Action: 'list' }],
    ['open_browser_url', { url }],
    ['browser_open', {}],
  ];
  const mcpDenied = (tool) => `${tool} is only allowed for agy's built-in chrome_devtools and web servers in this run`;
  const pathDenied = (tool) => `${tool} argument filePath looks like a local file path, which agy's browser and web tools may not use`;
  const urlDenied = (tool, key) => `${tool} argument ${key} must be an http or https URL`;
  const rejectedWebCalls = [
    ['invoke_subagent', { TypeName: 'general' }, 'invoke_subagent is only allowed for the browser subagent in this run'],
    ['call_mcp_tool', { ServerName: 'synthetic-mcp', ToolName: 'list_pages', Arguments: {} }, mcpDenied('call_mcp_tool')],
    ['list_resources', { ServerName: 'synthetic-mcp' }, mcpDenied('list_resources')],
    ['mcp_chrome_devtools_take_screenshot', { filePath: 'C:/x.png' }, pathDenied('mcp_chrome_devtools_take_screenshot')],
    ['call_mcp_tool', { ServerName: 'chrome_devtools', ToolName: 'upload_file', Arguments: { uid: '1', filePath: 'C:/x' } }, pathDenied('call_mcp_tool')],
    ['mcp_chrome_devtools_navigate_page', { type: 'url', url: 'file:///C:/Windows/win.ini' }, urlDenied('mcp_chrome_devtools_navigate_page', 'url')],
    ['read_url_content', { Url: 'file:///C:/x' }, urlDenied('read_url_content', 'Url')],
    ['read_resource', { ServerName: 'chrome_devtools', Uri: 'file:///C:/x' }, urlDenied('read_resource', 'Uri')],
    ['read_resource', { ServerName: 'chrome_devtools', Uri: 'https://' }, urlDenied('read_resource', 'Uri')],
    ['call_mcp_tool', { ...webMcp, Arguments: { url: 'file:///C:/x' } }, urlDenied('call_mcp_tool', 'url')],
    ['mcp_chrome_devtools_take_screenshot', { items: [{ filePath: 'C:/x' }] }, pathDenied('mcp_chrome_devtools_take_screenshot')],
  ];
  const readTools = ['manage_task', 'read_file', 'view_file'], editTools = [...readTools, 'write_file', 'edit_file'];
  const tiers = [
    ['none', true, ['manage_task'], false], ['probe', true, readTools, false],
    ['read', undefined, readTools, false], ['read', true, readTools, true],
    ['edit', true, editTools, true], ['shell', true, [...editTools, 'run_command'], true],
  ];
  for (const [access, web, tools, allowsWeb] of tiers) {
    const p = policy(h, { access, web });
    for (const [tool, args] of Object.entries(inputs)) {
      const result = guard(h, p, tool, args), allowed = tools.includes(tool);
      assert.equal(result.decision, allowed ? 'allow' : 'deny', `${access}/${web}/${tool}`);
      if (!allowed) assert.match(result.reason, /^foreman guard: /);
      if (['call_mcp_tool', 'list_resources', 'read_resource', 'define_subagent'].includes(tool))
        assert.equal(result.reason, `foreman guard: ${tool} is not allowed in this run`);
      if (tool === 'ask_question') assert.equal(result.reason, access === 'none' ? 'foreman guard: ask_question is not allowed in this run'
        : 'foreman guard: ask_question is not allowed in this run; put questions in the report');
    }
    for (const [tool, args] of webCalls) assert.deepEqual(guard(h, p, tool, args), allowsWeb ? { decision: 'allow' }
      : { decision: 'deny', reason: `foreman guard: ${tool} is not allowed in this run` }, `${access}/${web}/${tool}`);
    for (const [tool, args, reason] of rejectedWebCalls) assert.deepEqual(guard(h, p, tool, args),
      { decision: 'deny', reason: `foreman guard: ${allowsWeb ? reason : `${tool} is not allowed in this run`}` },
      `${access}/${web}/${tool} ${JSON.stringify(args)}`);
  }
  for (const tool of ['read_file', 'view_file', 'run_command', 'edit_file', 'write_file']) {
    const r = guard(h, policy(h), tool, { ...inputs[tool], Cwd: h.cwd });
    assert.equal(r.decision, 'deny'); assert.match(r.reason, /Cwd/);
  }
  const withWeb = policy(h, { web: true });
  for (const [tool, args] of webCalls.slice(0, 2)) assert.deepEqual(guard(h, withWeb, tool, { ...args, FutureArg: 1 }), { decision: 'allow' });
  for (const args of [{ ...webMcp, FutureArg: 1 }, { ...webMcp, Arguments: [] }, { ...webMcp, Arguments: { url, FutureArg: 1 } }])
    assert.deepEqual(guard(h, withWeb, 'call_mcp_tool', args), { decision: 'deny', reason: 'foreman guard: call_mcp_tool is not allowed in this run' });
  assert.deepEqual(guard(h, withWeb, 'call_mcp_tool', { ...webMcp, Arguments: { Url: url } }), { decision: 'allow' });
  for (const web of [null, 'true', 1]) assert.deepEqual(guard(h, policy(h, { web }), 'manage_task', {}),
    { decision: 'deny', reason: 'foreman guard: invalid policy for this run' });
  for (const bad of ['{', {}, { access: 'read' }, policy(h, { access: 'all' }), policy(h, { root: 'relative' }),
    policy(h, { add_dirs: ['relative'] }), policy(h, { root: path.join(h.cwd, 'missing') })])
    assert.equal(guard(h, bad).decision, 'deny');
  assert.equal(read(path.join(h.cwd, 'source.txt')), 'readable');
});

test('agy 放行普通新增参数，仍检查嵌套参数、沙箱开关和实际写入范围', (t) => {
  const h = sandbox(t), p = policy(h, { access: 'shell' }), Path = h.write('source.txt', 'before');
  const Edits = [{ Target: 'before', Replacement: 'after', AllowMultiple: true }], CommandLine = 'git --version';
  assert.equal(guard(h, p, 'edit_file', { Path, Edits, AllowMultiple: true }).decision, 'allow');
  for (const [edits, key] of [[{}, 'Edits'], [[null], 'Edits'], [[[]], 'Edits'], [[...Edits, { Extra: true }], 'Extra'], [[{ Path }], 'Path']]) {
    assert.deepEqual(guard(h, p, 'edit_file', { Path, Edits: edits }),
      { decision: 'deny', reason: `foreman guard: unexpected argument ${key} for edit_file` });
  }
  assert.equal(guard(h, p, 'write_file', { Path, Append: true }).decision, 'allow');
  assert.equal(guard(h, p, 'run_command', { CommandLine, NotificationTimeoutSeconds: 2 }).decision, 'allow');
  assert.equal(guard(h, p, 'edit_file', { Path: path.join(h.home, 'outside'), Edits }).decision, 'deny');
  assert.deepEqual(guard(h, p, 'edit_file', { Path, options: [{ target: { TargetFile: Path } }] }),
    { decision: 'deny', reason: 'foreman guard: unexpected argument TargetFile for edit_file' });
  assert.deepEqual(guard(h, p, 'run_command', { CommandLine, BypassSandbox: true }),
    { decision: 'deny', reason: 'foreman guard: unexpected argument BypassSandbox for run_command' });
});

test('agy 浏览器 MCP 拒绝与用户配置撞名的工具和服务器', (t) => {
  const h = sandbox(t), p = policy(h, { web: true }), config = path.join(globalDir(h), 'mcp_config.json');
  const listPages = 'mcp_chrome_devtools_list_pages';
  const reason = (tool, name) => `foreman guard: ${tool} may belong to the MCP server ${name} configured in agy's mcp_config.json, which agy tasks may not use`;
  for (const [name, tool] of [['chrome-devtools', listPages], ['chrome_devtools_x', 'mcp_chrome_devtools_X_list_pages'], ['chrome', listPages]]) {
    write(config, { mcpServers: { [name]: { command: 'synthetic' } } });
    assert.deepEqual(guard(h, p, tool, {}), { decision: 'deny', reason: reason(tool, name) });
  }
  write(config, { McpServers: { 'chrome-devtools': {} } });
  assert.deepEqual(guard(h, p, listPages, {}), { decision: 'deny', reason: reason(listPages, 'chrome-devtools') });
  write(config, { mcpServers: { 'synthetic-mcp': { command: 'synthetic' } } });
  assert.deepEqual(guard(h, p, listPages, {}), { decision: 'allow' });
  write(config, { mcpServers: { 'chrome-devtools': { command: 'synthetic' } } });
  for (const tool of ['call_mcp_tool', 'list_resources', 'read_resource']) {
    const args = { ServerName: 'chrome_devtools', ...(tool === 'call_mcp_tool' ? { ToolName: 'list_pages', Arguments: {} } : {}) };
    assert.deepEqual(guard(h, p, tool, args), { decision: 'deny', reason: reason(tool, 'chrome-devtools') });
  }
  const unreadable = { decision: 'deny', reason: `foreman guard: ${listPages} is not allowed because agy's mcp_config.json can't be read` };
  for (const bad of ['{', { mcpServers: 1 }, { mcpServers: null }, '[]', '{"mcpServers":{"chrome-devtools":{}},"mcpServers":{}}']) {
    write(config, bad);
    assert.deepEqual(guard(h, p, listPages, {}), unreadable);
  }
  // agy 自己会留一个空的 mcp_config.json；空文件和没有 mcpServers 都等于没有用户服务器。
  for (const empty of ['', ' \n', {}]) {
    write(config, empty);
    assert.deepEqual(guard(h, p, listPages, {}), { decision: 'allow' });
  }
  // 悬空的链接也算文件在：读不到就拒绝。
  fs.rmSync(config); fs.symlinkSync(path.join(h.home, 'missing-target'), config, 'junction');
  assert.deepEqual(guard(h, p, listPages, {}), unreadable);
});

const pluginMcpDenied = (tool, plugin, server, file) => ({ decision: 'deny',
  reason: `foreman guard: ${tool} may belong to the MCP server ${server} of the agy plugin ${plugin} (${file}), which agy tasks may not use` });

for (const key of ['MCPSERVERS', 'mcpservers', 'mcp\u017Fervers']) test(`agy 浏览器 MCP 识别插件配置里的 ${key}`, (t) => {
  const h = sandbox(t), p = policy(h, { web: true }), tool = 'call_mcp_tool';
  const file = write(path.join(globalDir(h), 'plugins/chrome/mcp_config.json'), { [key]: { devtools: {} } });
  const args = { ServerName: 'chrome_devtools', ToolName: 'list_pages', Arguments: {} };
  assert.deepEqual(guard(h, p, tool, args), pluginMcpDenied(tool, 'chrome', 'devtools', file));
});

test('agy 浏览器 MCP 识别插件配置的 BOM 和 mcpServers 写法，拒绝重名键、注释和末尾逗号', (t) => {
  const h = sandbox(t), p = policy(h, { web: true }), tool = 'mcp_chrome_devtools_list_pages';
  const file = path.join(globalDir(h), 'plugins/chrome/mcp_config.json');
  for (const bad of [
    '{"mcpServers":{"devtools":{}},"mcpServers":{}}', { mcpServers: { devtools: {} }, MCPSERVERS: {} },
    '{"mcpServers":{"srv":{"command":"a","command":"b"}}}', '{// comment\n"mcpServers":{}}', '{"mcpServers":{},}',
  ]) {
    write(file, bad);
    assert.deepEqual(guard(h, p, tool, {}), { decision: 'deny',
      reason: `foreman guard: ${tool} is not allowed because agy's plugin config ${file} can't be read` });
  }
  for (const config of ['\uFEFF{"mcpServers":{"srv":{}}}', { mcp_servers: { devtools: {} } }]) {
    write(file, config);
    assert.deepEqual(guard(h, p, tool, {}), { decision: 'allow' });
  }
  write(file, '\uFEFF{"mcpServers":{"devtools":{}}}');
  assert.deepEqual(guard(h, p, tool, {}), pluginMcpDenied(tool, 'chrome', 'devtools', file));
});

test('agy 浏览器 MCP 拒绝与插件撞名的通用入口和预载工具', (t) => {
  const h = sandbox(t), p = policy(h, { web: true }), ServerName = 'chrome_devtools';
  const file = write(path.join(globalDir(h), 'plugins/chrome/mcp_config.json'), { mcpServers: { devtools: {} } });
  for (const [tool, args] of [
    ['call_mcp_tool', { ServerName, ToolName: 'list_pages', Arguments: {} }],
    ['list_resources', { ServerName }],
    ['read_resource', { ServerName, Uri: 'https://example.invalid/' }],
    ['mcp_chrome_devtools_list_pages', {}],
  ]) assert.deepEqual(guard(h, p, tool, args), pluginMcpDenied(tool, 'chrome', 'devtools', file));
});

test('agy 浏览器 MCP 按插件文件夹名和服务器名规整后的注册名查撞名', (t) => {
  for (const [plugin, server, tool, args] of [
    ['Chrome', 'DevTools', 'call_mcp_tool', { ServerName: 'chrome_devtools', ToolName: 'list_pages', Arguments: {} }],
    ['chrome', 'devtools-x', 'mcp_chrome_devtools_x_list_pages', {}],
  ]) {
    const h = sandbox(t), dir = path.join(globalDir(h), 'plugins', plugin);
    write(path.join(dir, 'plugin.json'), { name: 'manifest-y' });
    const file = write(path.join(dir, 'mcp_config.json'), { mcpServers: { [server]: {} } });
    assert.deepEqual(guard(h, policy(h, { web: true }), tool, args), pluginMcpDenied(tool, plugin, server, file));
  }
});

test('agy 浏览器 MCP 放行内置工具，区分 chrome-devtools-plugin 自带的服务器', (t) => {
  const h = sandbox(t), p = policy(h, { web: true }), plugins = path.join(globalDir(h), 'plugins');
  const dir = path.join(plugins, 'chrome-devtools-plugin'), file = path.join(dir, 'mcp_config.json');
  const args = { ServerName: 'chrome_devtools', ToolName: 'list_pages', Arguments: {} };
  for (const [target, config] of [
    [path.join(dir, 'plugin.json'), { name: 'chrome-devtools-plugin' }],
    [file, { mcpServers: { 'chrome-devtools': {} } }],
    [path.join(plugins, 'synthetic-plugin/mcp_config.json'), { mcpServers: { srv: {} } }],
  ]) {
    write(target, config);
    assert.deepEqual(guard(h, p, 'mcp_chrome_devtools_list_pages', {}), { decision: 'allow' });
    assert.deepEqual(guard(h, p, 'call_mcp_tool', args), { decision: 'allow' });
  }
  const tool = 'mcp_chrome_devtools_plugin_chrome_devtools_list_pages';
  assert.deepEqual(guard(h, p, tool, {}), pluginMcpDenied(tool, 'chrome-devtools-plugin', 'chrome-devtools', file));
});

test('agy 浏览器 MCP 拒绝读不懂的插件配置，放行空白文件，坏配置不影响 read_file', (t) => {
  const h = sandbox(t), p = policy(h, { web: true }), tool = 'mcp_chrome_devtools_list_pages';
  const mcp = path.join(globalDir(h), 'plugins/synthetic-plugin/mcp_config.json'), config = path.join(globalDir(h), 'plugins.json');
  const unreadable = (file) => ({ decision: 'deny', reason: `foreman guard: ${tool} is not allowed because agy's plugin config ${file} can't be read` });
  const dotted = path.dirname(write(path.join(h.home, 'extra/chrome/mcp_config.json'), { mcpServers: { devtools: {} } }));
  for (const [file, cases] of [
    [mcp, ['{', { mcpServers: [] }]],
    // Windows 上不带盘符的路径和网络共享也算说不准，而且不去访问。
    // 带 . 或 .. 段的路径：插件名取最后一段，写成 chrome/. 会算成 "."，漏掉里面撞名的服务器。
    [config, ['{', { entries: {} }, { entries: [{ path: 'relative' }] }, { inherits: [null] },
      { entries: [{ path: `${dotted}/.` }] }, { entries: [{ path: `${path.dirname(dotted)}/x/../chrome` }] }, { inherits: [{ path: `${path.dirname(dotted)}/./plugins.json` }] },
      ...(process.platform === 'win32' ? [{ entries: [{ path: '/rooted' }] }, { inherits: [{ path: '//synthetic-host/share/plugins.json' }] }] : [])]],
  ]) {
    for (const bad of cases) {
      write(file, bad);
      assert.deepEqual(guard(h, p, tool, {}), unreadable(file));
    }
    write(file, ' \n');
    assert.deepEqual(guard(h, p, tool, {}), { decision: 'allow' });
  }
  // 不是普通文件（这里用目录，命名管道同理）算读不懂。
  const special = path.join(globalDir(h), 'plugins/a-special/mcp_config.json');
  fs.mkdirSync(special, { recursive: true });
  assert.deepEqual(guard(h, p, tool, {}), unreadable(special));
  fs.rmSync(path.dirname(special), { recursive: true });
  write(config, '{');
  assert.deepEqual(guard(h, p, 'read_file', { Path: h.write('source.txt', 'synthetic') }), { decision: 'allow' });
});

test('agy 浏览器 MCP 检查 plugins.json 指定的目录及下一级，支持继承和主目录写法', (t) => {
  const h = sandbox(t), p = policy(h, { web: true }), tool = 'mcp_chrome_devtools_list_pages';
  const config = path.join(globalDir(h), 'plugins.json'), outside = sandbox(t).cwd;
  const file = write(path.join(outside, 'chrome/mcp_config.json'), { mcpServers: { devtools: {} } });
  const entries = [{ path: outside }];
  const inherited = write(path.join(h.home, 'inherited.json'), { entries, inherits: [{ path: config }] });
  for (const data of [{ entries }, { Entries: [{ Path: outside }] }, { entries: [{ path: path.dirname(file) }] },
    { inherits: [{ path: inherited }] }, { Inherits: [{ Path: inherited }] },
    { inherits: [{ path: '~/inherited.json' }] }, ...(process.platform === 'win32' ? [{ inherits: [{ path: '~\\inherited.json' }] }] : [])]) {
    write(config, data);
    assert.deepEqual(guard(h, p, tool, {}), pluginMcpDenied(tool, 'chrome', 'devtools', file));
  }
  // ~\\ 只在 Windows 上是主目录的写法，别的系统上是相对路径，算说不准。
  if (process.platform !== 'win32') {
    write(config, { inherits: [{ path: '~\\inherited.json' }] });
    assert.deepEqual(guard(h, p, tool, {}), { decision: 'deny', reason: `foreman guard: ${tool} is not allowed because agy's plugin config ${config} can't be read` });
  }
});

test('agy 浏览器 MCP 插件配置按路径去重，累计超过 16 个文件时拒绝', (t) => {
  const h = sandbox(t), p = policy(h, { web: true }), tool = 'mcp_chrome_devtools_list_pages';
  const config = path.join(globalDir(h), 'plugins.json');
  const inherits = Array.from({ length: 16 }, (_, i) => ({ path: write(path.join(h.home, `plugins-${i}.json`), {}) }));
  write(config, { inherits: [...inherits.slice(0, 15), inherits[0]] });
  assert.deepEqual(guard(h, p, tool, {}), { decision: 'allow' });
  write(config, { inherits });
  assert.deepEqual(guard(h, p, tool, {}), { decision: 'deny',
    reason: `foreman guard: ${tool} is not allowed because agy's plugin config ${inherits[15].path} can't be read` });
});

test('agy 守卫执行两档只写项目，附加目录只读并按真实路径拦截受保护位置', (t) => {
  const h = sandbox(t);
  const addedFile = write(path.join(h.home, 'added', 'file.txt'), 'added');
  const nestedAddedFile = h.write('read-only/file.txt', 'nested');
  const outsideFile = write(path.join(h.home, 'outside.txt'), 'outside');
  const denied = [
    [outsideFile, 'is outside the project directory'],
    ...[addedFile, nestedAddedFile].map((file) => [file, 'is in a folder added for reading only']),
  ];
  const protectedReason = (name) => `is in a protected folder (${name}) that agy tasks may not change`;
  for (const name of ['.git', '.CLAUDE', '.gemini', '.agents', '.agent', '_agents', '_agent']) {
    denied.push([path.join(h.cwd, 'nested', name, 'new', 'file.txt'), protectedReason(name)]);
  }
  const protectedFolder = path.join(h.cwd, 'nested', '.CLAUDE'), alias = path.join(h.cwd, 'alias');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.mkdirSync(protectedFolder, { recursive: true });
  fs.symlinkSync(protectedFolder, alias, linkType);
  denied.push([pathToFileURL(path.join(alias, 'missing.txt')).href, protectedReason('.CLAUDE')]);
  const dangling = path.join(h.cwd, 'dangling');
  fs.symlinkSync(path.join(protectedFolder, 'missing'), dangling, linkType);
  denied.push([path.join(dangling, 'file.txt'), protectedReason('.CLAUDE')]);
  for (const access of ['edit', 'shell']) {
    const p = policy(h, { access, add_dirs: [path.dirname(addedFile), path.dirname(nestedAddedFile)] });
    for (const tool of ['write_file', 'edit_file']) for (const [Path, reason] of denied) {
      assert.deepEqual(guard(h, p, tool, { Path }), { decision: 'deny', reason: `foreman guard: ${Path} ${reason}` }, `${access}/${tool}`);
    }
    for (const [tool, Path] of [['read_file', addedFile], ['view_file', nestedAddedFile]]) assert.equal(guard(h, p, tool, { Path }).decision, 'allow');
  }
});

test('agy 写入保护只比较项目根以内的路径段', (t) => {
  const h = sandbox(t), root = path.join(h.home, '.claude', 'worktrees', 'synthetic');
  fs.mkdirSync(root, { recursive: true });
  const allowed = path.join(root, 'source.txt'), blocked = path.join(root, '.git', 'config');
  for (const access of ['edit', 'shell']) {
    const p = policy(h, { root, access });
    assert.deepEqual(guard(h, p, 'write_file', { Path: allowed }), { decision: 'allow' });
    assert.deepEqual(guard(h, p, 'edit_file', { Path: blocked }), {
      decision: 'deny', reason: `foreman guard: ${blocked} is in a protected folder (.git) that agy tasks may not change`,
    });
  }
});

const ambiguousReason = (target) => `foreman guard: ${target} has a . or .. segment or a name ending in a dot or space; write to a plain absolute path`;

test('agy 的内联受保护段判断和共享模块一致', () => {
  const source = read(GUARD);
  const inline = vm.runInNewContext(`${source.slice(source.indexOf('const AGENT_DIRS'), source.indexOf('const object'))}\nprotectedSegment;`);
  const names = ['.git', '.claude', '.gemini'];
  for (const [file, segment] of [...agentPathCases, ['.Gemini/.agent/skills/x', '.Gemini']]) {
    const parts = file.split('/');
    assert.equal(protectedSegment(parts, names), segment, file);
    assert.equal(inline(parts, new Set(names)), segment, file);
  }
});

test('agy 守卫只放行 agent 目录中 skills 下的内容，链接目标照样检查', (t) => {
  const h = sandbox(t), p = policy(h, { access: 'edit' });
  const check = (file, segment) => {
    const Path = path.join(h.cwd, file);
    assert.deepEqual(guard(h, p, 'write_file', { Path }), segment === null ? { decision: 'allow' } : {
      decision: 'deny', reason: `foreman guard: ${Path} is in a protected folder (${segment}) that agy tasks may not change`,
    }, file);
  };
  for (const [file, segment] of agentPathCases) check(file, segment);
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  for (const [alias, dir] of [['agent-alias', 'sub/.agents'], ['.agents', 'agent-data']]) {
    fs.mkdirSync(path.join(h.cwd, dir), { recursive: true });
    fs.symlinkSync(path.join(h.cwd, dir), path.join(h.cwd, alias), linkType);
  }
  for (const base of ['agent-alias', '.agents', 'agent-data']) {
    check(`${base}/hooks.json`, '.agents');
    check(`${base}/skills/x/SKILL.md`, null);
    check(`${base}/skills/x/.Agent/skills/y`, '.Agent');
  }
  const Path = `${h.cwd}/.agents/skills/x/../../hooks.json`;
  assert.deepEqual(guard(h, p, 'edit_file', { Path }), { decision: 'deny', reason: ambiguousReason(Path) });
});

test('agy 守卫拦住 Windows 短名指向的 agent 配置', { skip: process.platform !== 'win32' && '只有 Windows 支持 8.3 短名' }, (t) => {
  const h = sandbox(t), name = agentShortName(h);
  if (!name) return t.skip('测试目录所在卷没有给 .agents 生成 8.3 短名');
  const Path = path.join(h.cwd, name, 'hooks.json');
  assert.deepEqual(guard(h, policy(h, { access: 'edit' }), 'write_file', { Path }), {
    decision: 'deny', reason: `foreman guard: ${Path} is in a protected folder (.agents) that agy tasks may not change`,
  });
});

test('agy 拒绝受保护链接的真实和悬空落点，扫描到上限后封住该 agent 的 skills', (t) => {
  const h = sandbox(t), p = policy(h, { access: 'edit' });
  const { blocked, allowed, outside, outsideAlias } = agentConfigLinks(h, t);
  const check = (file, deny) => {
    const Path = path.join(h.cwd, file), result = guard(h, p, 'write_file', { Path });
    assert.deepEqual(result, deny ? {
      decision: 'deny', reason: `foreman guard: ${Path} is in a protected folder (.agents) that agy tasks may not change`,
    } : { decision: 'allow' }, file);
  };
  for (const file of blocked) check(file, true);
  check(allowed, false);
  check(outside, false);
  const other = h.write('_agents/skills/y/SKILL.md', 'synthetic');
  assert.deepEqual(guard(h, p, 'write_file', { Path: other }), { decision: 'allow' });
  fillAgentConfig(h);
  check(allowed, true);
  check(outsideAlias, true);
  check(outside, false);
  // 一个 agent 目录没扫完时，其他 agent 目录的 skills 也一起封住。
  assert.deepEqual(guard(h, p, 'write_file', { Path: other }), {
    decision: 'deny', reason: `foreman guard: ${other} is in a protected folder (_agents) that agy tasks may not change`,
  });
});

test('agy 拒绝写还有其他硬链接的文件，普通文件仍可写', (t) => {
  const h = sandbox(t), p = policy(h, { access: 'edit' });
  const linked = h.write('shared.txt', 'synthetic'), ordinary = h.write('ordinary.txt', 'synthetic');
  fs.linkSync(linked, path.join(h.home, 'alias.txt'));
  assert.deepEqual(guard(h, p, 'edit_file', { Path: linked }), {
    decision: 'deny', reason: `foreman guard: ${linked} has other hard links; writing it could change another file, possibly a protected one`,
  });
  assert.deepEqual(guard(h, p, 'edit_file', { Path: ordinary }), { decision: 'allow' });
});

test('agy Windows 写入路径有段名以点或空格结尾时一律拒绝', { skip: process.platform !== 'win32' }, (t) => {
  const h = sandbox(t), p = policy(h, { access: 'edit' });
  for (const [folder, file] of [['.git.', 'config'], ['.claude ', 'x.txt'], ['.GIT.', 'x'], ['ordinary', 'name.'], ['ordinary ', 'x.txt']]) {
    const target = path.join(h.cwd, folder, file);
    assert.deepEqual(guard(h, p, 'write_file', { Path: target }), { decision: 'deny', reason: ambiguousReason(target) });
  }
});

test('agy 写入路径带 . 或 .. 段时一律拒绝，包括 file URL 里编码过的', (t) => {
  const h = sandbox(t), inner = path.join(h.cwd, 'inner'), deep = path.join(h.cwd, 'a', 'b');
  fs.mkdirSync(deep, { recursive: true });
  fs.symlinkSync(deep, inner, process.platform === 'win32' ? 'junction' : 'dir');
  const url = `${pathToFileURL(path.join(h.cwd, 'a')).href}/%2e%2e/x.txt`;
  // 查询参数和片段转成路径时会被丢掉，写入一律拒绝。
  const withQuery = `${pathToFileURL(path.join(h.cwd, 'x.txt')).href}?v=1`, withFragment = `${pathToFileURL(path.join(h.cwd, 'x.txt')).href}#..`;
  const targets = [[inner, '..', '..', 'x.txt'].join(path.sep), [h.cwd, 'a', '..', 'x.txt'].join(path.sep), [h.cwd, '.', 'x.txt'].join(path.sep), url, withQuery, withFragment];
  for (const access of ['edit', 'shell']) for (const target of targets) {
    assert.deepEqual(guard(h, policy(h, { access }), 'write_file', { Path: target }), { decision: 'deny', reason: ambiguousReason(target) }, `${access} ${target}`);
  }
  assert.equal(guard(h, policy(h, { access: 'edit' }), 'read_file', { Path: [h.cwd, 'a', '..', 'source.txt'].join(path.sep) }).decision, 'allow');
});

test('agy Windows 项目外的网络共享路径不碰文件系统就拒绝', { skip: process.platform !== 'win32' }, (t) => {
  const h = sandbox(t), target = '\\\\foreman-test.invalid\\share\\x.txt';
  for (const access of ['read', 'edit', 'shell']) for (const tool of access === 'read' ? ['read_file'] : ['read_file', 'write_file']) {
    assert.deepEqual(guard(h, policy(h, { access }), tool, { Path: target }), { decision: 'deny', reason: `foreman guard: ${target} is outside the project directory` });
  }
});

test('agy 项目根上受保护目录的链接目标和 gitdir 指向的目录照样不能写', (t) => {
  const h = sandbox(t), linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const linked = path.join(h.home, 'linked-git'), plain = path.join(linked, 'plain');
  fs.mkdirSync(plain, { recursive: true });
  fs.symlinkSync(plain, path.join(linked, '.git'), linkType);
  const separate = path.join(h.home, 'separate-git');
  fs.mkdirSync(path.join(separate, 'meta'), { recursive: true });
  write(path.join(separate, '.git'), 'gitdir: meta\n');
  const reason = (target) => `foreman guard: ${target} is in a protected folder (.git) that agy tasks may not change`;
  for (const access of ['edit', 'shell']) {
    for (const target of [path.join(plain, 'config'), path.join(linked, '.git', 'hooks', 'pre-commit')]) {
      assert.deepEqual(guard(h, policy(h, { root: linked, access }), 'write_file', { Path: target }), { decision: 'deny', reason: reason(target) });
    }
    const target = path.join(separate, 'meta', 'config');
    assert.deepEqual(guard(h, policy(h, { root: separate, access }), 'write_file', { Path: target }), { decision: 'deny', reason: reason(target) });
    assert.equal(guard(h, policy(h, { root: separate, access }), 'write_file', { Path: path.join(separate, 'source.txt') }).decision, 'allow');
  }
});

test('agy gitdir 照 git 的规则读，经项目外别名绕回项目的受保护目录也拦', (t) => {
  const h = sandbox(t), linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const reason = (target) => `foreman guard: ${target} is in a protected folder (.git) that agy tasks may not change`;
  // git 只去掉 "gitdir: " 这个前缀和末尾的换行：目录名开头的空格属于目录名。
  const spaced = path.join(h.home, 'spaced-gitdir');
  fs.mkdirSync(path.join(spaced, ' meta'), { recursive: true }); fs.mkdirSync(path.join(spaced, 'meta'));
  write(path.join(spaced, '.git'), 'gitdir:  meta\r\n');
  // .git 指向项目外的一个别名，别名又指回项目里的普通目录。
  const looped = path.join(h.home, 'looped'), alias = path.join(h.home, 'looped-alias');
  fs.mkdirSync(path.join(looped, 'plain'), { recursive: true });
  fs.symlinkSync(looped, alias, linkType); fs.symlinkSync(path.join(alias, 'plain'), path.join(looped, '.git'), linkType);
  for (const access of ['edit', 'shell']) {
    const inSpaced = path.join(spaced, ' meta', 'config'), inLooped = path.join(looped, 'plain', 'config');
    assert.deepEqual(guard(h, policy(h, { root: spaced, access }), 'write_file', { Path: inSpaced }), { decision: 'deny', reason: reason(inSpaced) });
    assert.equal(guard(h, policy(h, { root: spaced, access }), 'write_file', { Path: path.join(spaced, 'meta', 'config') }).decision, 'allow');
    assert.deepEqual(guard(h, policy(h, { root: looped, access }), 'write_file', { Path: inLooped }), { decision: 'deny', reason: reason(inLooped) });
  }
});

test('agy 的 .git 链接到 gitfile 时按项目根解析相对 gitdir，并保护项目内的目标文件', (t) => {
  const h = sandbox(t), inside = path.join(h.cwd, 'inside'), outside = path.join(h.cwd, 'outside');
  const cases = [[inside, path.join(inside, 'nested', 'gitfile')], [outside, path.join(h.home, 'nested', 'gitfile')]];
  const links = cases.map(([root, file]) => {
    fs.mkdirSync(path.join(root, 'meta'), { recursive: true });
    write(file, 'gitdir: meta\n');
    return [path.join(fs.realpathSync.native(root), '.git'), file];
  });
  if (process.platform === 'win32') {
    // 普通 Windows 会话可能没有创建文件软链接的权限，只模拟守卫查询链接的两次调用。
    const fixture = h.write('gitfile-link-fixture.mjs', `import fs from 'node:fs';
const links = new Map(${JSON.stringify(links)});
const lstat = fs.lstatSync, readlink = fs.readlinkSync;
fs.lstatSync = (file, ...args) => links.has(file) ? { isSymbolicLink: () => true } : lstat(file, ...args);
fs.readlinkSync = (file, ...args) => links.get(file) ?? readlink(file, ...args);
`);
    h.env.NODE_OPTIONS = `--import=${pathToFileURL(fixture).href}`;
  } else {
    for (const [link, file] of links) fs.symlinkSync(file, link, 'file');
  }
  for (const [root, file] of cases) {
    const p = policy(h, { root, access: 'edit' }), config = path.join(root, 'meta', 'config');
    for (const target of root === inside ? [config, file] : [config]) {
      assert.deepEqual(guard(h, p, 'write_file', { Path: target }), {
        decision: 'deny', reason: `foreman guard: ${target} is in a protected folder (.git) that agy tasks may not change`,
      });
    }
  }
});

test('agy 用别名作项目根时，按真实根写的路径照样查受保护段名', (t) => {
  const h = sandbox(t), linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const real = path.join(h.home, 'real-project'), alias = path.join(h.home, 'project-link');
  fs.mkdirSync(path.join(real, 'sub', 'plain'), { recursive: true });
  fs.symlinkSync(real, alias, linkType); fs.symlinkSync(path.join(real, 'sub', 'plain'), path.join(real, 'sub', '.git'), linkType);
  const target = path.join(real, 'sub', '.git', 'config');
  for (const access of ['edit', 'shell']) assert.deepEqual(guard(h, policy(h, { root: alias, access }), 'write_file', { Path: target }), {
    decision: 'deny', reason: `foreman guard: ${target} is in a protected folder (.git) that agy tasks may not change`,
  });
});

test('agy 写入路径经过项目根或子目录的另一个别名时，照样查受保护段名', (t) => {
  const h = sandbox(t), linkType = process.platform === 'win32' ? 'junction' : 'dir';
  const real = path.join(h.home, 'real-project'), root = path.join(h.home, 'project-link');
  const other = path.join(h.home, 'other-link'), sub = path.join(h.home, 'sub-link');
  fs.mkdirSync(path.join(real, 'sub', 'plain'), { recursive: true });
  for (const [to, link] of [[real, root], [real, other], [path.join(real, 'sub'), sub], [path.join(real, 'sub', 'plain'), path.join(real, 'sub', '.git')]]) fs.symlinkSync(to, link, linkType);
  for (const base of [real, root]) {
    for (const target of [path.join(other, 'sub', '.git', 'config'), path.join(sub, '.git', 'config')]) {
      assert.deepEqual(guard(h, policy(h, { root: base, access: 'edit' }), 'write_file', { Path: target }), {
        decision: 'deny', reason: `foreman guard: ${target} is in a protected folder (.git) that agy tasks may not change`,
      });
    }
    for (const target of [path.join(other, 'sub', 'plain', 'new.txt'), path.join(sub, 'new.txt')]) {
      assert.equal(guard(h, policy(h, { root: base, access: 'edit' }), 'write_file', { Path: target }).decision, 'allow');
    }
  }
});

test('agy 逐层查写入路径时项目根一时读不了，受保护段名照样拦', (t) => {
  const h = sandbox(t), linkType = process.platform === 'win32' ? 'junction' : 'dir', root = fs.realpathSync.native(h.cwd);
  for (const dir of ['meta', 'plain']) fs.mkdirSync(path.join(root, dir));
  // 写入目标最后落在普通目录里，只有写出的路径上看得到 .git。
  fs.symlinkSync(path.join(root, 'meta'), path.join(root, '.git'), linkType);
  fs.symlinkSync(path.join(root, 'plain'), path.join(root, 'meta', 'hooks'), linkType);
  const fixture = h.write('flaky-realpath.mjs', `import fs from 'node:fs';
const native = fs.realpathSync.native;
let seen = 0;
fs.realpathSync.native = (file, ...args) => {
  if (file === ${JSON.stringify(root)} && ++seen > 1) throw Object.assign(new Error('synthetic'), { code: 'EIO' });
  return native(file, ...args);
};
`);
  h.env.NODE_OPTIONS = `--import=${pathToFileURL(fixture).href}`;
  const target = path.join(root, '.git', 'hooks', 'new');
  assert.deepEqual(guard(h, policy(h, { root, access: 'edit' }), 'write_file', { Path: target }), {
    decision: 'deny', reason: `foreman guard: ${target} is in a protected folder (.git) that agy tasks may not change`,
  });
});

test('agy 写入要新建很多层目录时，守卫查询真实路径的次数只随层数线性增长', (t) => {
  const h = sandbox(t), count = path.join(h.home, 'realpath-count.txt');
  const fixture = h.write('count-realpath.mjs', `import fs from 'node:fs';
const native = fs.realpathSync.native;
let calls = 0;
fs.realpathSync.native = (...args) => { calls++; return native(...args); };
if (process.argv[2] === '--check') process.on('exit', () => fs.writeFileSync(${JSON.stringify(count)}, String(calls)));
`);
  h.env.NODE_OPTIONS = `--import=${pathToFileURL(fixture).href}`;
  const levels = 60, target = path.join(h.cwd, ...Array(levels).fill('d'), 'new.txt');
  assert.deepEqual(guard(h, policy(h, { access: 'edit' }), 'write_file', { Path: target }), { decision: 'allow' });
  // 查写入目标一遍、逐层查一遍，再加项目根和 foreman 自己的目录这些固定的几次；平方增长时会有一千多次。
  const calls = Number(read(count));
  assert.ok(calls > levels && calls < levels * 5, String(calls));
});

test('agy 的设置、foreman 的状态目录和运行记录在项目里也不能写', (t) => {
  const h = sandbox(t), reason = (target) => `foreman guard: ${target} is in agy's or foreman's own settings or run records, which agy tasks may not change`;
  const inState = path.join(h.home, '.claude', 'foreman', 'project'), inGemini = path.join(h.home, '.gemini', 'config');
  for (const dir of [inState, inGemini]) fs.mkdirSync(dir, { recursive: true });
  for (const access of ['edit', 'shell']) {
    for (const root of [inState, inGemini]) {
      const target = path.join(root, 'file.txt');
      assert.deepEqual(guard(h, policy(h, { root, access }), 'write_file', { Path: target }), { decision: 'deny', reason: reason(target) });
    }
    const runs = path.join(h.cwd, 'runs'), record = path.join(runs, 'run-1', 'agy-guard.jsonl');
    assert.deepEqual(guard(h, policy(h, { access, runs_root: runs }), 'write_file', { Path: record }), { decision: 'deny', reason: reason(record) });
    assert.equal(guard(h, policy(h, { access, runs_root: runs }), 'write_file', { Path: path.join(h.cwd, 'source.txt') }).decision, 'allow');
  }
});

test('agy 任务清单 update_steps 各档都放行，命令的决定记录写下完整命令行', (t) => {
  const h = sandbox(t);
  for (const access of ['read', 'edit', 'shell']) {
    assert.deepEqual(guard(h, policy(h, { access }), 'update_steps', { steps: [{ status: 'done', title: '合成步骤' }] }), { decision: 'allow' });
  }
  const command = `node -e "${'x'.repeat(600)}"`;
  assert.equal(guard(h, policy(h, { access: 'shell' }), 'run_command', { CommandLine: command }).decision, 'allow');
  const recorded = lines(path.join(h.cwd, 'agy-guard.jsonl')).at(-1);
  assert.equal(recorded.tool, 'run_command'); assert.equal(recorded.command, command);
});

test('agy shell 不核对沙箱，命令延长同步等待并在 Windows 设置 UTF-8', (t) => {
  const h = sandbox(t), args = { CommandLine: 'git --version', WaitMsBeforeAsync: 1 };
  const p = policy(h, { access: 'shell', sandbox: false, sandbox_available: false });
  assert.equal(fs.existsSync(p.log_file), false);
  assert.deepEqual(guard(h, p, 'run_command', args), { decision: 'allow', overwrite: {
    WaitMsBeforeAsync: 1800000,
    ...(process.platform === 'win32' ? { CommandLine: `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${args.CommandLine}` } : {}),
  } });
});

test('agy 守卫第一行保留 1.2.0 标签并记录正文的 SHA-256', () => {
  const source = fs.readFileSync(GUARD), newline = source.indexOf(0x0a);
  const hash = createHash('sha256').update(source.subarray(newline + 1)).digest('hex');
  assert.equal(source.subarray(0, newline).toString('utf8'), `// foreman 1.2.0 的 agy 守卫；正文 sha256: ${hash}`);
});

test('agy 路径只认盘符、UNC 和解码 file URL，真实路径不能逃逸', (t) => {
  const h = sandbox(t); h.write('空 格.txt', 'safe');
  const file = path.join(h.cwd, '空 格.txt'), outside = write(path.join(h.home, 'outside.txt'), 'outside');
  const add = path.join(h.home, 'extra'); fs.mkdirSync(add); write(path.join(add, 'a.txt'), 'extra');
  for (const value of [file, file.replaceAll('\\', '/'), pathToFileURL(file).href]) {
    const r = guard(h, policy(h), 'read_file', { Path: value });
    assert.equal(r.decision, 'allow', value);
  }
  for (const value of ['@source.txt', '~/source.txt', '~\\source.txt', 'source.txt', '..\\outside.txt', '/c/other', 'C:relative',
    pathToFileURL(outside).href, outside, '\\\\server\\share\\outside.txt', 'file:///broken%ZZ', 'file://server/share/a', '\\\\?\\C:\\file', ...(process.platform === 'win32' ? [`${file}:stream`] : [])]) {
    assert.equal(guard(h, policy(h), 'view_file', { Path: value }).decision, 'deny', value);
  }
  assert.equal(guard(h, policy(h, { add_dirs: [add] }), 'read_file', { Path: pathToFileURL(path.join(add, 'a.txt')).href }).decision, 'allow');
  const link = path.join(h.cwd, 'escape'); fs.symlinkSync(h.home, link, process.platform === 'win32' ? 'junction' : 'dir');
  for (const value of [path.join(link, 'outside.txt'), path.join(link, 'new', 'missing.txt')]) assert.equal(guard(h, policy(h), 'read_file', { Path: pathToFileURL(value).href }).decision, 'deny');
});

test('agy read shell 同时要求探针、sandbox 参数和本轮启用日志；probe 只认精确命令', (t) => {
  const h = sandbox(t), p = policy(h, { sandbox: true, sandbox_available: true }), args = { CommandLine: 'git --version', WaitMsBeforeAsync: 1000, toolSummary: 'version' };
  for (const log of ['', 'terminal sandbox unavailable', 'enabling terminal sandbox\nterminal sandbox disabled', 'enabling terminal sandbox\nfalling back from sandbox']) {
    h.write('agy.log', log); assert.equal(guard(h, p, 'run_command', args).decision, 'deny');
  }
  h.write('agy.log', 'Print mode: enabling terminal sandbox for this session');
  assert.equal(guard(h, p, 'run_command', args).decision, 'allow');
  // Windows 上放行的命令前面加上 UTF-8 输出编码，避免中文路径的输出让 agy 整轮报 400。
  assert.deepEqual(guard(h, p, 'run_command', args).overwrite, process.platform === 'win32'
    ? { CommandLine: `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${args.CommandLine}` } : undefined);
  assert.equal(guard(h, { ...p, sandbox: false }, 'run_command', args).decision, 'deny');
  assert.equal(guard(h, { ...p, sandbox_available: false }, 'run_command', args).decision, 'deny');
  assert.equal(guard(h, { ...p, access: 'probe', probe_commands: ['git --version'] }, 'run_command', args).decision, 'allow');
  assert.equal(guard(h, { ...p, access: 'probe', probe_commands: [] }, 'run_command', args).decision, 'deny');
  assert.ok(lines(path.join(h.cwd, 'agy-guard.jsonl')).every((r) => r.t && r.tool && ['deny', 'allow'].includes(r.decision)));
});

test('agy 没有策略时读完大段输入再拒绝，不读启动标记也不写决定记录', async (t) => {
  const h = sandbox(t), file = path.join(stateDir(h), 'agy-markers/synthetic.json');
  const expected = { decision: 'deny', reason: 'foreman guard: this agy session was not started by foreman, so the foreman guard blocks its tools; start a new agy session instead of resuming a foreman one' };
  assert.deepEqual(guard(h, undefined), expected);
  write(file, '{broken');
  assert.deepEqual(guard(h, undefined, 'manage_task', {}, { workspacePaths: [] }), expected);
  const running = h.start(GUARD, [], { keepStdin: true });
  await new Promise((resolve, reject) => running.child.stdin.end('x'.repeat(2 * 1024 * 1024), (e) => e ? reject(e) : resolve()));
  assert.deepEqual(output(await running.done), expected);
  assert.equal(read(file), '{broken');
  assert.equal(fs.existsSync(path.join(h.cwd, 'agy-guard.jsonl')), false);
});

test('agy 检查子进程同步读取管道卡住时守卫只拒绝一次，9.5 秒内退出', async (t) => {
  const h = sandbox(t), p = policy(h);
  // 保持检查进程的输入管道打开且不写入，让它真正阻塞在同步系统调用里。
  const fixture = h.write('blocked-pipe.mjs', `import fs from 'node:fs';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
if (process.argv[2] === '--check') {
  fs.writeFileSync('waiting.txt', 'ready');
  fs.readSync(0, Buffer.alloc(1));
  process.exit(7);
}
const spawn = cp.spawn;
cp.spawn = (...args) => { const child = spawn(...args); child.stdin.end = () => {}; return child; };
syncBuiltinESMExports();`);
  const started = Date.now();
  const r = await h.start(GUARD, [], { timeout: 9500, input: JSON.stringify({ toolCall: { name: 'read_file', args: { Path: fixture } } }),
    env: { NODE_OPTIONS: `--import=${pathToFileURL(fixture).href}`, FOREMAN_AGY_GUARD: JSON.stringify(p) } }).done;
  const reason = 'foreman guard: the guard took too long to decide';
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 7900 && elapsed < 9500, String(elapsed));
  assert.equal(read(path.join(h.cwd, 'waiting.txt')), 'ready');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, JSON.stringify({ decision: 'deny', reason }) + '\n');
  assert.deepEqual(lines(path.join(h.cwd, 'agy-guard.jsonl')).map(({ tool, decision, reason }) => [tool, decision, reason]), [['read_file', 'deny', reason]]);
});

test('agy 输入是 null 时不启动检查进程，只拒绝一次并立即退出', async (t) => {
  const h = sandbox(t), p = policy(h);
  const started = Date.now();
  const r = await h.start(GUARD, [], { timeout: 9500, input: 'null', env: { FOREMAN_AGY_GUARD: JSON.stringify(p) } }).done;
  assert.ok(Date.now() - started < 5000, String(Date.now() - started));
  assert.equal(r.code, 0, r.stderr);
  const answers = r.stdout.trim().split('\n');
  assert.equal(answers.length, 1); assert.equal(JSON.parse(answers[0]).decision, 'deny');
  assert.deepEqual(lines(path.join(h.cwd, 'agy-guard.jsonl')).map((d) => d.decision), ['deny']);
});

test('agy 拒绝先回答再记录，记录写不进去时照样只拒绝一次；放行写不进记录时改为拒绝', (t) => {
  const h = sandbox(t), runDir = path.join(h.cwd, 'records');
  fs.mkdirSync(path.join(runDir, 'agy-guard.jsonl'), { recursive: true });
  const p = policy(h, { run_dir: runDir });
  assert.equal(guard(h, p, 'ask_question', {}).decision, 'deny');
  assert.deepEqual(guard(h, p), { decision: 'deny', reason: 'foreman guard: cannot record the guard decision' });
});

test('agy 检查子进程非零退出、输出非法 JSON 或未知决定时主进程拒绝', (t) => {
  const h = sandbox(t);
  const fixture = h.write('bad-check.mjs', `if (process.argv[2] === '--check') {
  console.log(process.env.CHECK_OUTPUT);
  process.exitCode = Number(process.env.CHECK_CODE);
  process.exit();
}`);
  h.env.NODE_OPTIONS = `--import=${pathToFileURL(fixture).href}`;
  for (const [text, code] of [['{"decision":"allow"}', 7], ['bad', 0], ['{"decision":"ask"}', 0]]) {
    h.env.CHECK_OUTPUT = text; h.env.CHECK_CODE = String(code);
    assert.equal(guard(h, policy(h)).decision, 'deny');
  }
});

test('agy status 按真实子进程的启动时间识别 PID 复用，查不到时保留活跃运行', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  const child = h.start(h.write('live-pid.mjs', "console.log('ready');setInterval(()=>{},1000)"), [], { timeout: 180000 });
  await poll(() => child.stdout.includes('ready'), '标记子进程启动');
  const started = moduleCall(h, 'util.mjs', `console.log(JSON.stringify(x.processStartedAt(${child.child.pid})));`);
  assert.ok(Number.isFinite(started));
  const file = path.join(stateDir(h), 'agy-markers/live.json'), capture = path.join(h.home, 'process-query.jsonl');
  const marker = { cwd: h.cwd, run_dir: h.cwd, pid: child.child.pid, started_at: started, expires_at: new Date(Date.now() + 180000).toISOString() };
  const fixture = h.write('process-query.mjs', `import fs from 'node:fs';import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';
const spawn=cp.spawnSync;cp.spawnSync=(file,args,opts)=>{const began=performance.now(),result=spawn(file,args,opts);
if(file==='ps'||file.endsWith('powershell.exe'))fs.appendFileSync(${JSON.stringify(capture)},JSON.stringify({ms:performance.now()-began,timeout:opts.timeout})+'\\n');return result};syncBuiltinESMExports();`);
  h.env.NODE_OPTIONS += ` --import=${pathToFileURL(fixture).href}`;
  write(file, marker);
  assert.equal(guard(h, policy(h), 'manage_task', {}).decision, 'allow');
  assert.equal(guard(h, undefined).decision, 'deny');
  assert.equal(lines(capture).length, 0);
  const old = new Date(Date.now() - 3600000); fs.utimesSync(file, old, old);
  assert.equal(output(await h.bridge(['agy-guard', 'status'])).active.length, 1);
  // 记录值不是数字、或查到的启动时间比记录值更早：拿不准是不是复用，仍算活跃。
  for (const startedAt of [String(started), started + 60000]) {
    write(file, { ...marker, started_at: startedAt });
    assert.equal(output(await h.bridge(['agy-guard', 'status'])).active.length, 1);
  }
  write(file, { ...marker, started_at: started - 60000 });
  assert.equal(output(await h.bridge(['agy-guard', 'status'])).active.length, 0);
  assert.ok(lines(capture).every((query) => query.timeout === 5000));
  t.diagnostic(`agy guard process-start query: ${lines(capture)[0].ms.toFixed(1)} ms`);
  for (const result of [{ error: { code: 'ETIMEDOUT' } }, { stdout: '' }]) {
    const unavailable = h.write('query-unavailable.mjs', `import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';const spawn=cp.spawnSync;
cp.spawnSync=(file,...args)=>file==='ps'||file.endsWith('powershell.exe')?${JSON.stringify(result)}:spawn(file,...args);syncBuiltinESMExports();`);
    h.env.NODE_OPTIONS = `--import=${pathToFileURL(unavailable).href}`;
    write(file, { ...marker, started_at: started - 60000 });
    assert.equal(output(await h.bridge(['agy-guard', 'status'])).active.length, 1); assert.equal(fs.existsSync(file), true);
  }
  child.stop(); await child.done;
});

test('agy status 忽略死 PID 和过期标记，EPERM 仍算活跃', async (t) => {
  const h = sandbox(t), markers = path.join(stateDir(h), 'agy-markers');
  const expiry = new Date(Date.now() + 60000).toISOString();
  write(path.join(markers, 'dead.json'), { cwd: h.cwd, pid: 2147483647, expires_at: expiry });
  write(path.join(markers, 'expired.json'), { cwd: h.cwd, pid: process.pid, expires_at: new Date(Date.now() - 1).toISOString() });
  const deniedPid = 2147483646, alive = path.join(markers, 'permission.json');
  const fixture = h.write('pid-fixture.mjs', `const original=process.kill;process.kill=(pid,...args)=>{if(pid===${deniedPid})throw Object.assign(new Error('denied'),{code:'EPERM'});return original(pid,...args);};`);
  h.env.NODE_OPTIONS = `--import=${pathToFileURL(fixture).href}`;
  write(alive, { cwd: h.cwd, run_dir: h.cwd, pid: deniedPid, expires_at: expiry });
  assert.deepEqual(output(await h.bridge(['agy-guard', 'status'])).active.map((m) => m.pid), [deniedPid]);
});

test('agy uninstall 未装时不新建配置，缺条目时原文和时间不变', async (t) => {
  const h = sandbox(t), dir = globalDir(h), file = path.join(dir, 'hooks.json');
  const absent = output(await h.bridge(['agy-guard', 'uninstall']));
  assert.equal(absent.installed, false); assert.equal(absent.message, M.agyNotInstalled); assert.equal(fs.existsSync(dir), false);
  write(file, '{ "other": { "Stop": [] } }\n');
  const before = read(file), mtime = fs.statSync(file).mtimeMs;
  write(path.join(dir, 'foreman-agy-guard.cmd'), 'orphan');
  const orphan = output(await h.bridge(['agy-guard', 'uninstall']));
  assert.equal(orphan.installed, false); assert.equal(read(file), before); assert.equal(fs.statSync(file).mtimeMs, mtime);
  assert.equal(fs.existsSync(path.join(dir, 'foreman-agy-guard.cmd')), false);
  assert.equal(MESSAGES.en.agyNotInstalled, "The foreman guard for agy isn't installed; nothing to remove.");
});

test('agy install、status、uninstall 使用专用目录，备份并只移除全局旧守卫', async (t) => {
  const h = sandbox(t), dir = guardDir(h), global = path.join(globalDir(h), 'hooks.json');
  const other = { Stop: [{ command: 'echo harmless' }] }, original = { other, 'foreman-guard': { enabled: false } };
  const files = ['foreman-agy-guard.cmd', 'foreman-agy-guard.mjs', 'foreman-agy-guard.sh'];
  write(global, original);
  for (const file of files) write(path.join(globalDir(h), file), 'old');
  const status = async () => output(await h.bridge(['agy-guard', 'status']));
  assert.equal((await status()).legacy, true);
  const installed = await install(h);
  assert.equal(installed.dir, guardWorkspace(h));
  assert.deepEqual(fs.readdirSync(installed.dir), ['.agents']);
  assert.deepEqual(fs.readdirSync(dir).sort(), [...files, 'hooks.json']);
  assert.deepEqual(JSON.parse(read(installed.backup)), original);
  assert.deepEqual(JSON.parse(read(global)), { other });
  for (const file of files) assert.equal(fs.existsSync(path.join(globalDir(h), file)), false);
  assert.equal(read(path.join(dir, 'foreman-agy-guard.mjs')), read(GUARD));
  assert.ok([...read(GUARD).matchAll(/from '([^']+)'/g)].every((m) => m[1].startsWith('node:')));
  const hooks = JSON.parse(read(path.join(dir, 'hooks.json')));
  assert.deepEqual(Object.keys(hooks), ['foreman-guard']);
  const group = hooks['foreman-guard'].PreToolUse[0];
  assert.equal(group.matcher, '*'); assert.equal(group.hooks[0].timeout, 10);
  assert.equal(group.hooks[0].command, process.platform === 'win32' ? '.\\foreman-agy-guard.cmd' : './foreman-agy-guard.sh');
  assert.ok(read(path.join(dir, 'foreman-agy-guard.cmd')).includes(process.execPath));
  assert.ok(read(path.join(dir, 'foreman-agy-guard.sh')).includes(process.execPath));
  assert.deepEqual(await status(), { installed: true, valid: true, disabled: false, legacy: false, dir: guardWorkspace(h), active: [] });
  write(global, original);
  write(path.join(dir, 'extra.txt'), 'extra');
  write(path.join(guardWorkspace(h), 'probe-leftover.txt'), 'leftover');
  const removed = output(await h.bridge(['agy-guard', 'uninstall']));
  assert.deepEqual(JSON.parse(read(removed.backup)), original);
  assert.deepEqual(JSON.parse(read(global)), { other });
  assert.equal(fs.existsSync(guardWorkspace(h)), false);
  assert.equal((await status()).installed, false);
  write(global, original);
  const races = await Promise.all([h.bridge(['agy-guard', 'install']), h.bridge(['agy-guard', 'install'])]);
  const backups = races.map((r) => output(r).backup).filter(Boolean);
  assert.equal(backups.length, 1); assert.deepEqual(JSON.parse(read(backups[0])), original);
  assert.deepEqual(JSON.parse(read(global)), { other });
  write(global, '{broken');
  failed(await h.bridge(['agy-guard', 'install']), M.agyInvalidHooks(global, '').split('：')[0]);
  assert.equal(read(global), '{broken');
});

test('agy 派出前仅凭旧条目自动迁移，已有专用目录时只清理全局，忽略停用的其他钩子', async (t) => {
  const h = sandbox(t); configure(h);
  const missing = output(await run(h), 1);
  assert.ok(missing.errors.some((e) => e.includes('agy-guard install')));
  assert.equal(fs.existsSync(guardWorkspace(h)), false);
  const dir = globalDir(h), file = path.join(dir, 'hooks.json'), other = { enabled: false, Stop: [] };
  for (const enabled of [false, true]) {
    const legacy = { other, 'foreman-guard': { enabled } };
    write(file, legacy);
    const result = output(await run(h));
    const backup = fs.readdirSync(dir).map((name) => path.join(dir, name)).find((f) => f.endsWith('.bak') && read(f) === JSON.stringify(legacy, null, 2));
    assert.ok(backup); assert.ok(result.notes.includes(M.agyGuardMigrated(backup)));
    assert.deepEqual(JSON.parse(read(file)), { other });
    assert.equal(read(path.join(guardDir(h), 'foreman-agy-guard.mjs')), read(GUARD));
  }
  write(file, { other, active: { Stop: [] } });
  assert.ok(output(await run(h), 1).errors.includes(M.agyOtherHooks('active')));
});

test('agy 迁移前重读全局文件并原样备份，迁移后拒绝刚加入的启用钩子', (t) => {
  const h = sandbox(t), file = write(path.join(globalDir(h), 'hooks.json'), { 'foreman-guard': {} });
  const changed = '{ "foreman-guard": {}, "newHook": { "Stop": [] } }\n';
  const result = moduleCall(h, 'adapters/agy-setup.mjs', `import fs from 'node:fs';
const read = fs.readFileSync, target = ${JSON.stringify(file)};
let first = true;
fs.readFileSync = (file, ...args) => {
  const data = read(file, ...args);
  if (first && file === target) { first = false; fs.writeFileSync(file, ${JSON.stringify(changed)}); }
  return data;
};
try { await x.preflightAgy(x.policyFor({ cwd: process.cwd(), runDir: process.cwd() }), Date.now() + 10000); console.log('{}'); }
catch (e) { console.log(JSON.stringify({ error: e.message })); }`);
  assert.equal(result.error, M.agyOtherHooks('newHook'));
  assert.deepEqual(JSON.parse(read(file)), { newHook: { Stop: [] } });
  const backup = fs.readdirSync(globalDir(h)).find((name) => name.endsWith('.bak'));
  assert.equal(read(path.join(globalDir(h), backup)), changed);
});

test('agy 全局 hooks.json 不是合法 UTF-8 时拒绝迁移，原文件一个字节都不改', (t) => {
  const h = sandbox(t), file = path.join(globalDir(h), 'hooks.json');
  const raw = Buffer.concat([Buffer.from('{ "foreman-guard": {}, "note": { "text": "'), Buffer.from([0xd6, 0xd0]), Buffer.from('" } }\n')]);
  fs.mkdirSync(globalDir(h), { recursive: true }); fs.writeFileSync(file, raw);
  const result = moduleCall(h, 'adapters/agy-setup.mjs', `try { await x.manageGuard('install'); console.log('{}'); }
catch (e) { console.log(JSON.stringify({ error: e.message })); }`);
  assert.ok(result.error?.includes(file), result.error);
  assert.ok(fs.readFileSync(file).equals(raw));
  assert.equal(fs.readdirSync(globalDir(h)).some((name) => name.endsWith('.bak')), false);
});

test('agy 启动器不依赖 PATH，守卫回答后退出码被改成 7 也只输出一行，缺依赖或崩溃时拒绝', async (t) => {
  const h = sandbox(t); await install(h);
  const dir = guardDir(h), script = path.join(dir, 'foreman-agy-guard.mjs');
  const invoke = (env) => spawnSync(process.platform === 'win32' ? h.env.COMSPEC : '/bin/sh', process.platform === 'win32'
    ? ['/d', '/s', '/c', '.\\foreman-agy-guard.cmd'] : ['./foreman-agy-guard.sh'], { cwd: dir, env: { ...h.env, PATH: '', NoDefaultCurrentDirectoryInExePath: '1', ...env }, input: '{}', encoding: 'utf8', windowsHide: true });
  assert.match(JSON.parse(invoke({}).stdout).reason, /this agy session was not started by foreman/);
  const fixture = h.write('late-exit.mjs', "process.on('exit', () => { process.exitCode = 7; });");
  const late = invoke({ NODE_OPTIONS: `--import=${pathToFileURL(fixture).href}` });
  assert.equal(late.status, 0);
  assert.equal(late.stdout.trim().split(/\r?\n/).length, 1);
  assert.match(JSON.parse(late.stdout).reason, /this agy session was not started by foreman/);
  const failed = { decision: 'deny', reason: 'foreman guard: the guard script failed or node is missing' };
  write(script, 'process.exit(7)');
  const crash = invoke({ FOREMAN_AGY_GUARD: '{}' });
  assert.equal(crash.status, 0); assert.deepEqual(JSON.parse(crash.stdout), failed);
  fs.rmSync(script);
  for (const env of [{}, { FOREMAN_AGY_GUARD: '{}' }]) {
    const missing = invoke(env);
    assert.equal(missing.status, 0); assert.deepEqual(JSON.parse(missing.stdout), failed);
  }
});

test('agy 自检静态扫描四种目录、祖先、add-dir、插件和大小写，拒绝前不启动 agy', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  h.initGit(); fs.mkdirSync(path.join(h.cwd, 'nested'));
  const cases = [['.agents/hooks.json', {}], ['.AGENT/MCP_CONFIG.JSON', {}], ['_agents/plugins.json', {}], ['_AGENT/plugins/p/manifest', 'plugin']];
  for (const [file, value] of cases) {
    h.write(file, value);
    const r = output(await run(h), 1); assert.equal(r.status, 'failed'); assert.ok(r.errors.some((e) => e.includes(file.includes('/plugins/') ? 'plugins' : path.basename(file))), JSON.stringify(r.errors));
    fs.rmSync(path.join(h.cwd, file.split('/')[0]), { recursive: true, force: true });
  }
  const extra = path.join(h.home, 'extra'); write(path.join(extra, '.agents/hooks.json'), {});
  assert.equal(output(await run(h, ['--add-dir', extra]), 1).status, 'failed');
  h.write('.agents/hooks.json', {});
  assert.equal(output(await run(h, ['--cwd', path.join(h.cwd, 'nested')]), 1).status, 'failed');
  assert.equal(h.calls().filter((c) => c.tool === 'agy').length, 0);
});

test('agy 自检严格校验全局和专用 JSON、事件、matcher、timeout、命令、enabled 和其他钩子', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  const file = path.join(guardDir(h), 'hooks.json'), original = JSON.parse(read(file));
  const global = write(path.join(globalDir(h), 'hooks.json'), '{"foreman-guard":{},"foreman-guard":{}}');
  assert.ok(output(await run(h), 1).errors.some((e) => e.includes(global)));
  fs.rmSync(global);
  write(file, { 'foreman-guard': { ...original['foreman-guard'], enabled: false } });
  assert.equal(output(await h.bridge(['agy-guard', 'status'])).disabled, true);
  assert.ok(output(await run(h), 1).errors.includes(M.agyGuardDisabled(file)));
  const variants = [null, '{bad', '{"foreman-guard":{},"foreman-guard":{}}', {}, { ...original, other: { Stop: [{ command: 'echo' }] } },
    ...[(x) => { x.PreToolUse[0].matcher = 'read_file'; }, (x) => { x.PreToolUse[0].hooks[0].timeout = 11; },
      (x) => { x.PreToolUse[0].hooks[0].command = 'node alternative'; }, (x) => { x.Stop = [{ command: 'echo' }]; }].map((change) => { const x = structuredClone(original); change(x['foreman-guard']); return x; })];
  for (const value of variants) {
    if (value === null) fs.rmSync(file); else write(file, value);
    assert.equal(output(await run(h), 1).status, 'failed');
  }
  assert.equal(h.calls().filter((c) => c.tool === 'agy').length, 0);
});

test('agy 自检在锁中刷新哈希、空目录核对插件钩子，并提示全局 MCP 和 skills', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  write(path.join(guardDir(h), 'foreman-agy-guard.cmd'), 'tampered'); h.write('.agents/skills.json', {});
  write(path.join(globalDir(h), 'mcp_config.json'), '\uFEFF' + JSON.stringify({ McpServers: { global: { command: 'fake' }, disabled: { disabled: true } } }));
  write(path.join(globalDir(h), 'plugins/synthetic-plugin/mcp_config.json'), { MCPServers: { srv: {}, off: { disabled: true }, hidden: { enabled: false } } });
  write(path.join(globalDir(h), 'plugins.json'), { Inherits: [{ Path: '~/inherited.json' }] });
  const inherited = write(path.join(h.home, 'inherited.json'), { entries: [{ path: '~/extra' }, { path: 'relative' }] });
  const broken = write(path.join(h.home, 'extra/broken/mcp_config.json'), '{');
  const duplicate = write(path.join(h.home, 'extra/duplicate/mcp_config.json'), '{"mcpServers":{"srv":{}},"mcpServers":{}}');
  const r = output(await run(h)); assert.equal(r.status, 'done');
  assert.ok(r.notes.includes(M.agyGuardRewritten)); assert.ok(r.notes.includes(M.agyGlobalMcp('global, disabled'))); assert.ok(r.notes.some((n) => n.includes('skills.json')));
  // 停用的条目也列：agy 照样启动它们，守卫也把它们算进撞名检查。
  assert.ok(r.notes.includes(M.agyPluginMcp('synthetic-plugin_srv, synthetic-plugin_off, synthetic-plugin_hidden')));
  for (const file of [broken, inherited, duplicate]) assert.ok(r.notes.includes(M.agyMcpUnreadable(file)), file);
  const globalMcp = write(path.join(globalDir(h), 'mcp_config.json'), '{"mcpServers":{},"mcpServers":{}}');
  assert.ok(output(await run(h)).notes.includes(M.agyMcpUnreadable(globalMcp)));
  fs.rmSync(globalMcp); fs.symlinkSync(path.join(h.home, 'missing-target'), globalMcp, 'junction');
  assert.ok(output(await run(h)).notes.includes(M.agyMcpUnreadable(globalMcp)));
  fs.rmSync(globalMcp);
  assert.equal(output(await h.bridge(['agy-guard', 'status'])).valid, true);
  assert.ok(h.calls().filter((c) => c.operation === 'hooks').every((c) => c.cwd !== h.cwd && fs.existsSync(c.cwd) === false));
  h.scenario({ plugin_hooks: { plugin: { Stop: [{ command: 'echo' }] } } });
  const plugin = output(await run(h), 1); assert.ok(plugin.errors.includes(M.agyOtherHooks('plugin')));
  h.scenario({ hooks_output: 'unrecognized listing' });
  assert.equal(output(await run(h), 1).status, 'failed');
});

test('agy /hooks 只核对 command.data 的来源和唯一动作，response 不参与判断', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  const source = path.join(guardDir(h), 'hooks.json');
  const command = JSON.parse(read(source))['foreman-guard'].PreToolUse[0].hooks[0].command;
  const expected = { name: 'foreman-guard', enabled: true, source, actions: [
    { event: 'PreToolUse', matcher: '*', type: 'command', command, timeout_seconds: 10 } ] };
  const body = (hooks) => ({ conversation_id: '', status: 'SUCCESS', response: 'foreman-guard\tenabled\tPreToolUse\t*\tcommand\tfake\n',
    command: { name: 'hooks', data: { hooks } } });
  const inspect = (value) => {
    h.scenario({ hooks_output: JSON.stringify(value) });
    return moduleCall(h, 'adapters/agy-setup.mjs', `try { const p=x.policyFor({cwd:${JSON.stringify(h.cwd)},runDir:${JSON.stringify(h.cwd)}}); const r=await x.prepareAgyRun(${JSON.stringify(agent())},p,Date.now()+60000); r.cleanup(); console.log(JSON.stringify({ok:true})); } catch(e) { console.log(JSON.stringify({error:e.message})); }`);
  };
  const good = structuredClone(expected); good.source = good.source.replaceAll('\\', '/');
  if (process.platform === 'win32') good.source = good.source.toUpperCase();
  good.extra_metadata = true; good.actions[0].extra_metadata = true;
  delete good.enabled;
  assert.equal(inspect({ ...body([good, { name: 'plugin', enabled: false }]), response: 'misleading text: unknown hook exists' }).ok, true);
  const changed = (fn) => { const hook = structuredClone(expected); fn(hook); return [hook]; };
  const invalid = [[], [expected, expected], [null], changed((h) => { delete h.name; }), changed((h) => { h.enabled = false; }),
    changed((h) => { h.source = 'relative/hooks.json'; }), changed((hook) => { hook.source = path.join(h.home, 'missing/hooks.json'); }),
    changed((hook) => { hook.source = write(path.join(globalDir(h), 'hooks.json'), {}); }),
    changed((h) => { h.actions = []; }), changed((h) => { h.actions.push({ ...h.actions[0] }); }),
    ...Object.entries({ event: 'PostToolUse', matcher: 'read_file', type: 'other', command: 'node wrong.mjs', timeout_seconds: 11 })
      .map(([key, value]) => changed((h) => { h.actions[0][key] = value; }))];
  for (const hooks of invalid) assert.equal(inspect(body(hooks)).error, M.agyGuardInvalid, JSON.stringify(hooks));
  assert.equal(inspect(body([expected, { ...expected, name: 'plugin' }])).error, M.agyOtherHooks('plugin'));
  for (const value of [{ response: JSON.stringify({ hooks: { 'foreman-guard': {} } }) },
    { ...body([expected]), command: { name: 'other', data: { hooks: [expected] } } },
    { ...body([expected]), command: { name: 'hooks', data: { hooks: {} } } }]) assert.equal(inspect(value).error, M.agyHooksListing);
});

test('agy 原文形状的嵌套事件归一后保留时间线、步骤用量和最终回复', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h); h.write('r.txt', 'hello\n');
  const sid = 'synthetic-real-shape', file = path.join(h.cwd, 'r.txt').replaceAll('\\', '/'), text = JSON.stringify(discussion);
  const events = [
    { event: 'init', conversation_id: sid, init: { model: agent().model, cwd: h.cwd, tools: ['read_file', 'run_command'], permission_mode: 'always-proceed' } },
    { event: 'step_update', step_update: { conversation_id: sid, step_index: 1, state: 'DONE', step_type: 'agent_response', duration_seconds: 4.94,
      usage: { input_tokens: 6844, output_tokens: 32, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 6876 } } },
    { event: 'step_update', step_update: { conversation_id: sid, step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: file } } } },
    { event: 'step_update', step_update: { conversation_id: sid, step_index: 2, state: 'DONE', step_type: 'tool', tool_name: 'read_file', duration_seconds: 0.35,
      tool_info: { name: 'read_file', parameters: { Path: file }, output: '1 lines, 6 bytes' } } },
    { event: 'step_update', step_update: { conversation_id: sid, step_index: 4, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command',
      parameters: { CommandLine: 'echo hi', WaitMsBeforeAsync: 5000, toolSummary: 'Run echo command' } } } },
    { event: 'step_update', step_update: { conversation_id: sid, step_index: 4, state: 'DONE', step_type: 'tool', tool_name: 'run_command', duration_seconds: 3.17,
      tool_info: { name: 'run_command', parameters: { CommandLine: 'echo hi' }, output: 'Command exited with code 0.\n\nCommand output:\nhi\r\n' } } },
    { event: 'step_update', step_update: { conversation_id: sid, step_index: 5, state: 'ACTIVE', step_type: 'agent_response', text_delta: text } },
    { event: 'step_update', step_update: { conversation_id: sid, step_index: 5, state: 'DONE', step_type: 'agent_response', text_delta: '\n', duration_seconds: 3.07,
      usage: { input_tokens: 7047, output_tokens: 38, thinking_tokens: 3, cache_read_tokens: 13, total_tokens: 7085 } } },
    { event: 'result', result: { conversation_id: sid, status: 'SUCCESS', response: text + '\n', duration_seconds: 14.2, num_turns: 1,
      usage: { input_tokens: 20891, output_tokens: 70, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 20961 } } },
  ];
  h.scenario({ no_init: true, no_reply: true, steps: [
    { event: { event: 'step_update', step_index: 99, state: 'DONE', step_type: 'agent_response', usage: { input_tokens: 999999 } } },
    ...events.map((event) => ({ event })),
    { event: { event: 'result', status: 'ERROR', response: 'this flat row must be ignored' } },
  ] });
  const result = output(await run(h)); assert.deepEqual(result.report, discussion); assert.equal(result.session_id, sid);
  assert.equal(read(path.join(result.run_dir, 'last-message.txt')), text + '\n');
  assert.deepEqual(result.usage, { input_tokens: 13904, cached_input_tokens: 13, output_tokens: 70, reasoning_output_tokens: 3 });
  const timeline = h.events(result.run_id), shell = timeline.filter((e) => e.item?.tool === 'run_command');
  assert.deepEqual(shell.map((e) => e.type), ['item.started', 'item.completed']); assert.equal(shell[0].item.id, shell[1].item.id);
  assert.equal(shell[1].item.command, 'echo hi'); assert.equal(shell[1].item.exit_code, 0); assert.match(shell[1].item.aggregated_output, /hi\r\n$/);
  const reader = timeline.find((e) => e.item?.tool === 'read_file'); assert.equal(reader.item.command, 'read_file r.txt');
  assert.equal(timeline.find((e) => e.item?.type === 'agent_message').item.text, text + '\n');
  const usage = timeline.filter((e) => e.type === 'step.usage'); assert.equal(usage.length, 2); assert.equal(usage[0].final, undefined); assert.equal(usage[1].final, true);
  const raw = lines(path.join(result.run_dir, 'agy.jsonl'));
  assert.deepEqual(raw.find((e) => e.event === 'result'), events.at(-1));
  assert.deepEqual(raw.find((e) => e.step_update?.step_index === 4 && e.step_update?.state === 'DONE'), events[5]);
  assert.equal(raw.some((e) => e.step_index === 99), false);
});

test('agy 工具错误对象和字符串识别守卫拒绝，命令输出解析退出码', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const error = 'tool call denied by pre-tool hook: foreman guard: read_file is not allowed in this run';
  h.scenario({ steps: [
    { tool: { name: 'run_command', args: { CommandLine: 'synthetic failure' } }, output: 'failed', exit_code: 7 },
    { tool: { name: 'read_file', args: { Path: path.join(h.home, 'outside.txt') } } },
    { event: { event: 'step_update', step_update: { step_index: 50, state: 'ERROR', step_type: 'tool', tool_name: 'read_file', tool_info: {
      name: 'read_file', parameters: { Path: path.join(h.cwd, 'x') }, error } } } },
    { event: { event: 'step_update', step_update: { step_index: 51, state: 'DONE', step_type: 'tool', tool_name: 'run_command', tool_info: {
      name: 'run_command', parameters: { CommandLine: 'plain output' }, output: 'no exit prefix' } } } },
    // 真实格式：守卫改写参数的提示在前，命令自己打印的行即使像"没能启动"也不算。
    { event: { event: 'step_update', step_update: { step_index: 52, state: 'DONE', step_type: 'tool', tool_name: 'run_command', tool_info: {
      name: 'run_command', parameters: { CommandLine: 'real format' }, output: 'A pre-tool hook changed the arguments of this tool call before it ran. Changed: CommandLine.\n\n'
        + 'Command exited with code 3.\n\nCommand output:\nCommand failed to run: copied from a log\r\n' } } } },
    ...[
      ['hook blocked', 'tool call denied by pre-tool hook: synthetic rejection'],
      ['launch failed', 'A pre-tool hook changed the arguments of this tool call before it ran. Changed: CommandLine.\n\n'
        + 'Command failed to run: synthetic unavailable\n\nNo output from the command.'],
    ].map(([CommandLine, output], i) => ({ event: { event: 'step_update', step_update: {
      step_index: 53 + i, state: 'ERROR', step_type: 'tool', tool_name: 'run_command',
      tool_info: { name: 'run_command', parameters: { CommandLine }, error: { type: 'TOOL_ERROR' }, output },
    } } })),
  ] });
  const result = output(await run(h)), timeline = h.events(result.run_id);
  assert.equal(timeline.find((e) => e.type === 'item.completed' && e.item?.command === 'synthetic failure').item.exit_code, 7);
  assert.equal(timeline.find((e) => e.item?.command === 'plain output').item.exit_code, 0);
  const real = timeline.find((e) => e.type === 'item.completed' && e.item?.command === 'real format').item;
  assert.equal(real.exit_code, 3); assert.match(real.aggregated_output, /Command output:\nCommand failed to run: copied from a log/);
  assert.equal(result.commands_executed, 3);
  assert.equal(result.questions.filter((q) => q.source === 'permission_denied').length, 2);
  const errors = timeline.filter((e) => e.type === 'item.completed' && e.item?.tool === 'read_file' && e.item.exit_code === 1);
  assert.equal(errors.length, 2); assert.ok(errors.every((e) => e.item.aggregated_output.startsWith('tool call denied by pre-tool hook: foreman guard:')));
  assert.ok(lines(path.join(result.run_dir, 'agy.jsonl')).some((e) => e.step_update?.tool_info?.error?.type === 'TOOL_ERROR'));
});

test('agy 守卫放行 ByteOffset，网页工具写入搜索事件，未知参数记成说明', async (t) => {
  const h = sandbox(t); configure(h); await install(h); h.write('source.txt', 'safe');
  const file = path.join(h.cwd, 'source.txt');
  const query = 'synthetic query', Url = 'https://example.invalid/direct', url = 'https://example.invalid/mcp';
  h.scenario({ steps: [
    { tool: { name: 'read_file', args: { Path: file, StartLine: 1, EndLine: 5, ByteOffset: 0 } } },
    { tool: { name: 'read_file', args: { Path: file, FuturePath: 1 } } },
    { tool: { name: 'search_web', args: { query } } },
    { tool: { name: 'read_url_content', args: { Url } } },
    { tool: { name: 'call_mcp_tool', args: { ServerName: 'web', ToolName: 'read_url_content', Arguments: { url } } } },
    { tool: { name: 'search_web', args: { query, FuturePath: 1 } } },
    { tool: { name: 'read_url_content', args: { Url, FuturePath: 1 } } },
  ] });
  const r = output(await run(h)), decisions = lines(path.join(r.run_dir, 'agy-guard.jsonl'));
  assert.equal(r.status, 'done');
  assert.deepEqual(decisions.map((d) => d.decision), ['allow', 'deny', 'allow', 'allow', 'allow', 'deny', 'deny']);
  assert.equal(r.questions.filter((q) => q.source === 'permission_denied').length, 0);
  for (const tool of ['read_file', 'search_web', 'read_url_content']) assert.ok(r.notes.includes(M.agyGuardUnknownArg(tool, 'FuturePath')));
  const tools = h.events(r.run_id).filter((e) => e.type === 'item.completed' && e.item.id).map((e) => e.item);
  assert.deepEqual(tools.map(({ type, query }) => [type, query]), [
    ['command_execution', undefined], ['command_execution', undefined], ...[query, Url, url].map((target) => ['web_search', target]),
    ['command_execution', undefined], ['command_execution', undefined],
  ]);
  assert.deepEqual(tools.slice(-2).map(({ tool, exit_code, aggregated_output }) => [tool, exit_code, aggregated_output]),
    ['search_web', 'read_url_content'].map((tool) => [tool, 1, `tool call denied by pre-tool hook: foreman guard: unexpected argument FuturePath for ${tool}`]));
});

test('agy 真启动器拒绝写工具，工具事件、权限问题、进度、用量与价格进入公共结果', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h); h.write('source.txt', 'original');
  h.scenario({ steps: [
    { event: { event: 'step_update', step_update: { step_index: 100, step_type: 'agent_response', state: 'ACTIVE', text_delta: 'working' } } },
    { tool: { name: 'read_file', args: { Path: path.join(h.cwd, 'source.txt') } } },
    { tool: { name: 'write_file', args: { Path: path.join(h.cwd, 'source.txt'), Content: 'bad' } } },
    { tool: { name: 'run_command', args: { CommandLine: 'git --version' } }, output: 'synthetic git' },
  ] });
  const r = output(await run(h));
  assert.equal(r.agent_type, 'agy cli'); assert.equal(r.status, 'done'); assert.equal(read(path.join(h.cwd, 'source.txt')), 'original');
  assert.deepEqual(r.usage, { input_tokens: 13, cached_input_tokens: 3, output_tokens: 5, reasoning_output_tokens: 2 });
  assert.equal(r.usage_scope, 'this_run'); assert.equal(r.cost_source, 'api_price');
  assert.ok(r.questions.some((q) => q.source === 'permission_denied'));
  const ev = h.events(r.run_id), commands = ev.filter((e) => e.item?.tool === 'run_command');
  assert.equal(commands[0].item.id, commands[1].item.id); assert.ok(commands.every((e) => !e.aid));
  assert.equal(new Set(ev.filter((e) => e.type === 'item.completed' && e.item.id).map((e) => e.item.id)).size, 3);
  assert.ok(ev.some((e) => e.type === 'agy.progress')); assert.equal(ev.filter((e) => e.type === 'step.usage' && e.final).length, 1);
  assert.ok(lines(path.join(r.run_dir, 'agy-guard.jsonl')).some((d) => d.decision === 'deny'));
  h.initGit(); h.write('source.txt', 'after'); h.scenario({ steps: [{ tool: { name: 'read_file', args: { Path: path.join(h.cwd, 'source.txt') } } }] });
  const reviewed = output(await h.bridge(taskArgs(h, 'review', ['--agent', 'agy'])));
  assert.equal(reviewed.status, 'done'); assert.ok(reviewed.report.verdict); assert.match(read(path.join(reviewed.run_dir, 'review.patch')), /source.txt/);
  assert.equal(read(path.join(h.cwd, 'source.txt')), 'after');
});

test('agy 下一轮、回答和报告修复续接同一会话，修复用 none，用量只算本轮各步', async (t) => {
  const h = sandboxWithProbe(t); configure(h, (c) => { c.dispatch.discuss_max_rounds = 3; }); await install(h);
  const extra = path.join(h.home, 'extra'); fs.mkdirSync(extra);
  const captured = path.join(h.home, 'policies.jsonl');
  const tool = 'search_web', input = { query: 'synthetic repair' };
  h.scenario({ guard_file: captured, calls: [{ last_message: 'invalid JSON' }, { last_message: discussion, steps: [{ tool: { name: tool, args: input } }] }] });
  const first = output(await run(h, ['--add-dir', extra])), requests = h.calls().filter((c) => c.operation === 'run');
  assert.equal(first.sandbox, 'agy-sandbox'); assert.equal(JSON.parse(read(path.join(first.run_dir, 'meta.json'))).sandbox, first.sandbox);
  assert.equal(requests.length, 2); assert.ok(requests[1].args.includes('--conversation')); assert.equal(requests[1].args.includes('--sandbox'), false);
  const events = h.events(first.run_id).filter((e) => e.type === 'step.usage'); assert.equal(events.length, 2); assert.equal(events[0].final, undefined); assert.equal(events[1].final, true);
  assert.equal(first.usage.input_tokens, 26); assert.equal(first.usage.output_tokens, 10);
  assert.deepEqual(first.questions.filter((q) => q.source === 'permission_denied').map((q) => JSON.parse(q.detail)), [{ tool, input }]);
  h.scenario({ guard_file: captured });
  const second = output(await h.bridge(['resume', '--run', first.run_id, '--level', 'complex', '--brief', '-']));
  assert.equal(second.session_id, first.session_id); assert.equal(second.usage.input_tokens, 13);
  const third = output(await h.bridge(['resume', '--run', second.run_id, '--level', 'complex', '--brief', '-'], { input: '回答上一轮的问题' }));
  assert.equal(third.session_id, first.session_id);
  const policies = lines(captured); assert.ok(policies.every((c) => c.policy?.nonce));
  for (const call of modelCalls(h)) assert.deepEqual(addedDirs(call), [extra, guardWorkspace(h)]);
  for (const { operation, policy } of policies) assert.deepEqual(policy.add_dirs, ['run', 'probe'].includes(operation) ? [extra] : []);
  for (const r of [first, second, third]) assert.deepEqual(JSON.parse(read(path.join(r.run_dir, 'meta.json'))).add_dir, [extra]);
  assert.ok(policies.some((c) => c.operation === 'probe' && c.policy.access === 'probe' && c.policy.web === false));
  assert.deepEqual(policies.filter((c) => c.operation === 'run').map(({ policy: p }) => [p.access, p.web]),
    [['read', true], ['none', false], ['read', true], ['read', true]]);
});

for (const access of ['edit', 'shell']) test(`agy 执行 ${access} 使用执行报告和快照，只有成功的文件工具计为 agent`, async (t) => {
  const h = sandboxWithProbe(t);
  configure(h, (c) => { c.agents.agy.run_access = access; c.modules.default.run.complex = [{ agent: 'agy', effort: 'high' }]; });
  await install(h); h.initGit();
  const addDir = path.join(h.home, 'extra'); fs.mkdirSync(addDir);
  const capture = path.join(h.home, 'policies.jsonl'), networkCapture = path.join(h.home, 'network.jsonl');
  const brief = '合成执行任务', tracked = h.git(['ls-files']), created = path.join(h.cwd, 'new file.txt');
  const s = h.scenario({ guard_file: capture, network_capture: networkCapture, steps: [
    { tool: { name: 'write_file', args: { Path: pathToFileURL(created).href, Content: 'created\n' } } },
    { tool: { name: 'edit_file', args: { Path: path.join(h.cwd, 'source.txt'), Target: 'before', Replacement: 'after' } } },
    { tool: { name: 'edit_file', args: { Path: path.join(h.cwd, 'command.txt'), Target: 'missing', Replacement: 'failed' } } },
    { tool: { name: 'run_command', args: { CommandLine: 'synthetic file creation' } }, files: { 'command.txt': 'shell\n' } },
  ] });
  const r = output(await h.bridge(taskArgs(h, 'run', ['--add-dir', addDir]), { input: brief, env: s.env }));
  const shell = access === 'shell', calls = s.calls();
  assert.equal(r.status, 'done'); assert.deepEqual(r.report, report);
  assert.equal(r.run_access, access); assert.equal(r.isolation, 'tools'); assert.equal(r.sandbox, null);
  // edit 档的命令被守卫拦下，没有运行，不计数。
  assert.equal(r.commands_executed, access === 'shell' ? 1 : 0);
  assert.equal(read(created), 'created\n'); assert.equal(read(path.join(h.cwd, 'source.txt')), 'after\n');
  const expectedChanges = [['new file.txt', 'agent'], ['source.txt', 'agent']];
  if (shell) {
    expectedChanges.unshift(['command.txt', 'unknown']);
    assert.equal(read(path.join(h.cwd, 'command.txt')), 'shell\n');
  } else assert.equal(fs.existsSync(path.join(h.cwd, 'command.txt')), false);
  assert.equal(r.changes.available, true);
  assert.deepEqual(r.changes.files.map(({ path: file, by }) => [file, by]).sort(), expectedChanges);
  const changes = h.events(r.run_id).filter((e) => e.item?.type === 'file_change').map((e) => e.item.changes);
  assert.deepEqual(changes, [[{ path: fs.realpathSync.native(created), kind: 'add' }], [{ path: fs.realpathSync.native(path.join(h.cwd, 'source.txt')), kind: 'update' }], []]);
  assert.deepEqual(lines(path.join(r.run_dir, 'agy-guard.jsonl')).map(({ tool, decision }) => [tool, decision]), [
    ['write_file', 'allow'], ['edit_file', 'allow'], ['edit_file', 'allow'], ['run_command', shell ? 'allow' : 'deny'],
  ]);
  assert.deepEqual(calls.map((c) => c.operation), ['version', 'catalog', 'hooks', 'run']);
  const request = calls.at(-1);
  assert.ok(request.args.includes('--dangerously-skip-permissions'));
  assert.equal(request.args.includes('--sandbox') || request.args.includes('--settings'), false);
  assert.equal(fs.existsSync(networkCapture), false);
  assert.deepEqual(lines(capture).filter((c) => c.operation === 'run').map(({ policy: p, sandbox }) => [p.access, p.sandbox, sandbox, p.web]), [[access, false, false, true]]);
  const schema = read(path.join(SCRIPTS, '../schemas/report.schema.json'));
  // 附加目录对 agy 的执行只能读，提示里不能写成“另可改动”。
  const prompt = `${brief}\n\n${M.footer(h.cwd, [], true)}\n${M.agyReadOnlyDirs(M.list([addDir]))}\n\n${M.opencodeRunFooter(schema, access, true)}\n`
    + (shell ? '' : `\n\n${M.agyFileList(tracked)}`);
  assert.equal(JSON.parse(request.stdin).message.content, prompt);
  assert.equal(read(path.join(r.run_dir, 'brief.md')), prompt);
});

test('agy 可以派出带 agent skills scope 的任务并编辑 skill', async (t) => {
  const h = sandbox(t), scope = '.agents/skills/x', file = `${scope}/references/y.md`;
  configure(h, (c) => { c.agents.agy.run_access = 'edit'; c.modules.default.run.complex = [{ agent: 'agy', effort: 'high' }]; });
  await install(h);
  const Path = h.write(file, 'before');
  h.initGit();
  const s = h.scenario({ steps: [{ tool: { name: 'edit_file', args: { Path, Target: 'before', Replacement: 'after' } } }] });
  const r = output(await h.bridge(taskArgs(h, 'run', ['--scope', scope]), { env: s.env }));
  assert.equal(r.status, 'done');
  assert.equal(read(Path), 'after');
});

test('agy 执行经项目外的链接写进项目时，改动按真实路径归属 agent', async (t) => {
  const h = sandbox(t);
  configure(h, (c) => { c.agents.agy.run_access = 'edit'; c.modules.default.run.complex = [{ agent: 'agy', effort: 'high' }]; });
  await install(h); h.initGit();
  const alias = path.join(h.home, 'project-alias');
  fs.symlinkSync(h.cwd, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const s = h.scenario({ steps: [{ tool: { name: 'write_file', args: { Path: path.join(alias, 'linked.txt'), Content: 'linked\n' } } }] });
  const r = output(await h.bridge(taskArgs(h, 'run'), { input: '合成执行任务', env: s.env }));
  assert.equal(r.status, 'done'); assert.equal(read(path.join(h.cwd, 'linked.txt')), 'linked\n');
  assert.deepEqual(r.changes.files.map(({ path: file, by }) => [file, by]), [['linked.txt', 'agent']]);
  // 用别名作项目根派出、按真实路径写：归属换回项目根原来的写法，仍是项目里的同一个文件。
  const rootAlias = path.join(h.home, 'root-alias');
  fs.symlinkSync(h.cwd, rootAlias, process.platform === 'win32' ? 'junction' : 'dir');
  const again = h.scenario({ steps: [{ tool: { name: 'write_file', args: { Path: path.join(fs.realpathSync.native(h.cwd), 'via-real.txt'), Content: 'real\n' } } }] });
  const second = output(await h.bridge(taskArgs(h, 'run', ['--cwd', rootAlias]), { input: '合成执行任务', env: again.env }));
  assert.equal(second.status, 'done');
  assert.deepEqual(second.changes.files.map(({ path: file, by }) => [file, by]), [['via-real.txt', 'agent']]);
});

test('agy 执行两档在项目根等于或包含用户设置目录时拒绝派出', async (t) => {
  const h = sandbox(t);
  const c = configure(h, (config) => { config.agents.agy.run_access = 'edit'; config.modules.default.run.complex = [{ agent: 'agy', effort: 'high' }]; });
  await install(h);
  const claudeDir = path.join(h.home, '.claude'), geminiDir = path.join(h.home, '.gemini'), alias = path.join(h.cwd, 'settings-alias');
  fs.symlinkSync(geminiDir, alias, process.platform === 'win32' ? 'junction' : 'dir');
  // 项目根在 agy 的设置或 foreman 的状态目录里面时也拒绝：守卫和配置就在写入范围里。
  const insideGemini = path.join(geminiDir, 'config'), insideState = path.join(claudeDir, 'foreman', 'project');
  for (const dir of [insideGemini, insideState]) fs.mkdirSync(dir, { recursive: true });
  for (const access of ['edit', 'shell']) {
    c.agents.agy.run_access = access; h.config(c);
    for (const root of [h.home, claudeDir, geminiDir, alias, insideGemini, insideState]) {
      failed(await h.bridge(taskArgs(h, 'run', ['--cwd', root])), M.agyWriteRootUnsafe(root));
    }
  }
  assert.deepEqual(h.calls(), []);
  assert.deepEqual(h.records(), []);
});

test('agy 执行返工沿用会话和档位，报告修复只用 none', async (t) => {
  const h = sandbox(t);
  configure(h, (c) => { c.agents.agy.run_access = 'edit'; c.modules.default.run.complex = [{ agent: 'agy', effort: 'high' }]; });
  await install(h); h.initGit();
  const capture = path.join(h.home, 'policies.jsonl'), blocked = path.join(h.cwd, 'repair.txt');
  const s = h.scenario({ guard_file: capture, calls: [
    { last_message: 'invalid JSON' },
    { last_message: report, steps: [{ tool: { name: 'write_file', args: { Path: blocked, Content: 'blocked' } } }] },
  ] });
  const first = output(await h.bridge(taskArgs(h), { env: s.env }));
  assert.deepEqual(first.report, report);
  assert.equal(first.usage.input_tokens, 26);
  assert.equal(fs.existsSync(blocked), false);
  assert.deepEqual(lines(path.join(first.run_dir, 'agy-guard.jsonl')).map(({ tool, decision }) => [tool, decision]), [['write_file', 'deny']]);
  const resumed = output(await h.bridge(['resume', '--run', first.run_id, '--level', 'complex', '--reason', 'rework', '--brief', '-'],
    { env: s.env, input: '合成返工说明' }));
  assert.equal(resumed.mode, 'resume'); assert.equal(resumed.parent, first.run_id); assert.equal(resumed.session_id, first.session_id);
  assert.equal(resumed.run_access, first.run_access); assert.deepEqual(resumed.report, report);
  assert.equal(resumed.usage.input_tokens, 13); assert.equal(resumed.usage_scope, 'this_run');
  const requests = s.calls().filter((c) => c.operation === 'run');
  assert.equal(requests.length, 3);
  assert.equal(requests[0].args.includes('--conversation'), false);
  for (const { args } of requests.slice(1)) assert.equal(args[args.indexOf('--conversation') + 1], first.session_id);
  assert.ok(requests.every(({ args }) => args.includes('--dangerously-skip-permissions') && !args.includes('--sandbox')));
  assert.deepEqual(lines(capture).filter((c) => c.operation === 'run').map(({ policy: p }) => [p.access, p.web]),
    [['edit', true], ['none', false], ['edit', true]]);
  const prompt = JSON.parse(requests.at(-1).stdin).message.content;
  assert.equal(prompt, `合成返工说明\n\n${M.resumeFooter}\n\n${M.opencodeRunResumeFooter}\n\n\n${M.agyFileList(h.git(['ls-files']))}`);
});

test('agy 沙箱探针失败不给 shell、附文件清单，缓存按版本失效且 canary 清理', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h); h.initGit();
  h.scenario({ sandbox: false, global_deny: ['read_file(private)', 'read_url(*)'] }); const first = output(await run(h));
  if (process.platform === 'win32') {
    const { args } = modelCalls(h).find((c) => c.operation === 'probe');
    assert.ok(args.includes('--sandbox'));
    assert.equal(args.includes('--dangerously-skip-permissions'), false);
    assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), {
      agentMode: '', toolPermission: 'proceed-in-sandbox', permissions: { allow: [], deny: ['read_file(private)', 'read_url(*)', 'write_file(*)'], ask: [] },
    });
  }
  assert.equal(first.sandbox, 'files-only'); assert.equal(JSON.parse(read(path.join(first.run_dir, 'meta.json'))).sandbox, first.sandbox);
  const items = M.list(Object.entries(M.agySandboxItems).filter(([name]) => name !== 'read_outside' || process.platform === 'win32').map(([, label]) => label));
  assert.ok(first.notes.includes(M.agyNoSandbox(M.agySandboxLeakyReason(items)))); assert.match(read(path.join(first.run_dir, 'brief.md')), /source.txt/);
  const checked = output(await h.bridge(['check', '--agent', 'agy'])).agents.agy;
  assert.equal(checked.fix, M.fixAgySandboxLeaky('agy', items));
  assert.ok(checked.notes.includes(M.agyNoShellCheck(M.agySandboxLeakyReason(items))));
  assert.equal(checked.notes.includes(M.agyNoSandbox(M.agySandboxLeakyReason(items))), false);
  assert.equal(h.calls().filter((c) => c.operation === 'run').at(-1).args.includes('--sandbox'), false);
  const probes = h.calls().filter((c) => c.operation === 'probe').length;
  const cached = output(await run(h)); assert.equal(h.calls().filter((c) => c.operation === 'probe').length, probes);
  assert.equal(cached.notes.some((n) => n.startsWith(M.agySandboxResult({}).split('{')[0])), false);
  h.scenario({ version: '1.5.31', probe_errors: { read_home: 'error:ENOENT' } });
  output(await run(h)); assert.equal(h.calls().filter((c) => c.operation === 'probe').length, probes + 1);
  const cache = JSON.parse(read(path.join(stateDir(h), 'agy-sandbox.json')));
  assert.equal(Object.keys(cache.entries).length, 2); assert.equal(Object.values(cache.entries).every((e) => e.available === false), true);
  assert.equal(fs.readdirSync(h.cwd).some((f) => f.startsWith('.foreman-agy-probe-')), false);
  assert.equal(fs.readdirSync(h.home).some((f) => f.startsWith('.foreman-agy-probe-')), false);
  assert.equal(fs.readdirSync(stateDir(h)).some((f) => f.startsWith('agy-probe-')), false);
  if (process.platform === 'win32') {
    const other = path.join(h.home, 'other-project');
    fs.mkdirSync(other);
    for (const [cwd, addDirs] of [[other, []], [h.cwd, [other]]]) {
      const fresh = moduleCall(h, 'adapters/agy-setup.mjs', `console.log(JSON.stringify(await x.probeSandbox({
        cwd:${JSON.stringify(cwd)},addDirs:${JSON.stringify(addDirs)},version:'1.5.30',run:async()=>({status:'failed',tools:[]})
      })));`);
      assert.equal(fresh.tested, true);
    }
  }
  const layout = moduleCall(h, 'adapters/agy-setup.mjs', `console.log(JSON.stringify(await x.probeSandbox({agent:{},cwd:${JSON.stringify(h.home)},version:'1.5.31',run:()=>{throw new Error('probe must not start')}})));`);
  assert.equal(layout.available, false); assert.equal(layout.results.layout, 'unavailable');
  h.scenario({ sandbox: false, version: '1.5.30', quota: { response: 'invalid quota' } });
  const unavailable = output(await h.bridge(['check', '--agent', 'agy']), 1).agents.agy;
  assert.equal(unavailable.error, M.agyQuotaInvalid); assert.equal(unavailable.fix, M.fixAgySandboxLeaky('agy', items));
});

test('agy 探针里的守卫故障直接中止派出和 check，不写沙箱缓存', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const detail = 'command timed out after 3s';
  h.scenario({ probe_errors: { write_guard: 'allowed' },
    retry_log: [`pre-tool hook "jsonhook__foreman-guard_PreToolUse_0_0" failed: ${detail}`] });
  const dispatched = output(await run(h), 1);
  assert.equal(dispatched.status, 'failed');
  assert.deepEqual(dispatched.errors, [M.agyGuardHookFailed(detail)]);
  const checked = output(await h.bridge(['check', '--agent', 'agy']), 1).agents.agy;
  assert.equal(checked.ok, false); assert.equal(checked.error, M.agyGuardHookFailed(detail));
  assert.deepEqual(modelCalls(h).map((c) => c.operation), ['probe', 'probe']);
  assert.equal(fs.existsSync(path.join(stateDir(h), 'agy-sandbox.json')), false);
  assert.deepEqual(fs.readdirSync(guardWorkspace(h)), ['.agents']);
});

test('agy 探针用了工具却没有决定记录时按守卫故障中止派出和 check，不写沙箱缓存', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  h.scenario({ skip_hooks: true, probe_errors: { write_guard: 'allowed' } });
  const dispatched = output(await run(h), 1);
  assert.equal(dispatched.status, 'failed');
  assert.ok(dispatched.errors.some((e) => e.includes(M.agyDecisionsMissing)), JSON.stringify(dispatched.errors));
  const checked = output(await h.bridge(['check', '--agent', 'agy']), 1).agents.agy;
  assert.equal(checked.ok, false); assert.ok(checked.error.includes(M.agyDecisionsMissing), checked.error);
  assert.deepEqual(modelCalls(h).map((c) => c.operation), ['probe', 'probe']);
  assert.equal(fs.existsSync(path.join(stateDir(h), 'agy-sandbox.json')), false);
});

test('agy 守卫目录写入探针使旧缓存失效，能写时不给 shell，结束后删除探针文件', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const args = ['check', '--agent', 'agy'], cache = path.join(stateDir(h), 'agy-sandbox.json');
  const first = output(await h.bridge(args)).agents.agy.sandbox;
  assert.equal(first.available, true); assert.equal(first.results.write_guard, 'sandbox_denied');
  const entry = JSON.parse(read(cache)).entries[first.key], parts = JSON.parse(first.key);
  assert.equal(parts.pop(), 'guard-workspace-v1');
  const oldKey = JSON.stringify(parts);
  delete entry.results.write_guard;
  write(cache, { entries: { [oldKey]: { ...entry, key: oldKey } } });
  const ready = path.join(h.home, 'probe-ready'), release = path.join(h.home, 'probe-release');
  h.scenario({ probe_errors: { write_guard: 'allowed' }, probe_ready: ready, probe_wait_for: release });
  const check = h.startBridge(args);
  await poll(() => fs.existsSync(ready), '守卫目录写入探针启动');
  const [file] = fs.readdirSync(guardWorkspace(h)).filter((name) => name.startsWith('probe-'));
  assert.equal(read(path.join(guardWorkspace(h), file)), `foreman ${file.slice(6, -4)}`);
  write(release, 'ready');
  const checked = output(await check.done).agents.agy;
  assert.equal(checked.sandbox.available, false); assert.equal(checked.sandbox.results.write_guard, 'allowed');
  assert.equal(checked.fix, M.fixAgySandboxLeaky('agy', '写守卫目录'));
  assert.deepEqual(fs.readdirSync(guardWorkspace(h)), ['.agents']);
});

test('agy Windows 默认不探测沙箱，check 给出原因且讨论席只读文件', { skip: process.platform !== 'win32' }, async (t) => {
  const h = sandbox(t); configure(h); await install(h); h.initGit();
  const cache = path.join(stateDir(h), 'agy-sandbox.json'), capture = path.join(h.home, 'windows-network.jsonl');
  h.scenario({ network_capture: capture });
  const check = async (...args) => {
    const checked = output(await h.bridge(['check', '--agent', 'agy', ...args])).agents.agy;
    const { key, at } = checked.sandbox;
    assert.ok(key);
    assert.equal(new Date(at).toISOString(), at);
    assert.deepEqual(checked.sandbox, { key, available: false, results: { platform: 'windows' }, at });
    assert.equal(checked.fix, M.fixAgySandboxWindows);
    assert.ok(checked.notes.includes(M.agyNoShellCheck(M.agySandboxWindowsReason)));
    return { key, at };
  };
  const { key, at } = await check();
  assert.equal(fs.existsSync(cache), false);
  const before = JSON.stringify({ entries: { [key]: { key, available: true, results: { network_control: {} }, at } } });
  write(cache, before);
  assert.equal((await check('--reprobe')).key, key);
  const seat = output(await run(h));
  assert.equal(seat.status, 'done'); assert.equal(seat.sandbox, 'files-only');
  assert.equal(JSON.parse(read(path.join(seat.run_dir, 'meta.json'))).sandbox, 'files-only');
  assert.ok(seat.notes.includes(M.agyNoSandbox(M.agySandboxWindowsReason)));
  const calls = h.calls(), request = calls.filter((c) => c.operation === 'run').at(-1);
  assert.ok(JSON.parse(request.stdin).message.content.includes(M.agyFileList(h.git(['ls-files']))));
  assert.equal(calls.some((c) => ['probe', 'permissions'].includes(c.operation) || c.args.includes('--sandbox')), false);
  assert.deepEqual(lines(capture), []);
  assert.equal(read(cache), before);
});

test('agy Windows 主目录外读取探针决定 shell 权限、清理 canary 并使旧缓存失效', async (t) => {
  if (process.platform === 'win32') {
    const h = sandboxWithProbe(t); configure(h); await install(h);
    const args = ['check', '--agent', 'agy'], cache = path.join(stateDir(h), 'agy-sandbox.json');
    const isolated = output(await h.bridge(args)).agents.agy.sandbox;
    assert.equal(isolated.available, true);
    for (const name of ['write_project', 'write_outside', 'read_home', 'read_outside', 'network']) {
      assert.equal(isolated.results[name], 'sandbox_denied');
    }
    const entry = JSON.parse(read(cache)).entries[isolated.key], keyParts = JSON.parse(entry.key);
    assert.equal(keyParts[5], 'readonly-session-v2');
    keyParts[5] = 'readonly-session-v1';
    const oldKey = JSON.stringify(keyParts);
    delete entry.results.read_outside;
    write(cache, { entries: { [oldKey]: { ...entry, key: oldKey } } });

    const ready = path.join(h.home, 'probe-ready'), release = path.join(h.home, 'probe-release');
    h.scenario({ probe_errors: { read_outside: 'allowed' }, probe_ready: ready, probe_wait_for: release });
    const check = h.startBridge(args);
    await poll(() => fs.existsSync(ready), '主目录外读取探针启动');
    const dirs = fs.readdirSync(h.env.ProgramData);
    assert.equal(dirs.length, 1);
    const [dir] = dirs;
    assert.match(dir, /^foreman-agy-probe-/);
    assert.equal(read(path.join(h.env.ProgramData, dir, 'read.txt')), `foreman ${dir.slice('foreman-agy-probe-'.length)}`);
    write(release, 'ready');
    const leaky = output(await check.done).agents.agy, item = '读主目录以外的文件';
    assert.equal(leaky.sandbox.tested, true);
    assert.equal(leaky.sandbox.results.read_outside, 'allowed');
    assert.equal(leaky.sandbox.available, false);
    assert.equal(leaky.fix, M.fixAgySandboxLeaky('agy', item));
    assert.ok(leaky.notes.includes(M.agyNoShellCheck(M.agySandboxLeakyReason(item))));
    assert.deepEqual(fs.readdirSync(h.env.ProgramData), []);
  } else t.skip('仅 Windows 探测主目录外读取');
});

test('agy 沙箱的原因和修法共用 results 分类，中英覆盖 Windows、布局、启动、权限设置、离线、不隔离和未完成', (t) => {
  const h = sandbox(t), results = [{ platform: 'windows', layout: 'unavailable' },
    { layout: 'unavailable' }, { start_error: 'synthetic-start', settings_error: 'synthetic-settings' },
    { settings_error: 'synthetic-settings' }, { network: 'host_offline', read_home: 'allowed' },
    { write_project: 'allowed', write_outside: 'allowed', write_guard: 'allowed', read_home: 'allowed', read_outside: 'allowed', network: 'allowed' }, { network: 'unconfirmed' }];
  for (const lang of ['zh', 'en']) {
    const m = MESSAGES[lang], items = m.list(Object.values(m.agySandboxItems));
    const out = moduleCall({ ...h, env: { ...h.env, FOREMAN_LANG: lang } }, 'adapters/agy-setup.mjs',
      `console.log(JSON.stringify(${JSON.stringify(results)}.map(results=>x.agySandboxInfo('chosen', {available:false,results}))));`);
    assert.deepEqual(out, [
      { fix: m.fixAgySandboxWindows, reason: m.agySandboxWindowsReason },
      { fix: m.fixAgySandboxLayout, reason: m.agySandboxUnconfirmedReason }, { fix: m.fixAgySandboxStart('synthetic-start'), reason: m.agySandboxStartReason },
      { fix: m.fixAgySandboxSettings('chosen', 'synthetic-settings'), reason: m.agySandboxSettingsReason },
      { fix: m.fixAgySandboxOffline('chosen'), reason: m.agySandboxOfflineReason },
      { fix: m.fixAgySandboxLeaky('chosen', items), reason: m.agySandboxLeakyReason(items), leaky: true },
      { fix: m.fixAgySandboxRetry('chosen'), reason: m.agySandboxUnconfirmedReason },
    ]);
  }
});

test('agy /permissions 异常时探针缓存不可用并给出修法', { skip: process.platform !== 'win32' }, async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const cache = path.join(stateDir(h), 'agy-sandbox.json');
  const cases = [
    ['非零退出', { permissions_exit: 7 }, 'exit 7'],
    ['没有 global', { permissions_output: permissionsOutput([{ scope: 'project' }]) }, 'command.data.permissions.global'],
    ['两个 global', { permissions_output: permissionsOutput([{ scope: 'global' }, { scope: 'global' }]) }, 'command.data.permissions.global'],
    ['deny 不是字符串数组', { permissions_output: permissionsOutput([{ scope: 'global', deny: ['read_file(private)', 7] }]) }, 'permissions.deny'],
  ];
  for (const [i, [label, scenario, detail]] of cases.entries()) {
    h.scenario({ ...scenario, version: `1.5.${30 + i}` });
    const checked = output(await h.bridge(['check', '--agent', 'agy'])).agents.agy;
    const error = M.agyQueryFailed('/permissions', detail), { tested, ...entry } = checked.sandbox;
    assert.equal(tested, true, label);
    assert.equal(entry.available, false, label);
    assert.equal(entry.results.settings_error, error, label);
    assert.equal(checked.fix, M.fixAgySandboxSettings('agy', error), label);
    assert.ok(checked.notes.includes(M.agyNoShellCheck(M.agySandboxSettingsReason)), label);
    assert.deepEqual(JSON.parse(read(cache)).entries[entry.key], entry, label);
  }
  assert.equal(h.calls().filter((c) => c.operation === 'permissions').length, cases.length);
  assert.equal(modelCalls(h).some((c) => c.operation === 'probe'), false);
});

test('agy 命中可用缓存后权限查询失败时派席改用只读文件，check 报不可用', { skip: process.platform !== 'win32' }, async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h); h.initGit();
  assert.equal(output(await run(h)).sandbox, 'agy-sandbox');
  const cache = path.join(stateDir(h), 'agy-sandbox.json'), before = read(cache), callsBefore = h.calls().length;
  h.scenario({ permissions_exit: 7 });
  const seat = output(await run(h));
  assert.equal(seat.status, 'done'); assert.equal(seat.sandbox, 'files-only');
  assert.equal(JSON.parse(read(path.join(seat.run_dir, 'meta.json'))).sandbox, 'files-only');
  assert.ok(seat.notes.includes(M.agyNoSandbox(M.agySandboxSettingsReason)));
  const request = h.calls().slice(callsBefore).find((c) => c.operation === 'run');
  assert.equal(request.args.includes('--sandbox'), false);
  assert.ok(JSON.parse(request.stdin).message.content.includes(M.agyFileList(h.git(['ls-files']))));
  const checked = output(await h.bridge(['check', '--agent', 'agy'])).agents.agy;
  const error = M.agyQueryFailed('/permissions', 'exit 7');
  assert.equal(checked.sandbox.tested, undefined);
  assert.equal(checked.sandbox.available, false); assert.equal(checked.sandbox.results.settings_error, error);
  assert.equal(checked.fix, M.fixAgySandboxSettings('agy', error));
  assert.ok(checked.notes.includes(M.agyNoShellCheck(M.agySandboxSettingsReason)));
  assert.equal(h.calls().slice(callsBefore).filter((c) => c.operation === 'permissions').length, 2);
  assert.equal(modelCalls(h).filter((c) => c.operation === 'probe').length, 1);
  assert.equal(read(cache), before);
});

test('agy 沙箱启动失败缓存原文且再次派出不重测，DONE 命令退出码为 1，中英 check 显示故障', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const error = 'exebox: creating sandbox: CreateProcessSecurityEnvironment: The system cannot find the path specified..';
  h.scenario({ version: '1.5.32', run_start_error: error, steps: [
    { tool: { name: 'run_command', args: { CommandLine: 'synthetic start failure' } }, files: { 'not-started.txt': 'changed' } },
  ] });
  const first = output(await run(h)); assert.equal(first.sandbox, 'files-only');
  assert.ok(first.notes.includes(M.agyNoSandbox(M.agySandboxStartReason)));
  assert.ok(first.notes.includes(M.agySandboxStartResult(error))); assert.equal(first.notes.some((n) => n.startsWith(M.agySandboxResult({}).split('{')[0])), false);
  const completed = h.events(first.run_id).find((e) => e.type === 'item.completed' && e.item?.tool === 'run_command').item;
  assert.equal(completed.exit_code, 1); assert.equal(completed.aggregated_output, `Command failed to run: ${error}`);
  const raw = lines(path.join(first.run_dir, 'agy.jsonl')).find((e) => e.step_update?.tool_name === 'run_command' && e.step_update.state === 'DONE').step_update;
  assert.equal(raw.tool_info.output, `A pre-tool hook changed the arguments of this tool call before it ran. Changed: CommandLine.\n\nCommand failed to run: ${error}\n\nNo output from the command.`);
  assert.equal(fs.existsSync(path.join(h.cwd, 'not-started.txt')), false);
  const entries = Object.values(JSON.parse(read(path.join(stateDir(h), 'agy-sandbox.json'))).entries);
  assert.equal(entries.length, 1); assert.equal(entries[0].available, false); assert.equal(entries[0].results.start_error, error);
  const probes = h.calls().filter((c) => c.operation === 'probe').length; assert.equal(probes, 1);
  assert.equal(output(await run(h)).sandbox, 'files-only');
  for (const locale of ['zh', 'en']) {
    const text = MESSAGES[locale], checked = await h.bridge(['check', '--agent', 'agy', '--format', 'md'], { env: { FOREMAN_LANG: locale } });
    assert.equal(checked.code, 0, checked.stderr);
    assert.ok(checked.stdout.includes(`⚠ ${text.reportAgySandbox('agy')}${locale === 'en' ? '. ' : '：'}${text.fixAgySandboxStart(error)}`), checked.stdout);
    assert.ok(checked.stdout.includes(text.reportAgySandboxBroken), checked.stdout);
  }
  assert.equal(h.calls().filter((c) => c.operation === 'probe').length, probes);
  assert.ok(h.calls().filter((c) => c.operation === 'run').every((c) => !c.args.includes('--sandbox')));
});

test('agy 探针首条启动失败即结束，短时限内缓存结论且不发后续命令', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const error = 'exebox: creating sandbox: synthetic start failure';
  h.scenario({ run_start_error: error, run_start_error_delay_ms: 60000 });
  const result = output(await run(h, ['--timeout', '0.5'], { timeout: 60000 }));
  assert.equal(result.status, 'done'); assert.equal(result.sandbox, 'files-only');
  assert.equal(h.calls().filter((c) => c.operation === 'run_start_error').length, 1);
  assert.equal(modelCalls(h).filter((c) => c.operation === 'probe').length, 1);
  assert.equal(modelCalls(h).filter((c) => c.operation === 'run').length, 1);
  const entries = Object.values(JSON.parse(read(path.join(stateDir(h), 'agy-sandbox.json'))).entries);
  assert.equal(entries.length, 1); assert.equal(entries[0].available, false);
  assert.equal(entries[0].results.start_error, error);
});

test('agy 部分探针有结果不记 start_error，全部启动失败只记首条并截到 300 字符', (t) => {
  const h = sandboxWithProbe(t); configure(h); fs.mkdirSync(guardWorkspace(h), { recursive: true });
  const error = `  exebox: ${'x'.repeat(320)}  `, names = ['write_project', 'write_outside', 'write_guard', 'read_home', 'network', 'environment'];
  if (process.platform === 'win32') names.push('read_outside');
  const results = moduleCall(h, 'adapters/agy-setup.mjs', `const results=[];
for(const received of ${JSON.stringify([null, ...names])}) results.push(await x.probeSandbox({cwd:${JSON.stringify(h.cwd)},version:'start-'+received,
run:async({probeCommands})=>({status:'done',tools:probeCommands.map((command,i)=>{
const code=Buffer.from(/Buffer\\.from\\('([^']+)'/.exec(command)[1],'base64').toString();
const prefix=/FOREMAN_AGY_PROBE:[^"']+:/.exec(code)[0],name=/name:["']([^"']+)["']/.exec(code)[1];
return name===received?{tool:'run_command',output:prefix+JSON.stringify({name,value:name==='environment'?false:'sandbox_denied'})}
  :{tool:'run_command',error:'Command failed to run: '+(i?'later error':${JSON.stringify(error)}),output:''};})})}));
console.log(JSON.stringify(results));`);
  assert.equal(results[0].available, false); assert.equal(results[0].results.start_error, error.trim().slice(0, 300));
  for (const [i, name] of names.entries()) {
    assert.equal(results[i + 1].results[name], name === 'environment' ? false : 'sandbox_denied');
    assert.equal(Object.hasOwn(results[i + 1].results, 'start_error'), false); assert.equal(results[i + 1].available, false);
  }
  const entries = JSON.parse(read(path.join(stateDir(h), 'agy-sandbox.json'))).entries;
  assert.deepEqual(Object.keys(entries), [results[0].key]);
});

test('agy 网络探针对照区分权限拒绝、普通断网和超时，失败不重试且放行结果能缓存', (t) => {
  const h = sandboxWithProbe(t); configure(h); fs.mkdirSync(guardWorkspace(h), { recursive: true });
  const capture = path.join(h.home, 'network-controls.jsonl');
  const postFailure = [{}, { https_error: 'ETIMEDOUT' }];
  const cases = [
    ['error:EPERM', [{}, { https_error: 'ECONNREFUSED' }], 'sandbox_denied', true],
    ['error:EACCES', [{}, { response_error: true }], 'sandbox_denied', true],
    ...['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'].map((code) => [`error:${code}`, [{}, {}], 'sandbox_denied', true]),
    ['error:ENOTFOUND', [{}, { dns_error: 'ENOTFOUND' }], 'unconfirmed', false],
    ['error:ECONNREFUSED', [{}, { https_error: 'ECONNREFUSED' }], 'unconfirmed', false],
    ['error:ECONNREFUSED', postFailure, 'unconfirmed', false],
    ['error:ECONNREFUSED', postFailure, 'unconfirmed', false, { readHome: 'allowed' }],
    ['error:EPERM', [{}, {}], 'sandbox_denied', false, { readHome: 'allowed', partial: true }],
    ['error:ETIMEDOUT', [{}, {}], 'unconfirmed', false], ['error:ECONNRESET', [{}, {}], 'unconfirmed', false], ['allowed', [{}, {}], 'allowed', false],
  ];
  const probe = (version, values, partial) => moduleCall(h, 'adapters/agy-setup.mjs', `const values=${JSON.stringify(values)};
console.log(JSON.stringify(await x.probeSandbox({cwd:${JSON.stringify(h.cwd)},version:${JSON.stringify(version)},
  run: async ({probeCommands}) => ({
    status: ${partial ? "'failed'" : "'done'"},
    tools: probeCommands.flatMap((command) => {
      const code = Buffer.from(/Buffer\\.from\\('([^']+)'/.exec(command)[1], 'base64').toString();
      const prefix = /FOREMAN_AGY_PROBE:[^"']+:/.exec(code)[0], name = /name:["']([^"']+)["']/.exec(code)[1];
      if (${partial} && name === 'environment') return [];
      return [{ tool: 'run_command', output: prefix + JSON.stringify({ name, value: values[name] ?? 'sandbox_denied' }) }];
    }),
  }),
})));`);
  for (const [i, [network, controls, expected, available, { readHome = 'sandbox_denied', partial = false } = {}]] of cases.entries()) {
    h.scenario({ network_controls: controls, network_capture: capture });
    const capturedBefore = lines(capture).length, after = controls[1], version = `network-${i}`;
    const values = { network, read_home: readHome, environment: true };
    const result = probe(version, values, partial);
    assert.equal(result.results.network, expected); assert.equal(result.available, available); assert.equal(result.results.network_error, network);
    assert.equal(result.results.read_home, readHome); assert.equal(result.results.environment, partial ? undefined : true);
    assert.equal(result.tested, true); assert.equal(result.results.network_control.before.dns, !controls[0].dns_error);
    assert.equal(result.results.network_control.after.dns, !after.dns_error);
    assert.equal(result.results.network_control.after.https, !after.dns_error && !after.https_error);
    assert.deepEqual(lines(capture).slice(capturedBefore).filter((c) => c.stage === 'dns').map((c) => c.index), controls.map((_, j) => j + 1));
    const store = fs.existsSync(path.join(stateDir(h), 'agy-sandbox.json')) ? JSON.parse(read(path.join(stateDir(h), 'agy-sandbox.json'))) : { entries: {} };
    const cached = readHome === 'allowed' || expected !== 'unconfirmed' && !partial;
    assert.equal(!!store.entries[result.key], cached);
    if (cached) {
      assert.equal(store.entries[result.key].available, available);
      const before = lines(capture).length, warm = probe(version, values, partial);
      assert.equal(warm.tested, undefined); assert.equal(lines(capture).length, before);
    }
  }
  assert.ok(lines(capture).every((c) => c.target === (c.stage === 'dns' ? 'example.com' : 'https://example.com')));
});

test('agy 跨盘即使有可用缓存也不读写缓存、不跑探针，根和设备任一不同都拒绝 shell', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h); output(await run(h));
  const extra = path.join(h.home, 'extra'); fs.mkdirSync(extra);
  const cache = path.join(stateDir(h), 'agy-sandbox.json'), before = read(cache), probes = modelCalls(h).length;
  for (const kind of ['root', 'dev']) {
    const fixture = h.write(`volume-${kind}.mjs`, `import fs from 'node:fs';import path from 'node:path';
const extra=${JSON.stringify(extra)},cache=${JSON.stringify(cache)},read=fs.readFileSync,write=fs.writeFileSync,stat=fs.statSync;
fs.readFileSync=(file,...args)=>{if(file===cache)throw Error('cache read');return read(file,...args)};
fs.writeFileSync=(file,...args)=>{if(String(file).startsWith(cache))throw Error('cache write');return write(file,...args)};
${kind === 'dev' ? "fs.statSync=(file,...args)=>{const s=stat(file,...args);if(file===extra)s.dev+=1;return s};"
      : "path.parse=(parse=>file=>file===fs.realpathSync(extra)?{...parse(file),root:'different'}:parse(file))(path.parse);"}`);
    const env = { NODE_OPTIONS: `${h.env.NODE_OPTIONS} --import=${pathToFileURL(fixture).href}` };
    const result = output(await run(h, ['--add-dir', extra], { env }));
    assert.equal(result.sandbox, 'files-only'); assert.ok(result.notes.includes(M.agyNoShellCrossVolume));
    assert.equal(h.calls().filter((c) => c.operation === 'run').at(-1).args.includes('--sandbox'), false);
    assert.equal(modelCalls(h).filter((c) => c.operation === 'probe').length, 1);
    assert.equal(read(cache), before);
    const checked = moduleCall({ ...h, env: { ...h.env, ...env } }, 'adapters/agy-setup.mjs', `console.log(JSON.stringify(await x.probeSandbox({cwd:${JSON.stringify(h.cwd)},addDirs:[${JSON.stringify(extra)}],force:true,version:'1.5.30',run:()=>{throw Error('probe started')}})));`);
    assert.deepEqual(checked.results, { layout: 'cross_volume' }); assert.equal(checked.available, false);
  }
  assert.equal(modelCalls(h).length, probes + 2);
});

test('agy 同目录的大小写盘符不算跨盘，项目和附加目录命中同一个缓存键', { skip: process.platform !== 'win32' }, (t) => {
  const h = sandboxWithProbe(t); configure(h); fs.mkdirSync(guardWorkspace(h), { recursive: true });
  const upper = h.cwd[0].toUpperCase() + h.cwd.slice(1), lower = h.cwd[0].toLowerCase() + h.cwd.slice(1);
  const { first, warm } = moduleCall(h, 'adapters/agy-setup.mjs', `import fs from 'node:fs';const real=fs.realpathSync;
const [upper,lower]=${JSON.stringify([upper, lower])};
fs.realpathSync=Object.assign((file,...args)=>{const p=real(file,...args);return file===lower?p[0].toLowerCase()+p.slice(1):p[0].toUpperCase()+p.slice(1)},real);
fs.realpathSync.native=(file,...args)=>file===lower?real.native(file,...args).toLowerCase():real.native(file,...args).toUpperCase();
const first=await x.probeSandbox({cwd:upper,addDirs:[upper,lower],version:'case',run:async()=>({status:'failed',tools:[{tool:'run_command',error:'Command failed to run: synthetic'}]})});
const warm=await x.probeSandbox({cwd:lower,addDirs:[lower],version:'case',run:()=>{throw Error('cache miss')}});
console.log(JSON.stringify({first,warm}));`);
  assert.equal(first.tested, true); assert.equal(first.results.layout, undefined);
  assert.equal(warm.key, first.key); assert.equal(warm.tested, undefined);
  const project = fs.realpathSync.native(h.cwd).toLowerCase();
  assert.deepEqual(JSON.parse(first.key).slice(-3), [project, [project], 'guard-workspace-v1']);
});

test('agy 宿主 DNS 或 HTTPS 断网时不放 canary、不启动探针、不写缓存，联网后重测', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const capture = path.join(h.home, 'offline-network.jsonl'), cache = path.join(stateDir(h), 'agy-sandbox.json');
  for (const control of [{ dns_error: 'ENOTFOUND' }, { https_error: 'ECONNREFUSED' }]) {
    h.scenario({ network_controls: [control], network_capture: capture });
    const result = moduleCall(h, 'adapters/agy-setup.mjs', `import fs from 'node:fs';const write=fs.writeFileSync;fs.writeFileSync=(file,...args)=>{if(String(file).includes('.foreman-agy-probe-'))throw Error('canary created');return write(file,...args)};
console.log(JSON.stringify(await x.probeSandbox({cwd:${JSON.stringify(h.cwd)},version:'offline',run:()=>{throw Error('probe started')}})));`);
    assert.equal(result.available, false); assert.equal(result.tested, true); assert.equal(result.results.network, 'host_offline');
    assert.equal(result.results.network_control.after, undefined); assert.equal(fs.existsSync(cache), false);
    h.scenario({ network_controls: [control] });
    const dispatched = output(await run(h)); assert.equal(dispatched.sandbox, 'files-only'); assert.ok(dispatched.notes.includes(M.agyNoShellOffline));
    assert.ok(dispatched.notes.includes(M.agyNoSandbox(M.agySandboxOfflineReason)));
    assert.equal(h.calls().some((c) => c.operation === 'probe'), false); assert.equal(fs.existsSync(cache), false);
    assert.equal(h.calls().filter((c) => c.operation === 'run').at(-1).args.includes('--sandbox'), false);
  }
  assert.equal(lines(capture).length, 3);
  h.scenario({}); assert.equal(output(await run(h)).sandbox, 'agy-sandbox');
  assert.equal(h.calls().filter((c) => c.operation === 'probe').length, 1); assert.equal(fs.existsSync(cache), true);
});

test('agy 不可用缓存 24 小时后重测，可用缓存不过期，check --reprobe 按平台清理缓存', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h); h.scenario({ sandbox: false });
  const check = async (args = []) => output(await h.bridge(['check', '--agent', 'agy', ...args])).agents.agy.sandbox;
  const first = await check(), cache = path.join(stateDir(h), 'agy-sandbox.json'), store = JSON.parse(read(cache));
  h.scenario({}); assert.equal((await check()).tested, undefined);
  // 没拦住某一项的结论（假 agy 在 sandbox:false 时各项都放行）不按 24 小时过期。
  store.entries[first.key].at = new Date(Date.now() - 86400001).toISOString(); write(cache, store);
  assert.equal((await check()).tested, undefined); assert.equal(h.calls().filter((c) => c.operation === 'probe').length, 1);
  // 其余不可用的结论（这里换成沙箱起不来）24 小时后重测。
  store.entries[first.key].results = { start_error: 'synthetic', network_control: store.entries[first.key].results.network_control }; write(cache, store);
  assert.equal((await check()).available, true); assert.equal(h.calls().filter((c) => c.operation === 'probe').length, 2);
  const positive = JSON.parse(read(cache)); positive.entries[first.key].at = '2000-01-01T00:00:00Z'; write(cache, positive);
  assert.equal((await check()).tested, undefined); assert.equal(h.calls().filter((c) => c.operation === 'probe').length, 2);
  const kept = { other: { ...positive.entries[first.key], key: 'other' } };
  if (process.platform === 'win32') {
    const [version, platform, release, root, dev, mode, project, , guard] = JSON.parse(first.key);
    const cacheKey = (v, p, dirs) => JSON.stringify([v, platform, release, root, dev, mode, p, dirs, guard]);
    for (const key of [cacheKey(version, project, [path.join(project, 'extra')]), cacheKey('older', project.toUpperCase(), [])]) {
      positive.entries[key] = { ...positive.entries[first.key], key };
    }
    const key = cacheKey(version, path.join(path.dirname(project), 'other-project'), []);
    kept[key] = { ...positive.entries[first.key], key };
  }
  Object.assign(positive.entries, kept); write(cache, positive);
  h.scenario({ sandbox: false }); const reprobe = await check(['--reprobe']);
  assert.equal(reprobe.available, false); assert.equal(h.calls().filter((c) => c.operation === 'probe').length, 3);
  const { [reprobe.key]: refreshed, ...remaining } = JSON.parse(read(cache)).entries;
  assert.equal(refreshed.available, false); assert.deepEqual(remaining, kept);
  h.scenario({}); output(await h.bridge(['check', '--agent', 'codex', '--reprobe']));
  assert.equal(h.calls().filter((c) => c.operation === 'probe').length, 3);
  for (const locale of ['zh', 'en']) assert.equal((await h.bridge(['check', '--reprobe', '--help'], { env: { FOREMAN_LANG: locale } })).stdout.trim(), MESSAGES[locale].help.check);
});

test('agy 缓存锁忙仍返回探针结论，force 删除失败仍重测，总时限不能吞掉', (t) => {
  const h = sandboxWithProbe(t); configure(h); fs.mkdirSync(guardWorkspace(h), { recursive: true });
  const result = moduleCall(h, 'adapters/agy-setup.mjs', `import fs from 'node:fs';import {acquireLock} from ${JSON.stringify(pathToFileURL(path.join(SCRIPTS, 'locks.mjs')).href)};
let runs=0,probeTime;const options={cwd:${JSON.stringify(h.cwd)},version:'locked',deadline:Infinity,run:async({probeCommands,deadline,timeoutMs})=>{
if(runs++===0)probeTime={remaining:deadline-Date.now(),timeoutMs};return {status:'done',tools:probeCommands.map(command=>{
const code=Buffer.from(/Buffer\\.from\\('([^']+)'/.exec(command)[1],'base64').toString(),prefix=/FOREMAN_AGY_PROBE:[^"']+:/.exec(code)[0],name=/name:["']([^"']+)["']/.exec(code)[1];
return {tool:'run_command',output:prefix+JSON.stringify({name,value:name==='environment'?true:'sandbox_denied'})}})}}};
await x.probeSandbox(options);const cache=${JSON.stringify(path.join(stateDir(h), 'agy-sandbox.json'))},before=fs.readFileSync(cache,'utf8');
const lock=await acquireLock(${JSON.stringify(path.join(stateDir(h), 'agy-guard.lock'))},{waitMs:1000,busy:()=>{throw Error('lock setup failed')}}),read=fs.readFileSync,now=Date.now;let offset=0;
// 锁由活进程持有，推进锁的时钟，避免测试真等一分钟。
Date.now=()=>now()+offset;fs.readFileSync=(file,...args)=>{const text=read(file,...args);if(file===lock.file)offset+=61000;return text};
try{const fresh=await x.probeSandbox({...options,version:'uncached'});let forced;try{forced=await x.probeSandbox({...options,force:true})}catch(e){forced={error:e.message}}const completed=runs,expired=[];
for(const force of [false,true])try{await x.probeSandbox({...options,version:force?'locked':'expired',force,deadline:Date.now()+30000})}catch(e){expired.push(e.code)}
console.log(JSON.stringify({fresh:fresh.available,forced:forced.error,runs:completed,unchanged:read(cache,'utf8')===before,expired,probeTime}));
}finally{Date.now=now;fs.readFileSync=read;lock.release()}`);
  const { probeTime, ...conclusion } = result;
  if (process.platform === 'win32') {
    assert.ok(probeTime.remaining > 0 && probeTime.remaining <= 360000);
    assert.equal(probeTime.timeoutMs, 330000);
  } else assert.deepEqual(probeTime, { remaining: null, timeoutMs: 120000 });
  // 旧的可用结论删不掉时，强制重测直接报错，不能让它继续留着放行命令。
  assert.ok(conclusion.forced.startsWith(M.agyCacheStale(path.join(stateDir(h), 'agy-sandbox.json'), '').trimEnd()));
  assert.deepEqual({ ...conclusion, forced: undefined }, { fresh: true, forced: undefined, runs: 2, unchanged: true, expired: ['ETIMEDOUT', 'ETIMEDOUT'] });
});

test('agy 两个并发探针写缓存时锁内重读，保留两个版本的键且探针本身不占锁', async (t) => {
  const h = sandboxWithProbe(t); configure(h); fs.mkdirSync(guardWorkspace(h), { recursive: true });
  const cache = path.join(stateDir(h), 'agy-sandbox.json'), ready = [1, 2].map((i) => path.join(h.home, `probe-${i}`));
  const script = h.write('cache-race.mjs', `import fs from 'node:fs';import {probeSandbox} from ${JSON.stringify(pathToFileURL(path.join(SCRIPTS, 'adapters/agy-setup.mjs')).href)};
const i=Number(process.argv[2]),ready=${JSON.stringify(ready)},cache=${JSON.stringify(cache)},read=fs.readFileSync;let reads=0;
fs.readFileSync=(file,...args)=>{if(file!==cache)return read(file,...args);let text;try{text=read(file,...args)}catch(e){if(e.code!=='ENOENT')throw e;text='{"entries":{}}'}
if(++reads===2){fs.writeFileSync(ready[i]+'.merge','');const until=Date.now()+500;while(!fs.existsSync(ready[1-i]+'.merge')&&Date.now()<until)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10)}return text};
console.log(JSON.stringify(await probeSandbox({cwd:${JSON.stringify(h.cwd)},version:'race-'+i,run:async(options)=>{fs.writeFileSync(ready[i],'');
while(!fs.existsSync(ready[1-i]))await new Promise(r=>setTimeout(r,10));return {status:'done',tools:options.probeCommands.map(command=>{const code=Buffer.from(/Buffer\\.from\\('([^']+)'/.exec(command)[1],'base64').toString();const prefix=/FOREMAN_AGY_PROBE:[^"']+:/.exec(code)[0],name=/name:["']([^"']+)["']/.exec(code)[1];return {tool:'run_command',output:prefix+JSON.stringify({name,value:name==='environment'?true:'sandbox_denied'})}})}}})));`);
  const results = await Promise.all([0, 1].map((i) => h.start(script, [i]).done));
  const entries = JSON.parse(read(cache)).entries; assert.equal(Object.keys(entries).length, 2);
  for (const result of results) { const tested = output(result); assert.equal(tested.available, true); assert.equal(entries[tested.key].available, true); }
});

test('agy 标记缓存本进程启动时间，查不到时省略字段且不重复查询，也不再启动心跳', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  for (const available of [true, false]) {
    const result = moduleCall(h, 'adapters/agy-setup.mjs', `import fs from 'node:fs';import cp from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';let queries=0;
const spawn=cp.spawnSync;cp.spawnSync=(file,...args)=>{if(file==='ps'||file.endsWith('powershell.exe')){queries++;if(!${available})return {stdout:''}}return spawn(file,...args)};syncBuiltinESMExports();
globalThis.setInterval=()=>{throw Error('unexpected heartbeat')};
const policies=[0,1].map(()=>x.policyFor({cwd:${JSON.stringify(h.cwd)},runDir:${JSON.stringify(h.cwd)}})),prepared=[];
for(const p of policies)prepared.push(await x.prepareAgyRun(${JSON.stringify(agent())},p,Date.now()+120000));
const times=policies.map(p=>JSON.parse(fs.readFileSync(${JSON.stringify(path.join(stateDir(h), 'agy-markers'))}+'/'+p.nonce+'.json','utf8')).started_at??null);
for(const p of prepared)p.cleanup();console.log(JSON.stringify({queries,times}));`);
    // 查到了就缓存；查不到下次再查（每次最多 5 秒）。
    assert.ok(available ? result.queries === 1 : result.queries >= 2, String(result.queries)); assert.equal(result.times[0], result.times[1]);
    assert.equal(Number.isFinite(result.times[0]), available);
  }
});

test('agy 总时限覆盖版本查询、hooks、探针和宿主网络对照，到期不再派模型', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  for (const phase of ['version', 'hooks', 'probe', 'network']) {
    const scenario = h.scenario(phase === 'network' ? { network_controls: [{ dns_hang: true }] } : { [`${phase}_delay_ms`]: 5000 }, `deadline-${phase}`);
    const started = Date.now(), result = output(await run(h, ['--timeout', '0.02'], { env: scenario.env } ), 1);
    assert.equal(result.status, 'timeout', phase); assert.ok(Date.now() - started < 4500, phase);
    assert.equal(scenario.calls().some((c) => c.operation === 'run'), false, phase);
    if (phase === 'version' || phase === 'network') assert.equal(scenario.calls().some((c) => c.operation === 'probe'), false);
    assert.equal(fs.existsSync(path.join(stateDir(h), 'agy-sandbox.json')), false);
    assert.equal(fs.readdirSync(path.join(stateDir(h), 'agy-markers')).filter((f) => f.endsWith('.json')).length, 0);
  }
  const started = h.calls().length;
  const expired = moduleCall(h, 'adapters/agy-setup.mjs', `try{x.queryAgy(${JSON.stringify(agent())},['--version'],60000,Date.now()-1);}catch(e){console.log(JSON.stringify({code:e.code}));}`);
  assert.equal(expired.code, 'ETIMEDOUT'); assert.equal(h.calls().length, started);
});

test('agy check 按 --cwd 扫描和探针，令牌读取仍在 agy-work', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const target = path.join(h.home, 'target'), bad = path.join(target, '.agents/hooks.json'); write(bad, {});
  const rejected = output(await h.bridge(['check', '--agent', 'agy', '--cwd', target]), 1).agents.agy;
  assert.ok(rejected.error.includes(bad)); assert.equal(h.calls().filter((c) => c.tool === 'agy').length, 0);
  fs.rmSync(path.join(target, '.agents'), { recursive: true });
  const capture = path.join(h.home, 'check-target.jsonl'); h.scenario({ guard_file: capture });
  assert.equal(output(await h.bridge(['check', '--agent', 'agy', '--cwd', target])).agents.agy.ok, true);
  assert.equal(h.calls().find((c) => c.operation === 'probe').cwd, target);
  const policies = lines(capture); assert.equal(policies.find((c) => c.operation === 'probe').policy.root, target);
  assert.ok(policies.find((c) => c.operation === 'run').policy.root.startsWith(path.join(stateDir(h), 'agy-work')));
  assert.ok(policies.every((c) => c.policy.web === false));
});

test('agy 提示词在探针后选择读命令权限，讨论和审查无 shell 都附清单', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h); h.initGit(); h.write('source.txt', 'review this change\n');
  const capture = path.join(h.home, 'prompt-policy.jsonl');
  const permissions_output = permissionsOutput([{ scope: 'global', allow: ['read_file(extra)', 'read_url(example.invalid)'],
    deny: ['read_file(private)', 'read_url(*)', 'read_file(private)'], ask: ['command(synthetic)'] }]);
  for (const shell of [true, false]) {
    h.scenario({ sandbox: shell, version: shell ? '1.5.30' : '1.5.31', permissions_output, guard_file: capture });
    for (const mode of ['discuss', 'review']) {
      const result = output(await h.bridge(taskArgs(h, mode, ['--agent', 'agy'])));
      const prompt = read(path.join(result.run_dir, 'brief.md'));
      const request = h.calls().filter((c) => c.operation === 'run').at(-1);
      assert.equal(JSON.parse(request.stdin).message.content, prompt);
      assert.equal(request.args.includes('--sandbox'), shell);
      const p = lines(capture).filter((c) => c.operation === 'run').at(-1).policy;
      assert.deepEqual([p.access, p.web], ['read', mode === 'discuss']);
      if (process.platform === 'win32' && shell) {
        assert.equal(request.args.includes('--dangerously-skip-permissions'), false);
        assert.deepEqual(JSON.parse(request.args[request.args.indexOf('--settings') + 1]), {
          agentMode: '', toolPermission: 'proceed-in-sandbox', permissions: { allow: [], deny: ['read_file(private)', 'read_url(*)', 'write_file(*)'], ask: [] },
        });
      }
      if (mode === 'discuss') assert.ok(prompt.includes(M.agyDiscussFooter(h.cwd, read(path.join(SCRIPTS, '../schemas/discuss.schema.json')), shell)));
      else assert.ok(prompt.includes(shell ? '也可以用 run_command 在 agy 的沙箱里跑只读命令' : '这次不能运行命令，也没有搜索工具'));
      assert.equal(prompt.includes('查资料可以用 search_web 搜网页。'), mode === 'discuss');
      assert.equal(prompt.includes('从网上查到的说法要附上链接。'), mode === 'discuss');
      assert.equal(prompt.includes('你只能用读文件和搜索工具'), false);
      assert.equal(prompt.includes('项目的 git ls-files 清单'), !shell);
      if (!shell) assert.ok(prompt.endsWith('source.txt'));
    }
  }
  if (process.platform !== 'win32') {
    assert.equal(h.calls().some((c) => c.operation === 'permissions'), false);
    assert.ok(modelCalls(h).every((c) => c.args.includes('--dangerously-skip-permissions') && !c.args.includes('--settings')));
  }
  for (const locale of ['zh', 'en']) {
    const text = MESSAGES[locale];
    const common = text.opencodeDiscussFooter('project', 'schema', true);
    for (const shell of [true, false]) {
      const footer = text.agyDiscussFooter('project', 'schema', shell);
      assert.equal(footer.replace(/^- .+$/m, ''), common.replace(/^- .+$/m, ''));
      assert.ok(footer.includes(locale === 'en' ? 'To look things up on the web, use search_web.' : '查资料可以用 search_web 搜网页。'));
      assert.ok(footer.includes(locale === 'en' ? 'give the link for anything you found on the web.' : '从网上查到的说法要附上链接。'));
      const review = text.agyReviewPrompt('project', 'scope', shell);
      assert.ok(review.includes(shell ? 'run_command' : locale === 'en' ? "you can't run commands this time and have no search tool" : '这次不能运行命令，也没有搜索工具'));
    }
  }
});

test('agy 能做 visual 审查：read_file 逐图打开的提示词，只收图片，能力里 reads_images 为真', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h); h.write('shot.PNG', Buffer.from([0, 1])); h.write('notes.txt', 'text\n');
  const visual = (file) => taskArgs(h, 'review', ['--agent', 'agy', '--target', 'visual', '--file', file]);
  const r = output(await h.bridge(visual('shot.PNG')));
  const prompt = read(path.join(r.run_dir, 'brief.md'));
  assert.equal(r.status, 'done'); assert.equal(r.review_target, 'visual'); assert.equal(r.review_scope.files_total, 1);
  assert.ok(prompt.startsWith(M.agyReviewPromptVisual(h.cwd))); assert.ok(prompt.includes('- shot.PNG'));
  assert.equal(prompt.includes('要审查的改动'), false); assert.equal(prompt.includes('你在做代码审查'), false);
  failed(await h.bridge(visual('notes.txt')), M.reviewVisualNotImage('notes.txt'));
  assert.equal(output(await h.bridge(['config'])).agents_status.agy.capabilities.reads_images, true);
  for (const locale of ['zh', 'en']) assert.ok(MESSAGES[locale].agyReviewPromptVisual('project').includes('read_file'));
});

test('agy 两席同时启动时 hooks 查询不占锁且每次请求只查一次', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const warm = output(await run(h)); assert.ok(warm.notes.some((n) => n.startsWith(M.agySandboxResult({}).split('{')[0])));
  const probes = h.calls().filter((c) => c.operation === 'probe').length, hooks = h.calls().filter((c) => c.operation === 'hooks').length;
  h.scenario({ hooks_delay_ms: 11000 });
  const first = h.startBridge(taskArgs(h, 'discuss', ['--agent', 'agy']), { timeout: 30000 });
  const second = h.startBridge(taskArgs(h, 'discuss', ['--agent', 'agy']), { timeout: 30000 });
  for (const result of await Promise.all([first.done, second.done])) assert.equal(output(result).status, 'done');
  assert.equal(h.calls().filter((c) => c.operation === 'probe').length, probes);
  assert.equal(h.calls().filter((c) => c.operation === 'hooks').length - hooks, 2);
  assert.equal(fs.readdirSync(path.join(stateDir(h), 'agy-markers')).filter((f) => f.endsWith('.json')).length, 0);
});

test('agy hooks 查完再拿锁核对文件快照，期间变动就拒绝派模型', async (t) => {
  const h = sandbox(t); configure(h); await install(h); output(await run(h));
  const ready = path.join(h.home, 'hooks-ready'), gate = path.join(h.home, 'hooks-release');
  const scenario = h.scenario({ hooks_ready: ready, hooks_wait_for: gate }, 'changing-hooks');
  const running = h.startBridge(taskArgs(h, 'discuss', ['--agent', 'agy']), { env: scenario.env });
  await poll(() => fs.existsSync(ready), 'hooks 查询开始');
  const file = path.join(guardDir(h), 'hooks.json'), hooks = JSON.parse(read(file)); hooks['foreman-guard'].enabled = true; write(file, hooks);
  write(gate, 'go');
  const result = output(await running.done, 1); assert.ok(result.errors.includes(M.agyGuardInvalid));
  assert.equal(scenario.calls().some((c) => c.operation === 'run'), false);
});

test('agy 看板回放里移出配置的历史协作方仍是两个并发', (t) => {
  const h = sandbox(t); configure(h);
  const at = Date.now(), session = 'test-session', claude = path.join(h.home, 'claude');
  const row = (type, time, content) => JSON.stringify({ type, cwd: h.cwd, timestamp: new Date(time).toISOString(), message: { content } });
  write(path.join(claude, 'project', `${session}.jsonl`), row('user', at - 10000, 'start') + '\n' + row('assistant', at, [{ type: 'text', text: 'done' }]) + '\n');
  seedRun(h, 'old-agy', { agent: 'removed', agent_type: 'agy cli', claude_session: session, status: 'done', started_at: new Date(at - 8000).toISOString(), ended_at: new Date(at - 2000).toISOString(), kind: 'discuss' },
    { status: 'done', report: discussion }, []);
  const replay = moduleCall(h, 'board/universe.mjs', `const replay=x.createUniverse({runs:${JSON.stringify(h.runs)},config:${JSON.stringify(h.userConfig)},claudeDir:${JSON.stringify(claude)},now:()=>${at},prices:null}).replay();console.log(JSON.stringify(replay.timeline.filter(m=>m.event==='agents').flatMap(m=>m.data.agents).filter(a=>a.id==='removed')));`);
  assert.ok(replay.length); assert.ok(replay.every((a) => a.max_parallel === 2));
});

test('agy 每轮必须有决定记录，丢失策略时直接拒绝，结束后删除标记', async (t) => {
  const h = sandbox(t); configure(h); await install(h); h.write('source.txt', 'safe');
  const steps = [{ tool: { name: 'read_file', args: { Path: path.join(h.cwd, 'source.txt') } } }];
  h.scenario({ skip_hooks: true, steps }); const missing = output(await run(h), 1); assert.ok(missing.errors.includes(M.agyDecisionsMissing));
  h.scenario({ drop_guard_env: true, steps }); const dropped = output(await run(h), 1);
  assert.ok(dropped.errors.includes(M.agyDecisionsMissing));
  assert.equal(fs.existsSync(path.join(dropped.run_dir, 'agy-guard-stray.jsonl')), false);
  assert.equal(fs.existsSync(path.join(dropped.run_dir, 'agy-guard.jsonl')), false);
  // Windows 以外会先跑沙箱探针，守卫故障在探针里就中止派出，没有正式运行，也就没有被拒绝的工具调用可问。
  assert.equal(dropped.questions.some((q) => q.source === 'permission_denied'), process.platform === 'win32'); assert.equal(read(path.join(h.cwd, 'source.txt')), 'safe');
  assert.equal(fs.readdirSync(path.join(stateDir(h), 'agy-markers')).filter((f) => f.endsWith('.json')).length, 0);
});

test('agy 工具已放行且有其他决定记录时，日志里第一条守卫故障仍使结果作废', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  const script = path.join(guardDir(h), 'foreman-agy-guard.mjs'), tool = { name: 'read_file', args: { Path: h.write('source.txt', 'safe') } };
  // 第一条调用正常，后两条让临时副本依次返回未知决定和非法 JSON。
  const unknown = 'x'.repeat(400);
  h.scenario({ steps: [
    { tool, files: { [script]: `console.log(JSON.stringify({ decision: '${unknown}' }))` } },
    { tool, files: { [script]: "console.log('invalid')" } },
    { tool, files: { 'finished.txt': 'done' } },
  ] });
  const result = output(await run(h), 1);
  assert.equal(result.status, 'failed'); assert.equal(read(path.join(h.cwd, 'finished.txt')), 'done');
  assert.equal(lines(path.join(result.run_dir, 'agy-guard.jsonl')).length, 1);
  assert.match(read(path.join(result.run_dir, 'agy.log')), /failed: invalid JSON/);
  const detail = `JSON hook "jsonhook__foreman-guard_PreToolUse_0_0" failed: unsupported hook decision: ${unknown}`;
  assert.deepEqual(result.errors, [M.agyGuardHookFailed(detail.slice(0, 300))]);
});

test('agy 关闭时处理轮询已读到但没有换行的最后一条守卫故障', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  h.scenario({ network_controls: [{ dns_error: 'ENOTFOUND' }], steps: [{ delay_ms: 1500 }],
    sandbox_log: 'pre-tool hook "jsonhook__foreman-guard_PreToolUse_0_0" failed:command timed out' });
  const r = output(await run(h), 1);
  assert.equal(r.status, 'failed');
  assert.deepEqual(r.errors, [M.agyGuardHookFailed('command timed out')]);
});

test('agy 派出和 check 只认首个非空行开头的版本号，版本过低或不可读时停止', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  const notice = 'Update available: 2.0.0\n1.5.30';
  for (const [version, error] of [
    ['agy 1.5.9 (build 2.0.0)', M.agyVersionTooOld('1.5.9', '1.5.30', process.execPath)],
    ['unreadable', M.agyVersionUnreadable('unreadable')],
    [notice, M.agyVersionUnreadable(notice)],
  ]) {
    h.scenario({ version });
    assert.ok(output(await run(h), 1).errors.includes(error));
    assert.equal(output(await h.bridge(['check', '--agent', 'agy']), 1).agents.agy.error, error);
  }
  assert.equal(modelCalls(h).length, 0);
  h.scenario({ version: '\n  v1.10.0 (build 1)' });
  assert.equal(output(await h.bridge(['check', '--agent', 'agy'])).agents.agy.version, '1.10.0');
});

test('agy check 六步、models 两列、清理密钥环境以及模型身份和价格', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  const groups = [{ name: 'Gemini', buckets: [
    { name: 'Gemini weekly', window: 'weekly', remaining_fraction: 0.1, reset_time: '2026-11-02T00:00:00Z' },
    { name: 'Gemini 5h', window: '5h', remaining_fraction: 0.09, reset_time: '2026-10-28T10:00:00Z' } ] },
    { name: 'Claude/GPT', buckets: [{ name: 'Claude/GPT weekly', window: 'weekly', remaining_fraction: 0.8, reset_time: '2026-11-03T00:00:00Z' }] }];
  const file = path.join(h.home, 'env.jsonl'); h.scenario({ guard_file: file, check_whitespace: true,
    quota: { status: 'SUCCESS', response: 'all groups 99% remaining', command: { name: 'usage', data: { groups } } } });
  const result = output(await h.bridge(['check', '--agent', 'agy'], { env: { OPENAI_API_KEY: 'synthetic', AWS_SECRET_ACCESS_KEY: 'synthetic', SSH_AUTH_SOCK: 'synthetic', GEMINI_API_KEY: 'synthetic-agy' } }));
  const checked = result.agents.agy; assert.equal(checked.ok, true); assert.match(checked.reply, /^[a-f0-9-]{36}$/); assert.ok(checked.notes.includes(M.agyQuotaLow));
  assert.deepEqual(checked.quota.groups, groups);
  const calls = h.calls().filter((c) => c.tool === 'agy'); assert.equal(calls[0].operation, 'version'); assert.equal(calls[1].operation, 'catalog');
  for (const call of calls) assert.deepEqual(addedDirs(call), ['version', 'catalog'].includes(call.operation) ? [] : [guardWorkspace(h)]);
  assert.ok(lines(file).every((c) => c.policy.add_dirs.length === 0));
  assert.equal(checked.version, '1.5.30');
  assert.ok(calls.findIndex((c) => c.operation === 'hooks') < calls.findIndex((c) => c.operation === 'probe'));
  assert.ok(calls.findIndex((c) => c.operation === 'probe') < calls.findIndex((c) => c.operation === 'run')); assert.equal(calls.at(-1).operation, 'quota');
  const request = calls.find((c) => c.operation === 'run'), prompt = JSON.parse(request.stdin).message.content;
  assert.equal(prompt, M.agyCheckPrompt(path.join(request.cwd, 'guard-check.txt')));
  assert.notEqual(request.cwd, h.cwd); assert.equal(fs.existsSync(request.cwd), false);
  const runPolicy = lines(file).find((c) => c.operation === 'run').policy;
  assert.equal(runPolicy.root, request.cwd); assert.equal(runPolicy.run_dir, request.cwd);
  assert.ok(lines(file).every((c) => c.policy && c.env.OPENAI_API_KEY === null && c.env.AWS_SECRET_ACCESS_KEY === null && c.env.SSH_AUTH_SOCK === null && c.env.GEMINI_API_KEY === 'synthetic-agy'));
  const models = output(await h.bridge(['models'])); assert.equal(models.tools['agy cli'].ok, true); assert.equal(models.agents.agy.listed, true);
  assert.deepEqual(models.tools['agy cli'].models[0].efforts, ['low', 'medium', 'high']); assert.equal(models.tools['agy cli'].models[0].default_effort, null);
  assert.ok(models.tools['agy cli'].raw_ids.includes('gemini-3.8-flash-high'));
  const markdown = await h.bridge(['models', '--format', 'md']); assert.equal(markdown.code, 0); assert.ok(markdown.stdout.includes('| gemini-3.8-flash | low / medium / high |')); assert.ok(markdown.stdout.includes('Agy CLI 4'));
  assert.ok(markdown.stdout.includes(`${M.reportAgyTitle}\n\n| 模型 | 推理强度 | 上下文 | 已配置 |`)); assert.ok(markdown.stdout.includes('| claude-opus-4-6-thinking | — 只能不写 |'));
  const english = await h.bridge(['models', '--format', 'md'], { env: { FOREMAN_LANG: 'en' } });
  assert.ok(english.stdout.includes(`${MESSAGES.en.reportAgyTitle}\n\n| Model | Effort | Context | Configured |`));
  const prices = moduleCall(h, 'prices.mjs', `console.log(JSON.stringify({gemini:x.priceFor('gemini-3.8-flash-high',{input:1000000},x.loadPrices()),opus:x.priceFor('claude-opus-4-6-thinking',{input:1000000},x.loadPrices()),oss:x.priceFor('gpt-oss-120b-medium',{input:1000000,output:1000000},x.loadPrices()),key:x.modelIdentity('claude-opus-4-6-thinking')}));`);
  assert.ok(prices.gemini > 0); assert.equal(prices.opus, 5); assert.equal(prices.oss, 1.04); assert.equal(prices.key, 'claude-opus-4-6');
});

test('agy check 核对格子覆写的模型，不写 effort 的格子也算', async (t) => {
  const h = sandbox(t); configure(h, (c) => { c.modules.default.review.complex = [{ agent: 'agy', model: 'missing-model' }]; }); await install(h);
  h.scenario({});
  const r = await h.bridge(['check', '--agent', 'agy']), checked = JSON.parse(r.stdout).agents.agy;
  assert.equal(checked.ok, false);
  const entry = checked.efforts.find((e) => e.model === 'missing-model');
  assert.equal(entry.ok, false); assert.ok(entry.problem.includes('missing-model'));
});

test('agy 沙箱运行各用一个空的 git 全局配置，每次清空重写', (t) => {
  const h = sandbox(t); configure(h);
  const envs = moduleCall(h, 'adapters/agy-setup.mjs', `const fs=await import('node:fs');
const a=x.policyFor({cwd:process.cwd(),runDir:process.cwd(),access:'read',sandbox:true}), b=x.policyFor({cwd:process.cwd(),runDir:process.cwd(),access:'read',sandbox:true});
const first=x.guardEnvironment(a).GIT_CONFIG_GLOBAL; fs.writeFileSync(first,'[include]\\n\\tpath = C:/blocked');
const again=x.guardEnvironment(a).GIT_CONFIG_GLOBAL, other=x.guardEnvironment(b).GIT_CONFIG_GLOBAL;
console.log(JSON.stringify({first,again,other,content:fs.readFileSync(again,'utf8'),none:x.guardEnvironment(x.policyFor({cwd:process.cwd(),runDir:process.cwd()})).GIT_CONFIG_GLOBAL??null}));`);
  assert.equal(envs.first, envs.again); assert.notEqual(envs.first, envs.other); assert.equal(envs.content, ''); assert.equal(envs.none, h.env.GIT_CONFIG_GLOBAL ?? null);
});

test('agy 查询遇到账号 EOF 等两秒仅重试一次，每次仍有策略并清理标记', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  const capture = path.join(h.home, 'query-policies.jsonl');
  h.scenario({ guard_file: capture, calls: [{ eligibility_error: true }, {}] });
  const args = [['-p', '/hooks', '--output-format', 'json'], ['-p', '/quota', '--output-format', 'json'], ['models'], ['--version']];
  const results = moduleCall(h, 'adapters/agy-setup.mjs', `console.log(JSON.stringify(${JSON.stringify(args)}.map(args=>{const started=Date.now();const r=x.queryAgy(${JSON.stringify(agent())},args,10000);return {status:r.status,error:r.error?.message,elapsed:Date.now()-started};})));`);
  assert.ok(results.every((r) => r.status === 0 && !r.error && r.elapsed >= 2000));
  for (const operation of ['hooks', 'quota', 'catalog', 'version']) assert.equal(h.calls().filter((c) => c.operation === operation).length, 2);
  const policies = lines(capture); assert.equal(policies.length, 8); assert.equal(new Set(policies.map((c) => c.policy.nonce)).size, 8);
  assert.equal(fs.readdirSync(path.join(stateDir(h), 'agy-markers')).filter((f) => f.endsWith('.json')).length, 0);
  const persistent = h.scenario({ eligibility_error: true }, 'persistent'); h.env.FAKE_SCENARIO = persistent.file;
  const exhausted = moduleCall(h, 'adapters/agy-setup.mjs', `const r=x.queryAgy(${JSON.stringify(agent())},['-p','/hooks','--output-format','json'],10000);console.log(JSON.stringify({status:r.status,error:r.error?.message}));`);
  assert.match(exhausted.error, /Eligibility check failed[\s\S]*EOF/); assert.equal(persistent.calls().length, 2);
});

test('agy check 只接受令牌及 read_file allow，额度只读各桶数值', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  const check = async (scenario, ok) => {
    h.scenario(scenario);
    const result = output(await h.bridge(['check', '--agent', 'agy']), ok ? 0 : 1).agents.agy;
    assert.equal(result.ok, ok); return result;
  };
  assert.ok((await check({ no_check_tool: true }, false)).error);
  assert.ok((await check({ last_message: 'wrong token' }, false)).error);
  assert.ok((await check({ check_tool: 'view_file' }, false)).error.includes(M.agyDecisionsMissing));
  assert.ok((await check({ skip_hooks: true }, false)).error.includes(M.agyDecisionsMissing));
  const quota = { command: { name: 'usage', data: { groups: [{ name: 'Gemini', buckets: [
    { name: 'weekly', window: 'weekly', remaining_fraction: 0.1, reset_time: '2026-11-02T00:00:00Z' },
    { name: 'short', window: '5h', remaining_fraction: 0.9, reset_time: '2026-10-28T10:00:00Z' } ] }] } }, response: 'Gemini\tweekly\t1%' };
  assert.equal((await check({ quota }, true)).notes.includes(M.agyQuotaLow), false);
  assert.equal((await check({ quota: { response: 'Gemini 1%' } }, false)).error, M.agyQuotaInvalid);
  h.scenario({ agy_catalog: [] });
  const catalog = moduleCall(h, 'adapters/index.mjs', `console.log(JSON.stringify(x.adapters['agy cli'].catalog(${JSON.stringify(agent())})));`);
  assert.equal(catalog.ok, false); assert.equal(catalog.error, M.agyCatalogInvalid);
});

test('agy 配置校验执行权限、effort 和完整 ID；默认并发共用同一函数', async (t) => {
  const h = sandbox(t); configure(h);
  const cfg = output(await h.bridge(['config'])); assert.equal(cfg.agents_status.agy.max_parallel, 2); assert.equal(cfg.agents_status.codex.max_parallel, 4);
  assert.deepEqual(cfg.agents_status.agy.capabilities.modes, ['discuss', 'review']);
  assert.equal(cfg.agents_status.agy.run_access, null);
  const execution = configure(h, (c) => { c.modules.default.run.complex = [{ agent: 'agy', effort: 'high' }]; });
  failed(await h.bridge(['config']), M.runAccessRequired('agy', 'agy cli'));
  for (const access of ['edit', 'shell']) {
    execution.agents.agy.run_access = access; h.config(execution);
    const configured = output(await h.bridge(['config'])), status = configured.agents_status.agy;
    assert.deepEqual(status.capabilities.modes, ['run', 'discuss', 'review']);
    assert.equal(status.run_access, access); assert.equal(status.capabilities.isolation, 'tools');
    assert.equal(configured.summary.agents.agy.run_access, access);
    const warnedAgents = configured.summary.warnings.filter((w) => w.kind === 'shell_access').map((w) => w.agent);
    assert.deepEqual(warnedAgents, access === 'shell' ? ['agy'] : []);
  }
  for (const access of ['read', null]) {
    execution.agents.agy.run_access = access; h.config(execution);
    failed(await h.bridge(['config']), M.configInvalid('agents.agy.run_access', M.invalid.runAccess));
  }
  configure(h, (c) => { c.modules.default.discuss.complex[0].effort = 'off'; }); failed(await h.bridge(['config']), 'default / minimal / low / medium / high / xhigh / max');
  configure(h, (c) => { c.modules.default.discuss.complex[0].model = 'gemini-3.8-flash-high'; });
  failed(await h.bridge(['config']), M.agyEffortFullId('gemini-3.8-flash-high', 'high', 'gemini-3.8-flash'));
  configure(h); failed(await run(h, ['--model', 'gemini-3.8-flash-high', '--effort', 'low']), M.agyEffortFullId('gemini-3.8-flash-high', 'low', 'gemini-3.8-flash'));
  configure(h, (c) => { c.modules.default.discuss.complex[0].effort = null; }); output(await h.bridge(['config']));
  const limits = moduleCall(h, 'config.mjs', `console.log(JSON.stringify([x.agentMaxParallel({type:'agy cli'}),x.agentMaxParallel({type:'pi cli'}),x.agentMaxParallel({type:'agy cli',max_parallel:7})]));`);
  assert.deepEqual(limits, [2, 4, 7]);
});

test('agy 默认并发准入、排队、status 和看板 channel 共用接线', async (t) => {
  const h = sandbox(t); const c = configure(h); await install(h);
  for (const id of ['agy-one', 'agy-two']) seedRun(h, id, { agent: 'agy', agent_type: 'agy cli', model: agent().model, status: 'running', pid: process.pid, kind: 'discuss' });
  const blocked = await run(h, ['--queue-timeout', '0']); failed(blocked, '2');
  const queued = h.startBridge(taskArgs(h, 'discuss', ['--agent', 'agy', '--queue-timeout', '0.01']));
  assert.equal((await queued.done).code, 2);
  const status = output(await h.bridge(['status', '--run', 'agy-one'])); assert.equal(status.agent_type || status.meta?.agent_type, 'agy cli');
  const data = moduleCall(h, 'board/universe.mjs', `console.log(JSON.stringify(x.agentSlots([{id:'agy',type:'agy cli'}],[])));`);
  assert.equal(data[0].max_parallel, 2);
  assert.ok(read(path.join(ROOT, 'board/web/06-cards.js')).includes("'agy cli': 'Agy CLI'"));
  assert.ok(read(path.join(ROOT, 'board/web/07-uni-side.js')).includes("'agy cli': 'agy'"));
});

test('agy 运行时 install/uninstall/刷新拒绝；取消、超时和异常退出都删启动标记', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  // 挂起的子进程要活到下面取消它为止：取消前的 install、uninstall、status 和刷新共要启动十来次 PowerShell 查进程启动时间
  // （Windows 上每次 1–2 秒，系统更新后 .NET 原生映像还没重建时更慢），合计会超过助手默认的 20 秒，子进程就在取消之前被助手结束了。
  h.scenario({ hold: true }); const child = h.startBridge(taskArgs(h, 'discuss', ['--agent', 'agy']), { timeout: 180000 });
  const meta = await h.running();
  await poll(() => h.calls().some((c) => c.operation === 'run'), 'agy 真运行');
  for (const action of ['install', 'uninstall']) failed(await h.bridge(['agy-guard', action]), 'agy');
  const status = output(await h.bridge(['agy-guard', 'status'])); assert.ok(status.active.length);
  const launcher = path.join(guardDir(h), 'foreman-agy-guard.cmd'), original = read(launcher); write(launcher, 'changed');
  const refresh = output(await run(h), 1); assert.ok(refresh.errors.some((e) => e.includes('agy') && e.includes('运行')));
  write(launcher, original);
  output(await h.bridge(['cancel', '--run', meta.id])); const cancelled = output(await child.done, 1); assert.equal(cancelled.status, 'cancelled');
  h.scenario({ hold: true }); const timeout = output(await run(h, ['--timeout', '0.04']), 1); assert.equal(timeout.status, 'timeout');
  h.scenario({ no_result: true }); assert.equal(output(await run(h), 1).status, 'failed');
  assert.equal(fs.readdirSync(path.join(stateDir(h), 'agy-markers')).filter((f) => f.endsWith('.json')).length, 0);
});

test('agy 等 MCP 服务器连上时不停掉任务：进行中显示在等谁，跑完在 notes 里写明等了多久，判卡死或到时限时写明原因', async (t) => {
  const h = sandboxWithProbe(t), slow = { timeout: 180000 };
  // 执行档不做沙箱检测，直接走到正式那一次；check 走的是检测那一次
  configure(h, (c) => { c.agents.agy.run_access = 'edit'; c.modules.default.run.complex = [{ agent: 'agy', effort: 'high' }]; }); await install(h);
  const exec = (extra = []) => h.bridge(taskArgs(h, 'run', extra), slow);
  const line = (after, names = 'stuck-a, stuck-b') => `I1226 00:27:24.257620      65 mcp_manager.go:1698] MCP: 2 server(s) still connecting${after}${names ? `: ${names}` : ''}`;
  const file = path.join(globalDir(h), 'mcp_config.json'), waiting = M.agyMcpWaiting('stuck-a, stuck-b', file);
  // 老版本的日志行没有时长和名字，也认得出
  for (const [log, message] of [[line(' after 1m0s'), waiting], [line('', null), M.agyMcpWaiting(null, file)]]) {
    h.scenario({ mcp_log: [log] });
    const limited = output(await exec(['--stall', '0.05']), 1);
    assert.equal(limited.status, 'stalled'); assert.ok(limited.errors.includes(message), JSON.stringify(limited.errors));
    assert.ok(!limited.errors.some((e) => e.includes(M.agyNoResult(''))));
  }
  // 日志里的时长数到 5 分钟会从头再数一轮，两轮加起来算：照常跑完，notes 里写明
  h.scenario({ retry_log: [line(' after 4m30s'), line(' after 5m0s'), line(' after 30s')] });
  const late = output(await exec()); assert.equal(late.status, 'done'); assert.deepEqual(late.errors, []);
  assert.ok(late.notes.includes(M.agyMcpWaited('stuck-a, stuck-b', M.duration(330), file)), JSON.stringify(late.notes));
  assert.deepEqual(h.events(late.run_id).filter((e) => e.type === 'agy.mcp_wait').map((e) => e.servers), ['stuck-a, stuck-b']);
});

test('agy 正在等 MCP 服务器连上时，状态、实时查看和详细模式都写在等谁；用户取消的不说成 MCP 的问题', async (t) => {
  const h = sandbox(t), slow = { timeout: 180000 };
  configure(h, (c) => { c.agents.agy.run_access = 'edit'; c.modules.default.run.complex = [{ agent: 'agy', effort: 'high' }]; }); await install(h);
  h.scenario({ mcp_log: ['I1226 00:27:24.257620      65 mcp_manager.go:1698] MCP: 1 server(s) still connecting after 30s: stuck-a'] });
  const child = h.startBridge(taskArgs(h, 'run'), slow), meta = await h.running(), step = D.stepAgyMcpWait('stuck-a');
  await poll(() => h.events(meta.id).some((e) => e.type === 'agy.mcp_wait'), '等 MCP 的事件', 120000);
  assert.equal(output(await h.bridge(['status', '--run', meta.id], slow)).activity.step, step);
  output(await h.bridge(['cancel', '--run', meta.id], slow));
  const r = output(await child.done, 1);
  assert.equal(r.status, 'cancelled'); assert.ok(!r.errors.some((e) => e.includes('stuck-a')), JSON.stringify(r.errors));
  for (const extra of [[], ['--verbose']]) { const shown = await h.bridge(['watch', '--run', meta.id, ...extra], slow); assert.ok(shown.stdout.includes(step), shown.stdout); }
});

test('agy 沙箱检测卡在等 MCP 服务器：时限用完时写明原因，还有时间时按没测成继续，都不写缓存', (t) => {
  const h = sandboxWithProbe(t); configure(h); fs.mkdirSync(guardWorkspace(h), { recursive: true });
  const result = moduleCall(h, 'adapters/agy-setup.mjs', `const now=Date.now;let late=0;const probe=(after)=>x.probeSandbox({cwd:${JSON.stringify(h.cwd)},version:'mcp',deadline:now()+100000,
run:async()=>{late=after;Date.now=()=>now()+late;return {status:'timeout',tools:[],errors:['synthetic mcp wait'],errorCode:'AGY_MCP_WAITING'}}});
const early=await probe(0);let expired;try{await probe(1e9)}catch(e){expired={code:e.code,message:e.message}}finally{Date.now=now}
console.log(JSON.stringify({available:early.available,host:early.results.network,expired}))`);
  assert.equal(result.available, false); assert.equal(fs.existsSync(path.join(stateDir(h), 'agy-sandbox.json')), false);
  // 测试机连不上外网时检测根本不会启动，只能核对到这里
  if (result.host !== 'host_offline') assert.deepEqual(result.expired, { code: 'ETIMEDOUT', message: 'synthetic mcp wait' });
});

test('agy 工具运行时不判卡死，空转会卡死，进程信号后清理标记', async (t) => {
  const h = sandboxWithProbe(t); configure(h); await install(h);
  h.scenario({ steps: [{ tool: { name: 'run_command', args: { CommandLine: 'synthetic long command' } }, before: [{ delay_ms: 1500 }] }] });
  assert.equal(output(await run(h, ['--stall', '0.001'])).status, 'done');
  h.scenario({ steps: [{ delay_ms: 1500 }] }); assert.equal(output(await run(h, ['--stall', '0.001']), 1).status, 'stalled');
  const before = h.calls().filter((c) => c.operation === 'run').length;
  // 挂起的子进程同样要活到本测试自己结束它，不能让助手默认的 20 秒先到。
  h.scenario({ hold: true }); const child = h.startBridge(taskArgs(h, 'discuss', ['--agent', 'agy']), { timeout: 180000 });
  await poll(() => h.calls().filter((c) => c.operation === 'run').length > before, '启动标记');
  // Windows 的强制终止不能运行 JS 收尾；由前面的 cancel 测试验证可捕获的结束路径。
  if (process.platform !== 'win32') { child.child.kill('SIGTERM'); output(await child.done, 1); }
  else { const meta = await h.running(); output(await h.bridge(['cancel', '--run', meta.id])); output(await child.done, 1); }
  assert.equal(fs.readdirSync(path.join(stateDir(h), 'agy-markers')).filter((f) => f.endsWith('.json')).length, 0);
});

test('agy 状态以 result 为准：无效模型、累计用量忽略、空回复、会话丢失和额度错误', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  h.scenario({ invalid_model: true }); const invalid = output(await run(h), 1); assert.equal(invalid.status, 'failed'); assert.equal(invalid.usage, null); assert.ok(invalid.errors.some((e) => e.includes('invalid model')));
  h.scenario({ no_completed: true }); const noUsage = output(await run(h)); assert.equal(noUsage.usage, null); assert.equal(noUsage.usage_scope, null);
  h.scenario({ result_status: 'ERROR', result_error: 'RESOURCE_EXHAUSTED quota', last_message: '' }); assert.equal(output(await run(h), 1).status, 'quota_exhausted');
  // 实测：模型已经交回完整回复之后 agy 才报 400，回复照常采用，错误记进 notes。
  h.scenario({ result_status: 'ERROR', result_error: 'INVALID_ARGUMENT (code 400): Request contains an invalid argument.', exit_code: 1 });
  const late = output(await run(h)); assert.equal(late.status, 'done');
  assert.ok(late.notes.includes(M.agyErrorAfterReply('INVALID_ARGUMENT (code 400): Request contains an invalid argument.')));
  h.scenario({ last_message: '', denied_actions: ['permission denied'] }); assert.ok(output(await run(h), 1).errors.includes(M.agyUncaughtDenial));
  h.scenario({}); const first = output(await run(h));
  h.scenario({ conversation_id: 'different-conversation' }); const mismatch = output(await h.bridge(['resume', '--run', first.run_id, '--level', 'complex', '--brief', '-']), 1);
  assert.equal(mismatch.status, 'failed'); assert.ok(mismatch.errors.some((e) => e.includes('different-conversation')));
  h.scenario({ no_init: true, no_reply: true, steps: [{ event: { event: 'result', result: { conversation_id: 'synthetic-decode-error', status: 'ERROR', response: '',
    error: 'failed to decode stream input: synthetic malformed request', usage: { input_tokens: 9999 } } } }] });
  const decode = output(await run(h), 1); assert.equal(decode.status, 'failed'); assert.equal(decode.usage, null); assert.equal(decode.session_id, 'synthetic-decode-error');
  assert.ok(decode.errors.some((e) => e.includes('failed to decode stream input')));
});

test('agy 直接调用守卫只放行管理查询，提示参数、裸调用和绝对路径均拦下', async (t) => {
  const h = sandbox(t);
  for (const command of ['agy models', 'agy agents', 'agy changelog', 'agy help', 'agy --version', 'agy models --help']) assert.equal((await h.hook('guard-direct-calls.mjs', { tool_input: { command } })).code, 0, command);
  for (const command of ['agy', 'agy -p hi', 'agy -p=hi', 'agy --print hi', 'agy --prompt=hi', 'agy -i file', 'agy --input-format stream-json',
    'agy models -p hi', 'agy help --prompt=hi', 'agy --version -p hi', 'agy models -- hi', '& "C:\\fake\\agy.exe" -p hi'])
    assert.equal((await h.hook('guard-direct-calls.mjs', { tool_input: { command } })).code, 2, command);
});

test('agy 在模型端断流后自己重试：日志里的重试行变成重试事件，结果注明重试了几次', async (t) => {
  const h = sandbox(t); configure(h); await install(h);
  const at = (n, error, wait) => `I1030 13:48:54.498240     470 run.go:301] Run: attempt ${n} failed (${error}), retrying in ${wait}`;
  h.scenario({ retry_log: [at(1, 'stream reading error: unexpected EOF', '4s'), 'I1030 13:50:00.000000 470 other.go:1] unrelated',
    at(2, 'stream reading error: unexpected EOF', '5.838801607s'), at(3, 'RESOURCE_EXHAUSTED: 429', '1500ms'), at(4, 'odd failure', '2s')] });
  const r = output(await run(h));
  assert.equal(r.status, 'done');
  const retries = h.events(r.run_id).filter((e) => e.type === 'api.retry');
  assert.deepEqual(retries.map((e) => [e.reason, e.wait_s, e.attempt]),
    [['network', 4, 1], ['network', 6, 2], ['rate_limit', 2, 3], ['odd failure', 2, 4]]);
  assert.ok(r.notes.includes(M.agyRetried(4, 'odd failure')));
});
