'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { runVerification, UsageError } = require('./engine');
const { ConfigError, parseConfigText } = require('./config');
const { GitError } = require('./git');
const { writeReports, readEvidenceFile, FORMATS } = require('./evidence');
const { renderMarkdown } = require('./report/markdown');
const pkg = require('../package.json');

const EXIT = { usage: 64, internal: 70 };

const HELP = `PatchTrial ${pkg.version}: verify that a proposed change fixes what it claims to fix.

Usage
  patchtrial run --repo <dir> --base <rev> --head <rev> [options]
  patchtrial report <evidence.json> [--out <dir>] [--format md,html]
  patchtrial comment <evidence.json>        print a safe Markdown summary (for PR comments)
  patchtrial init [--dir <dir>]             write a starter patchtrial.json and acceptance test
  patchtrial validate-config <file>         check a configuration file
  patchtrial --version | --help

Run options
  --config <file>        trusted configuration (default: patchtrial.json from the BASE revision)
  --out <dir>            where evidence and reports go (default: ./patchtrial-out)
  --format <list>        json,md,html (default: all three)
  --repeat <n>           run each check n times per revision to expose flaky results
  --isolation <mode>     process | docker (overrides the configuration)
  --json                 print the evidence JSON to stdout
  --quiet                no progress output on stderr
  --keep-workspaces      keep the temporary workspaces for debugging

Exit codes
  0  verified              every independent fix check fails before and passes after; no regression
  1  not verified          still failing, not reproduced, or only candidate-supplied tests
  2  regression            a check that passed on base fails on head
  3  integrity violation   tests deleted or skipped, checks disabled, or policy changed
  4  infrastructure error  setup or a check could not run
  5  inconclusive          timeout, skipped, flaky, or no tests ran
  64 usage or configuration error   70 internal error   130 cancelled
`;

function parseArgs(argv) {
  const args = { _: [] };
  const flags = new Set(['json', 'quiet', 'keep-workspaces', 'help', 'version']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { args.help = true; continue; }
    if (a === '-v') { args.version = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (flags.has(key)) { args[key] = true; continue; }
      const val = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (val === undefined) throw new UsageError(`--${key} needs a value`);
      args[key] = val;
    } else args._.push(a);
  }
  return args;
}

function parseFormats(s) {
  const list = (s || FORMATS.join(',')).split(',').map((x) => x.trim()).filter(Boolean);
  for (const f of list) if (!FORMATS.includes(f)) throw new UsageError(`unknown format "${f}" (use ${FORMATS.join(', ')})`);
  return list;
}

const KNOWN_RUN = ['repo', 'base', 'head', 'config', 'out', 'format', 'repeat', 'isolation', 'json', 'quiet', 'keep-workspaces', '_'];

async function cmdRun(args, io) {
  for (const k of Object.keys(args)) if (!KNOWN_RUN.includes(k)) throw new UsageError(`unknown option --${k}`);
  const repeat = args.repeat !== undefined ? Number(args.repeat) : undefined;
  if (repeat !== undefined && (!Number.isInteger(repeat) || repeat < 1 || repeat > 20)) throw new UsageError('--repeat must be 1-20');
  if (args.isolation && !['process', 'docker'].includes(args.isolation)) throw new UsageError('--isolation must be process or docker');
  const formats = parseFormats(args.format);
  const out = path.resolve(args.out || 'patchtrial-out');

  const ac = new AbortController();
  let interrupts = 0;
  const onSignal = (sig) => {
    interrupts++;
    if (interrupts === 1) { io.err(`\npatchtrial: ${sig} received, cancelling (press again to force)…`); ac.abort(); }
    else process.exit(130);
  };
  const sigint = () => onSignal('SIGINT'); const sigterm = () => onSignal('SIGTERM');
  process.on('SIGINT', sigint); process.on('SIGTERM', sigterm);
  try {
    const evidence = await runVerification({
      repo: args.repo || '.', base: args.base, head: args.head, config: args.config, out,
      repeat, isolation: args.isolation, signal: ac.signal, keepWorkspaces: !!args['keep-workspaces'],
      log: args.quiet ? () => {} : (m) => io.err(`patchtrial: ${m}`),
    });
    const files = writeReports(evidence, out, formats);
    if (args.json) io.out(JSON.stringify(evidence, null, 2));
    if (!args.quiet) {
      io.err('');
      io.err(`${evidence.verdict.title.toUpperCase()} (exit ${evidence.verdict.exitCode})`);
      io.err(evidence.verdict.summary);
      for (const r of evidence.verdict.reasons) io.err(`  - ${r}`);
      for (const [k, f] of Object.entries(files)) io.err(`${k.padEnd(5)} ${path.relative(process.cwd(), f) || f}`);
    }
    return evidence.verdict.exitCode;
  } finally {
    process.off('SIGINT', sigint); process.off('SIGTERM', sigterm);
  }
}

async function main(argv, io = { out: (s) => process.stdout.write(s + '\n'), err: (s) => process.stderr.write(s + '\n') }) {
  let args;
  try {
    args = parseArgs(argv);
    const cmd = args._.shift();
    if (args.version) { io.out(pkg.version); return 0; }
    if (args.help || !cmd || cmd === 'help') { io.out(HELP); return cmd || args.help ? 0 : EXIT.usage; }
    if (cmd === 'run') return await cmdRun(args, io);
    if (cmd === 'report') {
      if (!args._[0]) throw new UsageError('report needs an evidence.json path');
      const ev = readEvidenceFile(args._[0]);
      const out = path.resolve(args.out || path.dirname(args._[0]));
      const files = writeReports(ev, out, parseFormats(args.format || 'md,html'));
      for (const f of Object.values(files)) io.err(f);
      return 0;
    }
    if (cmd === 'comment') {
      if (!args._[0]) throw new UsageError('comment needs an evidence.json path');
      io.out(renderMarkdown(readEvidenceFile(args._[0])));
      return 0;
    }
    if (cmd === 'validate-config') {
      if (!args._[0]) throw new UsageError('validate-config needs a file');
      const cfg = parseConfigText(fs.readFileSync(args._[0], 'utf8'), args._[0]);
      io.out(`ok: version ${cfg.version}, ${cfg.checks.length} check(s): ${cfg.checks.map((c) => `${c.id} (${c.intent}, ${c.runner}, ${c.source})`).join(', ')}`);
      return 0;
    }
    if (cmd === 'init') return require('./init').init(args.dir || '.', io);
    throw new UsageError(`unknown command "${cmd}" (see patchtrial --help)`);
  } catch (e) {
    if (e instanceof UsageError || e instanceof ConfigError || e instanceof GitError || (e && e.code === 'ENOENT')) {
      io.err(`patchtrial: ${e.message}`);
      return EXIT.usage;
    }
    if (e && /^invalid evidence/.test(e.message)) { io.err(`patchtrial: ${e.message}`); return EXIT.usage; }
    io.err(`patchtrial: internal error: ${e && e.stack ? e.stack : e}`);
    return EXIT.internal;
  }
}

module.exports = { main, parseArgs, HELP };
