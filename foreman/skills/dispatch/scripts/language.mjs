// 只读语言设置，钩子和看板查询时也不会触发配置迁移。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// models.md 默认标题的第一行，和 messages.mjs 里 modelNotes.header 的第一行一致（tests/language.test.mjs 核对）。
// 不导入 messages.mjs：拦截钩子每条命令都要解析语言，导入整张文案表会让每次多花十几毫秒。
export const MODEL_NOTES_TITLES = { 'zh-Hans': '# 各模型的特长和短处', en: '# Model strengths and weaknesses' };

// 相对路径按当前目录转成绝对路径：看板服务等子进程的工作目录不同，传过去的必须是同一个文件。
export const userConfigFile = (env = process.env) => (env.FOREMAN_CONFIG || env.CODEX_BRIDGE_CONFIG) ? path.resolve(env.FOREMAN_CONFIG || env.CODEX_BRIDGE_CONFIG)
  : path.join(env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'] || os.homedir(), '.claude', 'foreman', 'config.json');

const locales = fileURLToPath(new URL('../../../locales/', import.meta.url));
export const instructionsDir = (locale) => path.join(locales, locale);

// 中文的各种写法都归到 zh-Hans，包括 1.4 及更早版本写进配置的 zh-CN。
export function normalizeLanguage(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim().toLowerCase().replaceAll('_', '-');
  if (name === 'auto') return 'auto';
  if (name === 'english' || /^en(?:-[a-z0-9]{2,8})*$/.test(name)) return 'en';
  if (['chinese', '中文', '简体中文'].includes(name) || /^zh(?:-[a-z0-9]{2,8})*$/.test(name)) return 'zh-Hans';
  return null;
}

function systemLanguage(value) {
  const tag = value?.trim();
  if (!tag || /^(?:c|posix)(?:[.@].*)?$/i.test(tag)) return null;
  const primary = /^([a-z]{2,8})(?:[._@-]|$)/i.exec(tag)?.[1].toLowerCase();
  return primary === 'zh' ? 'zh-Hans' : primary ? 'en' : null;
}

export function resolveLanguage({ env = process.env, configFile = userConfigFile(env) } = {}) {
  let config;
  try { config = JSON.parse(fs.readFileSync(configFile, 'utf8').replace(/^\uFEFF/, '')); } catch { /* 配置错误由 config / check 报 */ }
  const isConfig = config !== null && typeof config === 'object' && !Array.isArray(config);
  const hasSetting = isConfig && Object.hasOwn(config, 'language');
  const normalized = hasSetting ? normalizeLanguage(config.language) : null;
  const setting = hasSetting ? normalized ?? 'auto' : null, invalid = hasSetting && normalized === null;
  const result = (locale, source, detail = null) => ({ setting, language: locale === 'zh-Hans' ? 'zh' : 'en', locale, source, detail, invalid });

  for (const key of ['FOREMAN_LANG', 'CODEX_BRIDGE_LANG']) {
    const value = normalizeLanguage(env[key]);
    if (value === 'en' || value === 'zh-Hans') return result(value, 'env', key);
  }
  if (setting === 'en' || setting === 'zh-Hans') return result(setting, 'config', configFile);
  if (isConfig && !hasSetting) {
    const file = path.join(path.dirname(configFile), 'models.md');
    let header;
    try { header = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((line) => line.trim()).find(Boolean); } catch { /* 未写模型笔记 */ }
    if (header === MODEL_NOTES_TITLES['zh-Hans']) return result('zh-Hans', 'models', file);
    if (header === MODEL_NOTES_TITLES.en) return result('en', 'models', file);
  }
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'LANG']) {
    const locale = systemLanguage(env[key]);
    if (locale) return result(locale, 'system', `${key}=${env[key].trim()}`);
  }
  try {
    const tag = Intl.DateTimeFormat().resolvedOptions().locale, locale = systemLanguage(tag);
    if (locale) return result(locale, 'system', `Intl ${tag}`);
  } catch { /* 系统区域不可用时用默认语言 */ }
  return result('en', 'default');
}
