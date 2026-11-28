import path from 'node:path';

export const AGENT_DIRS = ['.agents', '.agent', '_agents', '_agent'];

export function protectedSegment(parts, protectedDirs) {
  const names = Array.isArray(protectedDirs) ? new Set(protectedDirs) : protectedDirs;
  let inAgentSkills = false;
  for (const [index, part] of parts.entries()) {
    const name = part.toLowerCase();
    if (names.has(name)) return part;
    if (!AGENT_DIRS.includes(name)) continue;
    if (inAgentSkills || parts[index + 1]?.toLowerCase() !== 'skills' || index + 2 >= parts.length) return part;
    inAgentSkills = true;
  }
  return null;
}

// scope 可以覆盖下级文件，只按派出时填写的路径检查，不跟随链接。
export function scopeProtection(cwd, scopes, protectedDirs) {
  const hits = [];
  for (const scope of scopes) {
    const relative = path.relative(cwd, path.resolve(cwd, scope.replace(/\\/g, '/')));
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;
    const segment = protectedSegment([...relative.split(path.sep), 'file'], protectedDirs);
    if (segment !== null) hits.push({ scope, segment });
  }
  return hits;
}
