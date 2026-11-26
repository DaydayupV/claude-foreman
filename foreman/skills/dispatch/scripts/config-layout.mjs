export function formatConfigText(obj) {
  const render = (value, depth, modules = false) => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    const array = Array.isArray(value), entries = Object.entries(value);
    if (!entries.length) return array ? '[]' : '{}';
    // 只在顶层 modules 里把原始值对象收成一行，数组仍让每个元素各占一行。
    if (modules && !array && entries.every(([, item]) => item === null || typeof item !== 'object')) {
      return `{ ${entries.map(([key, item]) => `${JSON.stringify(key)}: ${JSON.stringify(item)}`).join(', ')} }`;
    }
    const indent = '  '.repeat(depth);
    const rows = array ? value.map((item) => render(item, depth + 1, modules))
      : entries.map(([key, item]) => `${JSON.stringify(key)}: ${render(item, depth + 1, modules || depth === 0 && key === 'modules')}`);
    return `${array ? '[' : '{'}\n${rows.map((row) => `${indent}  ${row}`).join(',\n')}\n${indent}${array ? ']' : '}'}`;
  };
  return render(JSON.parse(JSON.stringify(obj)), 0) + '\n';
}

export function isOneLine(text) {
  const clean = text.replace(/^\uFEFF/, '');
  try { return formatConfigText(JSON.parse(clean)) === clean.replace(/\r\n?/g, '\n'); }
  catch { return null; }
}

// 原文已通过 JSON.parse。只定位顶层 language 的值，保留其他文本（含缩进、换行和 BOM）。
export function setLanguageText(text, setting) {
  const value = JSON.stringify(setting);
  let depth = 0, first, start, range;
  for (const match of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:\s*)?|[{}\[\],]/g)) {
    const [token, key, colon] = match;
    if (depth === 1 && colon) {
      first ??= match;
      if (JSON.parse(key) === 'language') start = match.index + token.length;
    } else if (depth === 1 && start !== undefined && (token === ',' || token === '}')) {
      range = [start, start + text.slice(start, match.index).trimEnd().length];
      start = undefined;
    }
    if (token === '{' || token === '[') depth++;
    if (token === '}' || token === ']') depth--;
  }
  if (range) return text.slice(0, range[0]) + value + text.slice(range[1]);
  const open = text.indexOf('{') + 1;
  const entry = `"language"${first?.[2] ?? ': '}${value}`;
  if (!first) return text.slice(0, open) + entry + text.slice(open);
  const padding = text.slice(open, first.index);
  return text.slice(0, first.index) + entry + ',' + padding + text.slice(first.index);
}
