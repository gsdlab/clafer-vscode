// Exercise the public Alloy command in a real VS Code PTY terminal.
// Saved witnesses, graphs and scopes prove the launched JVM actually ran.
const assert = require('node:assert/strict');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const vscode = require('vscode');

const EXPECTED_ARGS = ['--scope', '2'];

function samePath(a, b) {
  const canonical = value => {
    try { value = fsSync.realpathSync.native(value); } catch {}
    return process.platform === 'win32' ? value.toLowerCase() : value;
  };
  return canonical(a) === canonical(b);
}

function quoteWindows(value) {
  return '"' + value.replace(/(\\*)"/g, '$1$1""').replace(/(\\+)$/g, '$1$1') + '"';
}

async function until(action, description, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await action();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out: ' + description);
}

async function read(file) {
  return fs.readFile(file, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
}

function assertLaunchOptions(options, bundle, directory, filename, configuredArgs) {
  const solverArgs = [...configuredArgs, '--backend', 'alloy', '--repl', '--file', filename];
  assert.ok(samePath(options.cwd, directory), `Unexpected terminal cwd: ${options.cwd}`);
  const launcher = path.join(bundle, process.platform === 'win32' ? 'clafersg.cmd' : 'clafersg');
  const hasLauncher = fsSync.existsSync(launcher) && fsSync.statSync(launcher).isFile();
  if (hasLauncher) {
    if (process.platform === 'win32') {
      assert.match(path.basename(options.shellPath || ''), /^cmd(?:\.exe)?$/i);
      assert.deepEqual(options.shellArgs, ['/d', '/v:off', '/c', '%CLAFER_LAUNCHER_COMMAND%']);
      const expected = [launcher, ...solverArgs].map(quoteWindows).join(' ').toLowerCase();
      assert.equal(String(options.env?.CLAFER_LAUNCHER_COMMAND || '').toLowerCase(), expected);
    } else {
      assert.ok(samePath(options.shellPath, launcher), `Expected launcher ${launcher}, got ${options.shellPath}`);
      assert.deepEqual(options.shellArgs, solverArgs);
    }
    return;
  }
  assert.match(path.basename(options.shellPath || ''), /^java(?:\.exe)?$/i);
  const args = options.shellArgs || [];
  assert.ok(args.includes('--enable-native-access=ALL-UNNAMED'));
  const jarIndex = args.indexOf('-jar');
  assert.ok(jarIndex >= 0 && samePath(args[jarIndex + 1], path.join(bundle, 'clafersg.jar')));
  assert.deepEqual(args.slice(-solverArgs.length), solverArgs);
}

exports.verify = async function (workspace, bundle, mark) {
  const config = vscode.workspace.getConfiguration('clafer');
  assert.equal(config.get('clafersgBackend'), 'z3');
  assert.deepEqual(config.inspect('claferIGArguments')?.globalValue, ['--scope', '1']);
  assert.deepEqual(config.inspect('claferIGArguments')?.workspaceValue, EXPECTED_ARGS);
  assert.deepEqual(config.get('claferIGArguments'), EXPECTED_ARGS);
  mark('workspace claferIGArguments overrides user setting while clafersgBackend stays z3');

  const directory = path.join(workspace, 'models with spaces & symbols');
  await fs.mkdir(directory, { recursive: true });
  const closed = new Set();
  const subscription = vscode.window.onDidCloseTerminal(terminal => closed.add(terminal));
  const terminals = [];

  async function launch(file, previous) {
    const document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document);
    const expectedName = `${path.basename(file)} (clafersg, alloy)`;
    let opened;
    const listener = vscode.window.onDidOpenTerminal(terminal => {
      if (terminal.name === expectedName) opened = terminal;
    });
    try {
      await vscode.commands.executeCommand('clafer.instancesAlloy');
      const terminal = await until(() => opened, 'Alloy terminal creation: ' + expectedName);
      terminals.push(terminal);
      assertLaunchOptions(terminal.creationOptions, bundle, directory, path.basename(file), EXPECTED_ARGS);
      assert.ok(await terminal.processId, 'Terminal did not start a process');
      if (previous) await until(() => closed.has(previous), 'previous Alloy terminal disposal');
      return terminal;
    } finally {
      listener.dispose();
    }
  }

  async function save(terminal, file, expected) {
    const data = file + '.0.data', dot = file + '.1.dot', scope = file + '-scope';
    await Promise.all([data, dot, scope].map(p => fs.rm(p, { force: true })));
    terminal.sendText('saveScopes');
    terminal.sendText('save');
    terminal.sendText('dot');
    const witness = await until(async () => {
      const value = await read(data);
      return value.includes(expected) && value;
    }, 'saved Alloy witness');
    assert.match(await until(async () => {
      const value = await read(dot);
      return value.includes('digraph') && value.includes('}') && value;
    }, 'saved Alloy graph'), /digraph/);
    assert.ok(await until(async () => {
      const value = await read(scope);
      if (!value) return false;
      try { return Array.isArray(JSON.parse(value)); } catch { return false; }
    }, 'saved Alloy scopes'));
    return witness;
  }

  try {
    // Disable inferred scopes so this witness exists only when the workspace --scope 2 override reaches Alloy.
    const staticFile = path.join(directory, 'static & example.cfr');
    await fs.writeFile(staticFile, '//# OPTIONS --ss=none\nContainer *\n  item\n[ #Container = 2 ]\n');
    await fs.rm(staticFile + '-scope', { force: true });
    const first = await launch(staticFile);
    const witness = await save(first, staticFile, 'Container');
    assert.match(witness, /Container\$2/, 'Workspace --scope 2 override did not reach the solver');
    mark('real Alloy terminal selects Alloy over Z3, honors workspace scope and saves witness, graph and scopes');

    const replacement = await launch(staticFile, first);
    await save(replacement, staticFile, 'Container');
    replacement.sendText('q');
    await until(() => closed.has(replacement), 'replacement Alloy terminal exit');
    assert.equal(replacement.exitStatus?.code, 0);
    mark('rerunning the Alloy command replaces the previous terminal and exits cleanly on quit');

    const temporalFile = path.join(directory, 'temporal & example.cfr');
    await fs.writeFile(temporalFile, 'A ?\n[ initially no A ]\n[ X some A ]\n');
    await fs.rm(temporalFile + '-scope', { force: true });
    const traceTerminal = await launch(temporalFile);
    const trace = await save(traceTerminal, temporalFile, 'State 1');
    assert.match(trace, /State 0/);
    assert.match(trace, /A/);
    traceTerminal.sendText('q');
    await until(() => closed.has(traceTerminal), 'temporal Alloy terminal exit');
    assert.equal(traceTerminal.exitStatus?.code, 0);
    mark('real Alloy terminal solves temporal source and saves trace artifacts');
  } finally {
    for (const terminal of terminals) terminal.dispose();
    subscription.dispose();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
};
