import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const agentPathCases = [
  ['.agents/skills/x/SKILL.md', null],
  ['.agents/skills/x/references/y.md', null],
  ['sub/.agents/skills/x/SKILL.md', null],
  ['.AGENTS/SKILLS/x/SKILL.md', null],
  ['_agent/skills/x/scripts/a.py', null],
  ['.agents', '.agents'],
  ['.agents/hooks.json', '.agents'],
  ['.agents/mcp_config.json', '.agents'],
  ['.agents/plugins/p/hooks.json', '.agents'],
  ['.agents/skills.json', '.agents'],
  ['.agents/notes.md', '.agents'],
  ['_agent/hooks.json', '_agent'],
  ['.agents/skills', '.agents'],
  ['.agents/rules/a.md', '.agents'],
  ['.agents/workflows/a.md', '.agents'],
  ['.agents/skills/x/.agents/hooks.json', '.agents'],
  ['.agents/skills/x/.Agent/skills/y/SKILL.md', '.Agent'],
  ['.agents/skills/x/.git/config', '.git'],
  ['.git/.agents/skills/x', '.git'],
  ['.claude/skills/x/SKILL.md', '.claude'],
];

export function agentShortName(h) {
  fs.mkdirSync(path.join(h.cwd, '.agents'));
  const r = spawnSync('cmd.exe', ['/d', '/c', 'for %I in (.agents) do @echo %~snxI'], {
    cwd: h.cwd, env: h.env, encoding: 'utf8', windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr || r.error?.message);
  const name = r.stdout.trim();
  return name.includes('~') ? name : null;
}

export function agentConfigLinks(h, t) {
  const skill = '.agents/skills/x';
  const linked = `${skill}/hook-data/h.json`, allowed = `${skill}/SKILL.md`, future = `${skill}/future/h.json`;
  const target = h.write(linked, '{}');
  const outside = 'ordinary-data/child.txt', outsideAlias = `${skill}/ordinary-alias/child.txt`;
  h.write(allowed, 'synthetic skill');
  const windows = process.platform === 'win32', type = windows ? 'junction' : 'dir';
  const alias = path.join(h.cwd, skill, 'hook-alias'), plugins = path.join(h.cwd, '.agents/plugins');
  fs.symlinkSync(path.dirname(target), alias, type);
  fs.symlinkSync(path.dirname(h.write(outside, 'synthetic')), path.dirname(path.join(h.cwd, outsideAlias)), type);
  fs.mkdirSync(plugins);
  try { fs.symlinkSync(path.join(alias, 'h.json'), path.join(h.cwd, '.agents/hooks.json'), 'file'); }
  catch (error) {
    if (!windows || error.code !== 'EPERM') throw error;
    t.diagnostic('Windows 缺少文件符号链接权限（EPERM），用目录 junction 验证');
    fs.symlinkSync(alias, path.join(plugins, 'p'), type);
  }
  fs.symlinkSync(path.dirname(path.join(h.cwd, future)), path.join(plugins, 'future'), type);
  return { blocked: [linked, future], allowed, outside, outsideAlias };
}

export function fillAgentConfig(h) {
  const dir = path.join(h.cwd, '.agents', 'config');
  fs.mkdirSync(dir);
  for (let i = 0; i < 5001; i++) fs.writeFileSync(path.join(dir, String(i)), '');
}
