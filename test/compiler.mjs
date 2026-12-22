// Exercise the extension's registered commands, including tool selection and validation arguments.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const manifest = require('../package.json');
const defaults = manifest.contributes.configuration.properties;
const source = fs.readFileSync(new URL('../extension.js', import.meta.url), 'utf8');

function extension(settings = {}, available = ['claferc', 'clafer'], platform = 'linux', extra = {}) {
  const arch = extra.arch ?? 'x64';
  const commands = new Map(), spawned = [], children = [], errors = [], servers = [];
  const diagnostics = new Map(), statuses = [], terminals = [];
  let configListener;
  const tools = extra.toolsPath ?? path.resolve('tools with spaces');
  const uri = (file) => ({ fsPath: file, toString: () => file });
  class Position {
    constructor(line, character) { this.line = line; this.character = character; }
    translate(lineDelta, characterDelta) { return new Position(this.line + lineDelta, this.character + characterDelta); }
  }
  class Range {
    constructor(start, end) { this.start = start; this.end = end; }
  }
  function model(file, text) {
    const lines = text.split('\n');
    return { uri: uri(file), languageId: 'clafer', isUntitled: false, isDirty: false, lineCount: lines.length,
      lineAt: (line) => ({ text: lines[line], range: new Range(new Position(line, 0), new Position(line, lines[line].length)) }),
      getWordRangeAtPosition: () => undefined };
  }
  const document = model(extra.modelPath ?? path.resolve('models with spaces/model.cfr'), 'A\n');
  const imported = model(path.resolve('models with spaces/library.cfr'), 'abstract Base\n  child : Missing\n');
  const documents = new Map([document, imported].map((d) => [d.uri.fsPath, d]));
  const config = { get: (key, fallback) => key === 'toolsPath' ? tools : key === 'languageServer' ? (extra.languageServer ?? false)
    : settings[key] ?? defaults['clafer.' + key]?.default ?? fallback };
  const disposable = { dispose() {} };
  const vscode = {
    workspace: { getConfiguration: () => config,
      openTextDocument: async (uri) => {
        const document = documents.get(uri.fsPath);
        if (!document) throw new Error('Document not found');
        return document;
      },
      onDidChangeConfiguration: (cb) => { configListener = cb; return disposable; },
      onDidSaveTextDocument: () => disposable, onDidCloseTextDocument: () => disposable,
      createFileSystemWatcher: () => disposable },
    window: { activeTextEditor: { document }, createOutputChannel: () => ({ ...disposable, append() {}, appendLine() {}, show() {}, error() {} }),
      createTerminal: (options) => {
        const terminal = { options: { ...options, shellArgs: Array.from(options.shellArgs) },
          disposed: false, shown: false, dispose() { this.disposed = true; }, show() { this.shown = true; } };
        terminals.push(terminal);
        return terminal;
      },
      setStatusBarMessage: (message) => statuses.push(message),
      showQuickPick: (items) => Promise.resolve(extra.pick ? items.find((item) => item.label === extra.pick) : undefined),
      showErrorMessage: (message) => { errors.push(message); return Promise.resolve(); } },
    commands: { registerCommand: (name, callback) => { commands.set(name, callback); return disposable; } },
    languages: { createDiagnosticCollection: () => ({ ...disposable, clear: () => diagnostics.clear(),
      delete: (uri) => diagnostics.delete(uri.toString()), set: (uri, values) => diagnostics.set(uri.toString(), values) }),
      registerDocumentSymbolProvider: () => disposable },
    Uri: { file: uri }, Position, Range, DiagnosticSeverity: { Error: 0 },
    Diagnostic: class { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } },
    Location: class { constructor(uri, range) { Object.assign(this, { uri, range }); } },
    DiagnosticRelatedInformation: class { constructor(location, message) { Object.assign(this, { location, message }); } },
    SymbolKind: {},
  };
  const hasFile = Array.isArray(available)
    ? (file) => available.includes(path.basename(file))
    : (file) => available.has(file);
  class FakeClient {
    constructor(_id, _name, serverOptions) { this.serverOptions = serverOptions; }
    start() { servers.push({ ...this.serverOptions, args: Array.from(this.serverOptions.args) }); return Promise.resolve(); }
    stop() { return Promise.resolve(); }
  }
  const context = { module: { exports: {} }, process: { platform, arch, env: { ...extra.env, PATH: extra.pathEnv ?? '' } }, require: (name) => {
    if (name === 'vscode') return vscode;
    if (name === 'vscode-languageclient/node') return { LanguageClient: FakeClient };
    if (name === './clafer') return require('../clafer.js');
    if (name === 'fs') return { existsSync: hasFile,
      statSync: (file) => ({ isFile: () => !extra.directories?.has(file) }),
      realpathSync: (file) => extra.realPaths?.get(file) ?? file };
    if (name === 'child_process') return { spawn: (file, args, options) => {
      spawned.push({ file, args: Array.from(args), options });
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
      children.push(child);
      return child;
    } };
    return require(name);
  } };
  vm.runInNewContext(source, context);
  context.module.exports.activate({ subscriptions: [] });
  return { commands, spawned, children, errors, servers, tools, configListener, settings, diagnostics, statuses, document, imported, terminals };
}

test('compile uses the Java compiler and native outputs even when Haskell is also installed', async () => {
  const e = extension();
  await e.commands.get('clafer.compile')();
  assert.equal(e.spawned[0].file, path.join(e.tools, 'claferc'));
  assert.deepEqual(e.spawned[0].args, ['-m', 'alloy', '-m', 'html', '--self-contained', '-m', 'clafer', 'model.cfr']);
});

test('validation preserves custom arguments and the configured tool directory', async () => {
  const e = extension({ arguments: ['-m', 'json', '--core'] });
  await e.commands.get('clafer.validate')();
  assert.deepEqual(e.spawned[0].args, ['--validate', '--tooldir=' + e.tools, '-m', 'json', '--core', 'model.cfr']);
});

test('legacy compiler selection is explicit and preserves JavaScript export arguments', async () => {
  const e = extension({ compiler: 'clafer', arguments: ['-m', 'choco'] });
  await e.commands.get('clafer.compile')();
  assert.equal(e.spawned[0].file, path.join(e.tools, 'clafer'));
  assert.deepEqual(e.spawned[0].args, ['-m', 'choco', 'model.cfr']);
});

test('missing Java compiler is reported without silently choosing Haskell', async () => {
  const e = extension({}, ['clafer']);
  await e.commands.get('clafer.compile')();
  assert.equal(e.spawned.length, 0);
  assert.match(e.errors[0], /claferc was not found/);
});

test('Windows Java bundle runs directly with Java and keeps paths as arguments', async () => {
  const e = extension({}, ['claferc.jar', 'java.exe', 'clafer'], 'win32');
  await e.commands.get('clafer.validate')();
  assert.equal(e.spawned[0].file, path.join(e.tools, 'java.exe'));
  assert.deepEqual(e.spawned[0].args.slice(0, 4), ['-jar', path.join(e.tools, 'claferc.jar'), '--validate', '--tooldir=' + e.tools]);
  assert.equal(e.spawned[0].options.shell, undefined);
});

test('earlier claferc launcher on PATH is not shadowed by a later claferc.jar', async () => {
  const first = path.resolve('first-tools');
  const second = path.resolve('second-tools');
  const files = new Set([path.join(first, 'claferc'), path.join(second, 'claferc.jar'), path.join(second, 'java')]);
  const e = extension({}, files, 'linux', { toolsPath: '', pathEnv: [first, second].join(path.delimiter) });
  await e.commands.get('clafer.validate')();
  assert.equal(e.spawned[0].file, path.join(first, 'claferc'));
  assert.deepEqual(e.spawned[0].args.slice(0, 2), ['--validate', '--tooldir=' + first]);
});

test('Windows ignores an extensionless Unix claferc launcher when no jar or Windows wrapper exists', async () => {
  const unixOnly = path.resolve('unix-tools');
  const files = new Set([path.join(unixOnly, 'claferc')]);
  const e = extension({}, files, 'win32', { toolsPath: unixOnly });
  await e.commands.get('clafer.compile')();
  assert.equal(e.spawned.length, 0);
  assert.match(e.errors[0], /claferc was not found/);
});

for (const platform of ['linux', 'darwin', 'win32']) {
  test(`compile and validate prefer the claferc launcher beside its jar on ${platform}`, async () => {
    const launcher = platform === 'win32' ? 'claferc.cmd' : 'claferc';
    // No Java is visible to the extension: the launcher owns JVM selection and options.
    const e = extension({}, [launcher, 'claferc.jar'], platform);
    await e.commands.get('clafer.validate')();
    assert.deepEqual(e.errors, []);
    const args = ['--validate', '--tooldir=' + e.tools, '-m', 'alloy', '-m', 'html', '--self-contained', '-m', 'clafer', 'model.cfr'];
    const { file, args: spawnedArgs, options } = e.spawned[0];
    if (platform === 'win32') {
      assert.equal(file, 'cmd.exe');
      assert.deepEqual(spawnedArgs, ['/d', '/v:off', '/c', '%CLAFER_LAUNCHER_COMMAND%']);
      assert.equal(options.env.CLAFER_LAUNCHER_COMMAND, [path.join(e.tools, launcher), ...args].map(a => `"${a}"`).join(' '));
    } else {
      assert.equal(file, path.join(e.tools, launcher));
      assert.deepEqual(spawnedArgs, args);
    }
  });
}

test('claferc jar is the fallback when its folder has no launcher', async () => {
  const e = extension({}, ['claferc.jar', 'java'], 'linux');
  await e.commands.get('clafer.compile')();
  assert.equal(e.spawned[0].file, path.join(e.tools, 'java'));
  assert.deepEqual(e.spawned[0].args.slice(0, 2), ['-jar', path.join(e.tools, 'claferc.jar')]);
});

test('Windows prefers claferc.cmd over claferc.jar and an extensionless Unix launcher', async () => {
  const e = extension({}, ['claferc', 'claferc.cmd', 'claferc.jar', 'java.exe'], 'win32');
  await e.commands.get('clafer.compile')();
  assert.equal(e.spawned[0].file, 'cmd.exe');
  assert.match(e.spawned[0].options.env.CLAFER_LAUNCHER_COMMAND, /^"[^"]*claferc\.cmd" /);
});

test('claferc launcher receives its setup and literal arguments through the child process', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'compiler & %CLAFER_TEST_LITERAL% '));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const windows = process.platform === 'win32';
  const launcher = path.join(directory, windows ? 'claferc.cmd' : 'claferc');
  fs.writeFileSync(path.join(directory, 'capture.cjs'),
    'console.log(JSON.stringify({setup: process.env.CLAFER_TEST_SETUP, args: process.argv.slice(2)}))');
  fs.writeFileSync(launcher, windows
    ? '@echo off\r\nset CLAFER_TEST_SETUP=from-launcher\r\n"%CLAFER_TEST_NODE%" "%~dp0capture.cjs" %*\r\nexit /b %errorlevel%\r\n'
    : '#!/bin/sh\nexport CLAFER_TEST_SETUP=from-launcher\nexec "$CLAFER_TEST_NODE" "$(dirname "$0")/capture.cjs" "$@"\n');
  fs.chmodSync(launcher, 0o755);
  const args = ['-m', 'alloy', 'space & %CLAFER_TEST_LITERAL% ! ^', 'embedded" & quote', 'trailing\\'];
  const model = path.join(directory, 'model & %CLAFER_TEST_LITERAL% ! ^.cfr');
  const e = extension({ arguments: args }, new Set([launcher, path.join(directory, 'claferc.jar')]), process.platform,
    { toolsPath: directory, pathEnv: process.env.PATH, modelPath: model,
      env: { ComSpec: process.env.ComSpec, CLAFER_TEST_NODE: process.execPath, CLAFER_TEST_LITERAL: 'must-not-expand' } });
  await e.commands.get('clafer.validate')();
  assert.deepEqual(e.errors, []);
  const { file, args: spawnedArgs, options } = e.spawned[0];
  const result = spawnSync(file, spawnedArgs, { cwd: options.cwd, env: { ...process.env, ...options.env }, encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    setup: 'from-launcher', args: ['--validate', '--tooldir=' + directory, ...args, path.basename(model)],
  });
});

test('changing clafer.compiler restarts the language server from the newly selected compiler directory', async () => {
  const javaDir = path.resolve('java-tools');
  const legacyDir = path.resolve('legacy-tools');
  const files = new Set([
    path.join(javaDir, 'claferc.jar'),
    path.join(javaDir, 'clafer-ls.jar'),
    path.join(javaDir, 'java'),
    path.join(legacyDir, 'clafer'),
    path.join(legacyDir, 'clafer-ls.jar'),
  ]);
  const settings = { compiler: 'claferc' };
  const e = extension(settings, files, 'linux', {
    toolsPath: '',
    pathEnv: [javaDir, legacyDir].join(path.delimiter),
    languageServer: true,
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(e.servers.length, 1);
  assert.deepEqual(e.servers[0].args, ['-jar', path.join(javaDir, 'clafer-ls.jar')]);

  settings.compiler = 'clafer';
  e.configListener({ affectsConfiguration: (section) => section === 'clafer.compiler' });
  await new Promise((r) => setImmediate(r));
  assert.equal(e.servers.length, 2);
  assert.deepEqual(e.servers[1].args, ['-jar', path.join(legacyDir, 'clafer-ls.jar')]);
});

test('a failed Java build publishes imported diagnostics and a successful rebuild clears them', async () => {
  const e = extension();
  await e.commands.get('clafer.compile')();
  e.children[0].stderr.emit('data', 'library.cfr:2:11: No superclafer found: Missing\r\n');
  e.children[0].emit('close', 1, null);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(e.statuses.at(-1), 'Clafer: 1 error(s)');
  const imported = e.diagnostics.get(e.imported.uri.toString());
  assert.equal(imported.length, 1);
  assert.equal(imported[0].message, 'No superclafer found: Missing');
  assert.equal(imported[0].range.start.line, 1);
  assert.equal(imported[0].range.start.character, 10);
  const root = e.diagnostics.get(e.document.uri.toString());
  assert.match(root[0].message, /library\.cfr:2:11: No superclafer found: Missing/);
  assert.equal(root[0].relatedInformation[0].location.uri.fsPath, e.imported.uri.fsPath);
  assert.equal(root[0].relatedInformation[0].location.range.start.character, 10);

  await e.commands.get('clafer.compile')();
  e.children[1].emit('close', 0, null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(e.statuses.at(-1), 'Clafer: compiled');
  assert.equal(e.diagnostics.get(e.document.uri.toString()).length, 0);
  assert.equal(e.diagnostics.has(e.imported.uri.toString()), false);
});

for (const platform of ['linux', 'darwin', 'win32']) {
  test(`Alloy command uses Java on ${platform} and preserves saved options`, async () => {
    const java = platform === 'win32' ? 'java.exe' : 'java';
    const e = extension({ claferIGArguments: ['--diff', '--addtypes', '--ss=none', '--maxint=7'], clafersgBackend: 'z3' },
      ['clafersg.jar', java, 'claferIG'], platform);
    let saved = false;
    e.document.isDirty = true;
    e.document.save = async () => { saved = true; };
    await e.commands.get('clafer.instancesAlloy')();
    assert.equal(saved, true);
    const terminal = e.terminals[0];
    assert.equal(terminal.options.shellPath, path.join(e.tools, java));
    assert.deepEqual(terminal.options.shellArgs, ['--enable-native-access=ALL-UNNAMED', '-jar', path.join(e.tools, 'clafersg.jar'),
      '--diff', '--addtypes', '--ss=none', '--maxint=7', '--backend', 'alloy', '--repl', '--file', 'model.cfr']);
    assert.equal(terminal.options.cwd, path.dirname(e.document.uri.fsPath));
    assert.equal(terminal.shown, true);
    assert.match(terminal.options.name, /clafersg, alloy/);
    await e.commands.get('clafer.instancesAlloy')();
    assert.equal(terminal.disposed, true);
    assert.equal(e.terminals[1].disposed, false);
  });
}

const PROVERS = [
  ['linux', 'x64', 'linux-x86_64', 'libminisatprover.so'], ['linux', 'arm64', 'linux-aarch64', 'libminisatprover.so'],
  ['darwin', 'arm64', 'macos-arm64', 'libminisatprover.dylib'], ['darwin', 'x64', 'macos-x86_64', 'libminisatprover.dylib'],
  ['win32', 'x64', 'windows-x86_64', 'minisatprover.dll'], ['win32', 'arm64', 'windows-arm64', 'minisatprover.dll'],
];
// MiniSat, beside the prover: libminisatprover.so -> libminisat.so
const minisat = (library) => library.replace('minisatprover', 'minisat');

for (const [platform, arch, folder, library] of PROVERS) {
  test(`instance commands preserve the bundled MiniSat prover and MiniSat on ${platform} ${arch}`, async () => {
    const java = platform === 'win32' ? 'java.exe' : 'java';
    const tools = path.resolve('tools with spaces');
    // Every platform's libraries are installed; only this one's are passed.
    const files = new Set(['clafersg.jar', java, ...PROVERS.flatMap(([, , f, l]) => [path.join('lib', f, l), path.join('lib', f, minisat(l))])]
      .map((file) => path.join(tools, file)));
    const e = extension({ clafersgBackend: 'alloy' }, files, platform, { pick: 'alloy', arch });
    const javaArgs = ['--enable-native-access=ALL-UNNAMED',
      '-Dalloy.native.lib.minisatprover=' + path.join(e.tools, 'lib', folder, library),
      '-Dalloy.native.lib.minisat=' + path.join(e.tools, 'lib', folder, minisat(library)),
      '-jar', path.join(e.tools, 'clafersg.jar')];
    for (const command of ['clafer.instancesAlloy', 'clafer.instancesChoco', 'clafer.instancesBackend']) {
      await e.commands.get(command)();
      const terminal = e.terminals.at(-1);
      assert.equal(terminal.options.shellPath, path.join(e.tools, java));
      assert.deepEqual(terminal.options.shellArgs.slice(0, javaArgs.length), javaArgs);
      assert.deepEqual(terminal.options.shellArgs.slice(javaArgs.length), command === 'clafer.instancesAlloy'
        ? ['--diff', '--addtypes', '--backend', 'alloy', '--repl', '--file', 'model.cfr']
        : ['--backend', 'alloy', '--repl', '--prettify', '--file', 'model.cfr']);
    }
  });
}

for (const [platform, arch, folder, library] of PROVERS) {
  test(`MiniSat selection on ${platform} ${arch} ignores directories and libraries for the other platforms`, async () => {
    const tools = path.resolve('tools with spaces');
    const java = platform === 'win32' ? 'java.exe' : 'java';
    for (const directory of [false, true]) {
      // The other platforms' libraries, and the old lib/ without a platform folder.
      const files = new Set(['clafersg.jar', java, 'lib/libminisatprover.so', 'lib/libminisatprover.dylib',
        'lib/minisatprover.dll', ...PROVERS.map(([, , f, l]) => path.join('lib', f, l))]
        .map((file) => path.join(tools, file)));
      const prover = path.join(tools, 'lib', folder, library);
      if (!directory) files.delete(prover);
      const e = extension({}, files, platform, { arch, directories: new Set(directory ? [prover] : []) });
      await e.commands.get('clafer.instancesAlloy')();
      assert.deepEqual(e.terminals[0].options.shellArgs.slice(0, 3),
        ['--enable-native-access=ALL-UNNAMED', '-jar', path.join(tools, 'clafersg.jar')]);
    }
  });
}

test('MiniSat comes from the selected solver installation, resolving jar symlinks', async () => {
  const tools = path.resolve('tools with spaces'), bundle = path.resolve('solver bundle');
  const jar = path.join(tools, 'clafersg.jar'), realJar = path.join(bundle, 'clafersg.jar');
  const prover = path.join(bundle, 'lib', 'linux-x86_64', 'libminisatprover.so');
  const files = new Set([jar, realJar, prover, path.join(tools, 'java'),
    path.join(tools, 'lib', 'linux-x86_64', 'libminisatprover.so'), path.join(tools, 'lib', 'linux-x86_64', 'libminisat.so')]);
  const e = extension({}, files, 'linux', { realPaths: new Map([[jar, realJar]]) });
  await e.commands.get('clafer.instancesAlloy')();
  // only the selected installation's libraries: its prover, and no MiniSat (the other folder's is not used)
  assert.deepEqual(e.terminals[0].options.shellArgs.slice(0, 4),
    ['--enable-native-access=ALL-UNNAMED', '-Dalloy.native.lib.minisatprover=' + prover, '-jar', jar]);
});

test('Alloy requires clafersg even when the retired executable is installed', async () => {
  const e = extension({}, ['claferIG']);
  await e.commands.get('clafer.instancesAlloy')();
  assert.equal(e.terminals.length, 0);
  assert.match(e.errors[0], /clafersg was not found/);
});

test('solver jar without Java gives an actionable error', async () => {
  const e = extension({}, ['clafersg.jar']);
  await e.commands.get('clafer.instancesAlloy')();
  assert.equal(e.terminals.length, 0);
  assert.match(e.errors[0], /java was not found/);
});

test('normal instance command preserves the configured backend with a solver jar', async () => {
  const e = extension({ clafersgBackend: 'z3' }, ['clafersg.jar', 'java']);
  await e.commands.get('clafer.instancesChoco')();
  assert.deepEqual(e.terminals[0].options.shellArgs.slice(3), ['--backend', 'z3', '--repl', '--prettify', '--file', 'model.cfr']);
});

test('backend chooser command launches Java Alloy via the solver jar', async () => {
  const e = extension({ clafersgBackend: 'auto' }, ['clafersg.jar', 'java'], 'linux', { pick: 'alloy' });
  await e.commands.get('clafer.instancesBackend')();
  assert.deepEqual(e.terminals[0].options.shellArgs, ['--enable-native-access=ALL-UNNAMED', '-jar',
    path.join(e.tools, 'clafersg.jar'), '--backend', 'alloy', '--repl', '--prettify', '--file', 'model.cfr']);
  assert.match(e.terminals[0].options.name, /clafersg, alloy/);
});

test('solver launcher on an earlier PATH entry takes precedence over a later jar', async () => {
  const first = path.resolve('first-tools'), second = path.resolve('second-tools');
  const files = new Set([path.join(first, 'clafersg'), path.join(second, 'clafersg.jar')]);
  const e = extension({}, files, 'linux', { toolsPath: '', pathEnv: [first, second].join(path.delimiter) });
  await e.commands.get('clafer.instancesAlloy')();
  assert.equal(e.terminals[0].options.shellPath, path.join(first, 'clafersg'));
});

for (const platform of ['linux', 'darwin', 'win32']) {
  test(`all instance commands prefer the solver launcher beside its jar on ${platform}`, async () => {
    const launcher = platform === 'win32' ? 'clafersg.cmd' : 'clafersg';
    // No Java is visible to the extension: the launcher owns JVM selection and options.
    const e = extension({ clafersgBackend: 'z3', claferIGArguments: ['--ss=none', '--maxint=7'] },
      [launcher, 'clafersg.jar'], platform, { pick: 'alloy' });
    for (const command of ['clafer.instancesAlloy', 'clafer.instancesChoco', 'clafer.instancesBackend']) {
      await e.commands.get(command)();
      assert.deepEqual(e.errors, []);
      const options = e.terminals.at(-1).options;
      const args = command === 'clafer.instancesAlloy'
        ? ['--ss=none', '--maxint=7', '--backend', 'alloy', '--repl', '--file', 'model.cfr']
        : ['--backend', command === 'clafer.instancesChoco' ? 'z3' : 'alloy', '--repl', '--prettify', '--file', 'model.cfr'];
      if (platform === 'win32') {
        assert.equal(options.shellPath, 'cmd.exe');
        assert.deepEqual(options.shellArgs, ['/d', '/v:off', '/c', '%CLAFER_LAUNCHER_COMMAND%']);
        assert.equal(options.env.CLAFER_LAUNCHER_COMMAND, [path.join(e.tools, launcher), ...args].map(a => `"${a}"`).join(' '));
      } else {
        assert.equal(options.shellPath, path.join(e.tools, launcher));
        assert.deepEqual(options.shellArgs, args);
      }
    }
  });
}

test('solver jar in an earlier folder wins over a later launcher', async () => {
  const first = path.resolve('first-tools'), second = path.resolve('second-tools');
  const files = new Set([path.join(first, 'clafersg.jar'), path.join(second, 'clafersg'), path.join(second, 'java')]);
  const e = extension({}, files, 'linux', { toolsPath: first, pathEnv: second });
  await e.commands.get('clafer.instancesAlloy')();
  assert.deepEqual(e.terminals[0].options.shellArgs.slice(0, 3),
    ['--enable-native-access=ALL-UNNAMED', '-jar', path.join(first, 'clafersg.jar')]);
});

test('Windows does not select a Unix-only solver launcher', async () => {
  const e = extension({}, ['clafersg', 'claferIG.exe'], 'win32');
  await e.commands.get('clafer.instancesAlloy')();
  assert.equal(e.terminals.length, 0);
  assert.match(e.errors[0], /clafersg was not found/);
});

test('launcher preserves its setup and literal arguments through the terminal command', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher & %CLAFER_TEST_LITERAL% '));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const windows = process.platform === 'win32';
  const launcher = path.join(directory, windows ? 'clafersg.cmd' : 'clafersg');
  fs.writeFileSync(path.join(directory, 'capture.cjs'),
    'console.log(JSON.stringify({setup: process.env.CLAFER_TEST_SETUP, args: process.argv.slice(2)}))');
  fs.writeFileSync(launcher, windows
    ? '@echo off\r\nset CLAFER_TEST_SETUP=from-launcher\r\n"%CLAFER_TEST_NODE%" "%~dp0capture.cjs" %*\r\nexit /b %errorlevel%\r\n'
    : '#!/bin/sh\nexport CLAFER_TEST_SETUP=from-launcher\nexec "$CLAFER_TEST_NODE" "$(dirname "$0")/capture.cjs" "$@"\n');
  fs.chmodSync(launcher, 0o755);
  const args = ['--diff', 'space & %CLAFER_TEST_LITERAL% ! ^', 'embedded" & quote', 'slash\\"quote', 'trailing\\', ''];
  const model = path.join(directory, 'model & %CLAFER_TEST_LITERAL% ! ^.cfr');
  const e = extension({ claferIGArguments: args }, new Set([launcher, path.join(directory, 'clafersg.jar')]), process.platform,
    { toolsPath: directory, pathEnv: process.env.PATH, modelPath: model,
      env: { ComSpec: process.env.ComSpec, CLAFER_TEST_NODE: process.execPath, CLAFER_TEST_LITERAL: 'must-not-expand' } });
  await e.commands.get('clafer.instancesAlloy')();
  assert.deepEqual(e.errors, []);
  const { shellPath, shellArgs, cwd, env } = e.terminals[0].options;
  const result = spawnSync(shellPath, shellArgs, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    setup: 'from-launcher', args: [...args, '--backend', 'alloy', '--repl', '--file', path.basename(model)],
  });
});

for (const mode of ['jar', 'launcher']) {
test(`registered Alloy command runs real static and temporal sessions through the ${mode}`, {
  skip: !process.env.CLAFER_TEST_SOLVER, timeout: 120000,
}, async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vscode Alloy '));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const bundle = path.join(directory, 'Java tools & %CLAFER_TEST_LITERAL% ! bundle'), models = path.join(directory, 'models & imports');
  fs.mkdirSync(bundle); fs.mkdirSync(models);
  const jar = path.join(bundle, 'clafersg.jar');
  fs.copyFileSync(process.env.CLAFER_TEST_SOLVER, jar);
  const launcher = path.join(bundle, process.platform === 'win32' ? 'clafersg.cmd' : 'clafersg');
  if (mode === 'launcher') {
    fs.copyFileSync(path.join(path.dirname(process.env.CLAFER_TEST_SOLVER), path.basename(launcher)), launcher);
    fs.chmodSync(launcher, 0o755);
  }
  const javaName = process.platform === 'win32' ? 'java.exe' : 'java';
  const java = process.env.JAVA_HOME
    ? path.join(process.env.JAVA_HOME, 'bin', javaName)
    : (process.env.PATH || '').split(path.delimiter).filter(Boolean)
        .map((dir) => path.join(dir, javaName)).find((file) => fs.existsSync(file));
  assert.ok(java && fs.existsSync(java), 'Java 21+ is required (via JAVA_HOME or PATH) for the integration check');
  const model = path.join(models, 'model & %CLAFER_TEST_LITERAL% ! ^ example.cfr');
  fs.writeFileSync(path.join(models, 'library.cfr'), 'abstract Base\n  extra ?\n');
  fs.writeFileSync(model, '//# OPTIONS --import=library.cfr\nFeature : Base\nassert [ no Feature.extra ]\n');
  const settings = { claferIGArguments: ['--addtypes', '--ss=simple'], clafersgBackend: 'z3' };
  const e = extension(settings, new Set([jar, java, ...(mode === 'launcher' ? [launcher] : [])]), process.platform,
    { toolsPath: bundle, pathEnv: [path.dirname(java), process.env.PATH].join(path.delimiter), modelPath: model,
      env: { ComSpec: process.env.ComSpec, CLAFER_TEST_LITERAL: 'must-not-expand' } });
  async function run(input) {
    await e.commands.get('clafer.instancesAlloy')();
    assert.deepEqual(e.errors, []);
    const { shellPath, shellArgs, cwd } = e.terminals.at(-1).options;
    assert.equal(shellPath, mode === 'jar' ? java : process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : launcher);
    const env = { ...process.env, ...e.terminals.at(-1).options.env,
      JAVA_TOOL_OPTIONS: '-Dclafer.executable=missing-vscode-test-compiler' };
    delete env.JDK_JAVA_OPTIONS;
    delete env._JAVA_OPTIONS;
    const result = spawnSync(shellPath, shellArgs, { cwd, env, input, encoding: 'utf8', timeout: 45000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /Exception|Unknown command|Unhandled command|Unknown option/);
    return result.stdout;
  }
  const staticOutput = await run('n\ncheck\nS 2\nr\nn\nq\n');
  assert.match(staticOutput, /=== Instance 1 Begin ===/);
  assert.match(staticOutput, /Feature[^\n]*Base/);
  assert.match(staticOutput, /1 with a counterexample/);
  assert.match(staticOutput, /Global scope set to 2/);
  fs.writeFileSync(model, 'Active ?\n[ initially no Active ]\n[ X some Active ]\n');
  settings.claferIGArguments = ['--tl=2', '--addtypes'];
  const temporalOutput = await run('tl 2\nn\nfork 1\nq\n');
  assert.match(temporalOutput, /=== Trace 1 Begin ===/);
  assert.match(temporalOutput, /--- State 1 ---/);
  assert.match(temporalOutput, /maximum trace length is 2/);
});
}
