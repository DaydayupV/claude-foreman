// 旧插件和旧命令的检测供 check、会话提醒和改名命令共用。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OLD_PLUGIN = 'foreman-en@claude-foreman';
// 只认命名空间开头的 foreman-en:（/foreman-en:run、foreman-en:dispatch），不碰 http://foreman-en:8080、/my-foreman-en:run 这类别的内容。
const OLD_NAME = /(?<![\w.-])foreman-en:(?=[a-z])/g;
const hasOldName = (line) => line.search(OLD_NAME) >= 0;

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

// 用户级和（有 cwd 时）项目级、本地的 Claude Code 设置里，旧包还标着启用就算。
export function legacyPluginEnabled(cwd = null) {
  const files = [path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json')];
  if (cwd) files.push(path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'));
  return files.some((file) => readJson(file)?.enabledPlugins?.[OLD_PLUGIN] === true);
}

// 和读取端一样：新文件名不存在时读改名前的旧文件。
const pick = (file, legacy) => (fs.existsSync(file) || !fs.existsSync(legacy) ? file : legacy);

export function findLegacyCommands(configFile, cwd) {
  const dir = path.dirname(configFile);
  const userPrefs = pick(path.join(dir, 'preferences.md'), path.join(os.homedir(), '.claude', 'codex-bridge.md'));
  const projectPrefs = pick(path.join(cwd, '.claude', 'foreman.md'), path.join(cwd, '.claude', 'codex-bridge.md'));
  return [userPrefs, path.join(dir, 'models.md'), projectPrefs].flatMap((file) => {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
    const lines = text.split(/\r\n|\n|\r/).flatMap((line, i) => hasOldName(line) ? [i + 1] : []);
    return lines.length ? [{ file, lines, text }] : [];
  });
}

export const replaceLegacyCommands = (text) => text.replace(OLD_NAME, 'foreman:');
