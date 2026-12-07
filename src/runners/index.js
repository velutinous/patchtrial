'use strict';
// Runner registry. A runner is { name, describe(check), async run(check, ctx) }.
// ctx gives the workspace, an exec() bound to the sandbox, startService(),
// an artifacts directory and the cancellation signal. See docs/architecture.md.
const registry = new Map();

function register(runner) {
  if (!runner || typeof runner.name !== 'string' || typeof runner.run !== 'function' || typeof runner.describe !== 'function') {
    throw new TypeError('a runner needs name, describe() and run()');
  }
  registry.set(runner.name, runner);
}

function get(name) {
  const r = registry.get(name);
  if (!r) throw new Error(`unknown runner "${name}"`);
  return r;
}

register(require('./node-test'));
register(require('./command'));
register(require('./playwright'));

module.exports = { register, get, names: () => [...registry.keys()] };
