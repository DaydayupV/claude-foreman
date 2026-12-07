// 通过一次性管道把 Windows SSH 的只读 Codex 任务交给同一用户的桌面会话。
import net from 'node:net';
import tls from 'node:tls';
import path from 'node:path';
import readline from 'node:readline';
import { createHash, randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PENDING_LIMIT = 8;
const HANDSHAKE_TIMEOUT_MS = 5000;
const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const FRAME_DEADLINE_MS = 30000;
const CONNECT_DEADLINE_MS = 25000;

const self = fileURLToPath(import.meta.url);
const ps = path.join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const quote = (s) => "'" + s.replaceAll("'", "''") + "'";
const encoded = (s) => Buffer.from(s, 'utf16le').toString('base64');
const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-EncodedCommand',
  encoded("$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; " + script)];
const execFileAsync = promisify(execFile);

const taskName = (id) => 'ClaudeForeman-ReadOnly-' + id;
function powershell(script, input) {
  return spawnSync(ps, psArgs(script), { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
}

// 任务定义和进程参数里的会话密钥受当前用户的 DPAPI 保护。
function userKey(operation, input) {
  const script = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${operation}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))`;
  const r = powershell(script, input);
  if (r.status !== 0 || !r.stdout.trim()) throw new Error('Windows could not protect or recover the desktop session key');
  return r.stdout.trim();
}
const tlsOptions = { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: 'PSK-AES256-GCM-SHA384' };
function removeTask(id) {
  powershell('Unregister-ScheduledTask -Confirm:$false -ErrorAction SilentlyContinue -TaskName ' + quote(taskName(id)));
}

function startTask(id, token, command, line) {
  // 计划任务预先锁定可执行文件和请求的原始字节，管道不能改写两者。
  const commandB64 = Buffer.from(JSON.stringify(command)).toString('base64');
  const launch = '& ' + [process.execPath, self, '--worker', id, token, commandB64, requestDigest(line)].map(quote).join(' ') +
    "; Unregister-ScheduledTask -Confirm:$false -ErrorAction SilentlyContinue -TaskName " + quote(taskName(id));
  const r = powershell([
    // 客户端被强杀时任务会留下：清掉登记超过 10 分钟、已不在运行的旧任务（没有时间戳的也算旧）。
    '$cut = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - 600',
    "try { Get-ScheduledTask -TaskName 'ClaudeForeman-ReadOnly-*' | Where-Object { $_.State -eq 'Ready' -and [long]$_.Description -lt $cut } | Unregister-ScheduledTask -Confirm:$false } catch {}",
    '$u = [Security.Principal.WindowsIdentity]::GetCurrent().Name',
    '$principal = New-ScheduledTaskPrincipal -UserId $u -LogonType Interactive -RunLevel Limited',
    '$action = New-ScheduledTaskAction -Execute ' + quote(ps) + ' -Argument ' +
      quote('-WindowStyle Hidden -NoProfile -NonInteractive -EncodedCommand ' + encoded(launch)),
    // 过去的一次性触发器只提供过期时间，让系统也能清理未启动的任务。
    '$now = Get-Date',
    '$trigger = New-ScheduledTaskTrigger -Once -At $now.AddMinutes(-1)',
    "$trigger.EndBoundary = $now.AddMinutes(15).ToString('s')",
    '$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -DeleteExpiredTaskAfter ([TimeSpan]::Zero)',
    '$name = ' + quote(taskName(id)),
    'Register-ScheduledTask -Description ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) -TaskName $name -Action $action -Principal $principal -Settings $settings -Trigger $trigger | Out-Null',
    'Start-ScheduledTask -TaskName $name',
  ].join('; '));
  if (r.error || r.status !== 0) throw new Error(r.error?.message || r.stderr.trim() || 'Unable to start the desktop task');
}


const pipeRoot = '\\\\.\\pipe\\';
const pipe = (id) => pipeRoot + taskName(id);
const frame = (socket, value) => socket.write(JSON.stringify(value) + '\n');
const relayTimeout = 'Desktop relay timed out before the worker answered';

async function assertPipeOwner(id, signal) {
  // 建立 TLS 连接前，拒绝所有者不是当前用户的同名管道。
  const script = [
    `$acl = [IO.Directory]::GetAccessControl(${quote(pipe(id))}, [Security.AccessControl.AccessControlSections]::Owner)`,
    '$sid = $acl.GetOwner([Security.Principal.SecurityIdentifier])',
    '$sid.Equals([Security.Principal.WindowsIdentity]::GetCurrent().User)',
  ].join('; ');
  const { stdout } = await execFileAsync(ps, psArgs(script), { windowsHide: true, signal });
  if (stdout.trim() !== 'True') throw new Error('Desktop relay pipe is owned by another account');
}

export function requestDigest(line) {
  return createHash('sha256').update(line).digest('hex');
}

const execFlags = new Set(['--json', '--skip-git-repo-check', '--ephemeral', '--uncommitted']);
const execValueFlags = new Set(['-m', '-C', '--output-schema', '-o', '--add-dir', '--base', '--commit', '--title']);
const execConfig = /^(?:model_reasoning_effort="[a-z]+"|approval_policy="[a-z-]+"|web_search="(?:live|cached|disabled)")$/;
const windowsSandboxConfig = /^windows\.sandbox="(?:unelevated|elevated)"$/;
const readonlyConfig = 'sandbox_mode="read-only"';

export function assertReadonly(args) {
  const invalid = new Error('Expected a Foreman read-only Codex invocation');
  const [mode, subcommand] = args;
  if (mode !== 'sandbox' && mode !== 'exec') throw invalid;
  let readonly = 0;
  // 只接受 Foreman 构造的参数，沙箱里的命令从第一个 -- 之后开始。
  if (mode === 'sandbox') {
    let i = 1;
    for (; i < args.length && args[i] !== '--'; i += 2) {
      if (args[i] !== '-c') throw invalid;
      const value = args[i + 1];
      if (value === readonlyConfig) readonly++;
      else if (!windowsSandboxConfig.test(value)) throw invalid;
    }
    if (args[i] !== '--' || readonly !== 1) throw invalid;
    return;
  }
  const resume = subcommand === 'resume';
  let session = false;
  for (let i = resume || subcommand === 'review' ? 2 : 1; i < args.length; i++) {
    const arg = args[i];
    if (execFlags.has(arg) || (arg === '-' && i === args.length - 1)) continue;
    if (resume && !session && /^[A-Za-z0-9_-]+$/.test(arg) && !arg.startsWith('-')) {
      session = true;
      continue;
    }
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = equals < 0 ? arg : arg.slice(0, equals);
    if (flag === '-c' || flag === '--config') {
      const value = equals < 0 ? args[++i] : arg.slice(equals + 1);
      if (value === readonlyConfig) readonly++;
      else if (!execConfig.test(value)) throw invalid;
    } else if (execValueFlags.has(flag)) {
      const value = equals < 0 ? args[++i] : arg.slice(equals + 1);
      if (value === undefined || (flag !== '--title' && value.startsWith('-'))) throw invalid;
    } else {
      throw invalid;
    }
  }
  if (readonly !== 1) throw invalid;
}

export function readFrame(socket, { maxBytes, deadlineMs }) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    // 按字节限制首帧，持续发送也不能延长读取期限。
    const timer = setTimeout(() => fail(new Error('Desktop relay request was not received in time')), deadlineMs);
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', fail);
      socket.off('close', onClose);
    };
    const fail = (error) => {
      cleanup();
      socket.destroy();
      reject(error);
    };
    const onClose = () => fail(new Error('Desktop relay closed before sending a request'));
    const onData = (chunk) => {
      const end = chunk.indexOf(10);
      bytes += end < 0 ? chunk.length : end;
      if (bytes > maxBytes) return fail(new Error('Desktop relay request is too large'));
      if (end < 0) {
        chunks.push(chunk);
        return;
      }
      if (end !== chunk.length - 1) return fail(new Error('Unexpected data after the desktop relay request'));
      chunks.push(chunk.subarray(0, end));
      socket.pause();
      cleanup();
      resolve(Buffer.concat(chunks, bytes));
    };
    socket.once('close', onClose);
    socket.once('error', fail);
    socket.on('data', onData);
  });
}

export async function readRequest(socket, digest) {
  const line = await readFrame(socket, { maxBytes: MAX_FRAME_BYTES, deadlineMs: FRAME_DEADLINE_MS });
  const expected = Buffer.from(digest, 'hex');
  const actual = Buffer.from(requestDigest(line), 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new Error('Desktop relay request does not match the scheduled job');
  }
  const request = JSON.parse(line.toString('utf8'));
  assertReadonly(request.args);
  return request;
}

// SSH 一侧的环境覆盖桌面会话的同名变量；Windows 变量名不分大小写。
export function buildWorkerEnv(workerEnv, clientEnv = {}) {
  const merged = { ...workerEnv };
  const byUpper = new Map(Object.keys(merged).map((k) => [k.toUpperCase(), k]));
  for (const [k, v] of Object.entries(clientEnv)) {
    const existing = byUpper.get(k.toUpperCase());
    if (existing && existing !== k) delete merged[existing];
    merged[k] = v;
    byUpper.set(k.toUpperCase(), k);
  }
  return merged;
}

export function acceptWorker(id, key, digest) {
  const server = tls.createServer({ ...tlsOptions, handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
    pskCallback: (_socket, identity) => identity === id ? key : null });
  return new Promise((resolve, reject) => {
    const pending = new Map();
    // 握手超时事件不保证关闭连接，由 worker 限制未认证连接的数量和寿命。
    const forget = (raw) => {
      clearTimeout(pending.get(raw));
      pending.delete(raw);
    };
    const finish = () => {
      clearTimeout(timer);
      for (const raw of pending.keys()) {
        forget(raw);
        raw.destroy();
      }
      server.close();
    };
    const fail = (error) => { finish(); reject(error); };
    const timer = setTimeout(() => fail(new Error(relayTimeout)), CONNECT_DEADLINE_MS);
    server.on('connection', (raw) => {
      if (pending.size >= PENDING_LIMIT) {
        raw.destroy();
        return;
      }
      pending.set(raw, setTimeout(() => raw.destroy(), HANDSHAKE_TIMEOUT_MS));
      raw.once('close', () => forget(raw));
    });
    server.on('tlsClientError', (_error, socket) => socket.destroy());
    server.on('secureConnection', async (socket) => {
      const raw = socket._parent;
      if (!pending.has(raw) || raw.destroyed) {
        socket.destroy();
        return;
      }
      clearTimeout(pending.get(raw));
      socket.on('error', () => {});
      try {
        // TLS 通过后仍占一个待处理名额，直到请求与计划任务匹配。
        const request = await readRequest(socket, digest);
        if (!pending.has(raw) || socket.destroyed) return;
        forget(raw);
        finish();
        resolve({ socket, request });
      } catch {
        socket.destroy();
      }
    });
    server.on('error', (error) => fail(new Error(`Unable to listen on the desktop relay pipe: ${error.message}`)));
    server.listen(pipe(id));
  });
}

async function worker(id, token, commandB64, digest) {
  if (!/^[\da-f-]{36}$/.test(id)) throw new Error('Invalid job id');
  const key = Buffer.from(userKey('Unprotect', token), 'base64');
  const command = JSON.parse(Buffer.from(commandB64, 'base64').toString('utf8'));
  const { socket, request: { args, cwd, env, stdin } } = await acceptWorker(id, key, digest);
  socket.on('data', () => socket.destroy(new Error('Unexpected data after the desktop relay request')));
  const child = spawn(command.file, [...command.pre, ...args], { cwd, env: buildWorkerEnv(process.env, env), windowsHide: true });
  const stop = () => {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      spawnSync('taskkill.exe', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
    }
  };
  socket.on('error', stop);
  socket.once('close', stop);
  socket.resume();
  child.stdin.on('error', () => {});
  child.stdin.end(Buffer.from(stdin, 'base64'));
  async function forward(stream, channel) {
    for await (const chunk of stream) {
      if (socket.destroyed) return;
      if (!frame(socket, { [channel]: chunk.toString('base64') })) await once(socket, 'drain');
    }
  }
  try {
    const [[code]] = await Promise.all([once(child, 'close'), forward(child.stdout, 'stdout'), forward(child.stderr, 'stderr')]);
    socket.end(JSON.stringify({ code: code ?? 1 }) + '\n');
  } catch (e) {
    stop();
    if (!socket.destroyed) socket.end(JSON.stringify({ error: e.message }) + '\n');
  }
}

async function readPipeNames(signal) {
  signal.throwIfAborted();
  let abort;
  const aborted = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  // 目录枚举本身不支持 signal，让等待也受接入期限约束。
  try {
    return await Promise.race([readdir(pipeRoot), aborted]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

async function connectWorker(id, key) {
  const controller = new AbortController();
  const { signal } = controller;
  let found = false;
  let socket;
  // 查找、核验 SID、连接和 TLS 握手共用一个绝对期限。
  const timer = setTimeout(() => {
    controller.abort(new Error(found ? relayTimeout : 'No logged-in Windows desktop worker is available'));
    socket?.destroy();
  }, CONNECT_DEADLINE_MS);
  try {
    while (!(await readPipeNames(signal)).includes(taskName(id))) await delay(100, undefined, { signal });
    signal.throwIfAborted();
    found = true;
    await assertPipeOwner(id, signal);
    signal.throwIfAborted();
    for (;;) {
      socket = net.connect(pipe(id));
      try { await once(socket, 'connect', { signal }); break; }
      catch (error) {
        socket.destroy();
        if (error.code !== 'ENOENT' && error.code !== 'EBUSY') throw error;
        await delay(100, undefined, { signal });
      }
    }
    // PSK 握手完成后才发送环境变量和输入。
    socket = tls.connect({ ...tlsOptions, socket, rejectUnauthorized: false,
      pskCallback: () => ({ identity: id, psk: key }) });
    try { await once(socket, 'secureConnect', { signal }); }
    catch { throw new Error('Desktop worker failed TLS authentication (another process may hold the pipe name)'); }
    return socket;
  } catch (error) {
    socket?.destroy();
    throw signal.aborted ? signal.reason : error;
  } finally {
    clearTimeout(timer);
  }
}

async function client(command, args) {
  assertReadonly(args);
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const id = randomUUID(), key = randomBytes(32);
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(SSH_|SESSIONNAME$)/i.test(key)) delete env[key];
  }
  const line = JSON.stringify({ args, cwd: process.cwd(), env, stdin: Buffer.concat(chunks).toString('base64') });
  // 超限请求不登记任务，也不发送到桌面会话。
  if (Buffer.byteLength(line) > MAX_FRAME_BYTES) throw new Error('Desktop relay request is too large');
  let socket;
  try {
    startTask(id, userKey('Protect', key.toString('base64')), command, line);
    socket = await connectWorker(id, key);
    socket.write(line + '\n');
    for await (const line of readline.createInterface({ input: socket, crlfDelay: Infinity })) {
      const message = JSON.parse(line);
      if (message.error) throw new Error(message.error);
      else if (Number.isInteger(message.code)) return message.code;
      else {
        const channel = Object.hasOwn(message, 'stdout') ? 'stdout' : 'stderr';
        if (!process[channel].write(Buffer.from(message[channel], 'base64'))) await once(process[channel], 'drain');
      }
    }
    throw new Error('Desktop worker closed before reporting an exit code');
  } finally {
    socket?.destroy();
    removeTask(id);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  const [, , mode, ...args] = process.argv;
  try {
    if (mode === '--worker') await worker(...args);
    else process.exitCode = await client(JSON.parse(mode), args);
  } catch (e) {
    console.error('Foreman read-only desktop worker:', e.message);
    process.exitCode = 1;
  }
}
