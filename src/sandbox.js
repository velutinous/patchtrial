'use strict';
// Constrained execution of untrusted candidate code.
//
// "process" isolation: a fresh exported tree, a scrubbed environment (no host
// secrets, no tokens), a private HOME and TMPDIR, its own process group that
// is killed on timeout or cancellation, capped output, and kernel rlimits via
// prlimit(1) where available. This is NOT a security boundary against a
// determined attacker: the code still runs as your user with network access.
//
// "docker" isolation: the same, inside a container with no network for checks,
// dropped capabilities, no-new-privileges, a read-only root, memory, CPU and
// PID limits. See docs/security-model.md for what each mode does and does not
// protect against.

const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const os = require('node:os');

const KILL_GRACE_MS = 2000;

let prlimitPath; // cached lookup
function hasPrlimit() {
  if (prlimitPath === undefined) {
    if (process.platform !== 'linux') prlimitPath = null;
    else {
      const r = spawnSync('sh', ['-c', 'command -v prlimit'], { encoding: 'utf8' });
      prlimitPath = r.status === 0 ? r.stdout.trim() : null;
    }
  }
  return prlimitPath;
}

function dockerAvailable() {
  const r = spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], { encoding: 'utf8', timeout: 15000 });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Find an executable the way execvp would, so a missing program is reported as such. */
function resolveExecutable(name, cwd, envPath) {
  const fs = require('node:fs');
  const path = require('node:path');
  const ok = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };
  if (name.includes('/')) return ok(path.resolve(cwd, name)) ? path.resolve(cwd, name) : null;
  for (const dir of String(envPath || '').split(path.delimiter)) {
    if (dir && ok(path.join(dir, name))) return path.join(dir, name);
  }
  return null;
}

/** Environment for candidate processes: built from scratch, never inherited wholesale. */
function buildEnv({ home, tmp, pass = [], set = {}, extra = {} }) {
  const env = {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: home,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    CI: 'true',
    TZ: 'UTC',
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    NODE_ENV: 'test',
    npm_config_cache: `${home}/.npm-cache`,
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
    PATCHTRIAL: '1',
  };
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH;
  for (const name of pass) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  Object.assign(env, set, extra);
  return env;
}

class OutputBuffer {
  constructor(max) { this.max = max; this.chunks = []; this.size = 0; this.dropped = 0; }
  push(buf) {
    const room = this.max - this.size;
    if (room <= 0) { this.dropped += buf.length; return; }
    const part = buf.length > room ? buf.subarray(0, room) : buf;
    this.chunks.push(part); this.size += part.length;
    if (buf.length > room) this.dropped += buf.length - room;
  }
  toString() {
    let s = Buffer.concat(this.chunks).toString('utf8');
    if (this.dropped) s += `\n…[patchtrial: ${this.dropped} further bytes of output were discarded]`;
    return s;
  }
}

/**
 * Run argv in a sandbox. Resolves (never rejects) with a result object.
 * opts: { argv, cwd, env, timeoutMs, maxOutputBytes, signal, limits, isolation, docker, network, publish, onSpawn }
 */
function runSandboxed(opts) {
  const { argv, cwd, timeoutMs, maxOutputBytes = 1_000_000, signal, limits = {}, isolation = 'process' } = opts;
  const started = Date.now();
  let cmd; let args; let containerName = null;

  if (isolation === 'docker') {
    containerName = 'patchtrial-' + crypto.randomBytes(6).toString('hex');
    const d = opts.docker || {};
    const uid = typeof process.getuid === 'function' ? process.getuid() : 1000;
    const gid = typeof process.getgid === 'function' ? process.getgid() : 1000;
    args = ['run', '--rm', '--init', '--name', containerName,
      '--network', opts.network || d.checkNetwork || 'none',
      '--memory', `${limits.memoryMb || 2048}m`, '--memory-swap', `${limits.memoryMb || 2048}m`,
      '--pids-limit', String(d.pidsLimit || 512), '--cpus', String(d.cpus || 2),
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--read-only', '--tmpfs', '/tmp:rw,exec,size=1024m',
      '-u', `${uid}:${gid}`, '-v', `${cwd}:/work:rw`, '-w', '/work'];
    for (const p of opts.publish || []) args.push('-p', `127.0.0.1:${p.host}:${p.container}`);
    const env = { ...opts.env, HOME: '/tmp/home', TMPDIR: '/tmp', TMP: '/tmp', TEMP: '/tmp', npm_config_cache: '/tmp/home/.npm-cache' };
    delete env.PATH; // use the image's PATH
    delete env.PLAYWRIGHT_BROWSERS_PATH;
    for (const [k, v] of Object.entries(env)) args.push('-e', `${k}=${v}`);
    args.push(d.image || 'node:22-bookworm-slim', ...argv);
    cmd = 'docker';
  } else {
    if (!resolveExecutable(argv[0], cwd, opts.env && opts.env.PATH)) {
      return Promise.resolve({ exitCode: null, signal: null, timedOut: false, cancelled: false, durationMs: 0, stdout: '', stderr: '', spawnError: `command not found: ${argv[0]}`, command: argv });
    }
    const pl = hasPrlimit();
    if (pl) {
      cmd = pl;
      args = [`--cpu=${Math.ceil(limits.cpuSeconds || 600)}`, `--fsize=${Math.ceil((limits.maxFileSizeMb || 256) * 1024 * 1024)}`, '--core=0', '--', ...argv];
    } else { cmd = argv[0]; args = argv.slice(1); }
  }

  return new Promise((resolve) => {
    const out = new OutputBuffer(maxOutputBytes);
    const err = new OutputBuffer(maxOutputBytes);
    let timedOut = false; let cancelled = false; let settled = false; let killTimer = null;
    let child;
    try {
      child = spawn(cmd, args, { cwd, env: isolation === 'docker' ? { PATH: process.env.PATH, HOME: process.env.HOME } : opts.env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return resolve({ exitCode: null, signal: null, timedOut: false, cancelled: false, durationMs: 0, stdout: '', stderr: '', spawnError: e.message, command: argv });
    }
    if (opts.onSpawn) opts.onSpawn(child);

    const kill = () => {
      if (containerName) spawn('docker', ['kill', containerName], { stdio: 'ignore' }).on('error', () => {});
      try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } }
      killTimer = setTimeout(() => {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
      }, KILL_GRACE_MS);
      killTimer.unref();
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    const onAbort = () => { cancelled = true; kill(); };
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }

    child.stdout.on('data', (b) => out.push(b));
    child.stderr.on('data', (b) => err.push(b));
    const finish = (exitCode, sig, spawnError) => {
      if (settled) return; settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      // Make sure no grandchildren survive (servers, watchers).
      if (!containerName) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }
      resolve({
        exitCode, signal: sig, timedOut, cancelled, durationMs: Date.now() - started,
        stdout: out.toString(), stderr: err.toString(), spawnError: spawnError || null, command: argv,
        containerName,
      });
    };
    child.on('error', (e) => finish(null, null, e.code === 'ENOENT' ? `command not found: ${argv[0]}` : e.message));
    child.on('close', (code, sig) => {
      // Docker reports "executable file not found" with status 127
      finish(code, sig, null);
    });
  });
}

/** Start a long-running process (a web server). Returns { child, stop(), output() }. */
function startService(opts) {
  const ac = new AbortController();
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  let childRef = null;
  const p = runSandboxed({ ...opts, timeoutMs: opts.timeoutMs || 3600000, signal: ac.signal, onSpawn: (c) => { childRef = c; } });
  p.then((res) => resolveDone(res));
  return {
    get child() { return childRef; },
    done,
    async stop() { ac.abort(); return done; },
  };
}

function freePort() {
  const net = require('node:net');
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

function hostInfo() {
  return { platform: process.platform, arch: process.arch, release: os.release(), cpus: os.cpus().length };
}

module.exports = { resolveExecutable, runSandboxed, startService, buildEnv, hasPrlimit, dockerAvailable, freePort, hostInfo, OutputBuffer };
