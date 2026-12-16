// Exercise the extension's registered commands, including tool selection and validation arguments.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const manifest = require('../package.json');
const defaults = manifest.contributes.configuration.properties;
const source = fs.readFileSync(new URL('../extension.js', import.meta.url), 'utf8');

function extension(settings = {}, available = ['claferc', 'clafer'], platform = 'linux', extra = {}) {
  const commands = new Map(), spawned = [], errors = [], servers = [];
  let configListener;
  const tools = extra.toolsPath ?? path.resolve('tools with spaces');
  const document = { uri: { fsPath: path.resolve('models with spaces/model.cfr') }, languageId: 'clafer', isUntitled: false, isDirty: false };
  const config = { get: (key, fallback) => key === 'toolsPath' ? tools : key === 'languageServer' ? (extra.languageServer ?? false)
    : settings[key] ?? defaults['clafer.' + key]?.default ?? fallback };
  const disposable = { dispose() {} };
  const vscode = {
    workspace: { getConfiguration: () => config,
      onDidChangeConfiguration: (cb) => { configListener = cb; return disposable; },
      onDidSaveTextDocument: () => disposable, onDidCloseTextDocument: () => disposable,
      createFileSystemWatcher: () => disposable },
    window: { activeTextEditor: { document }, createOutputChannel: () => ({ ...disposable, appendLine() {}, show() {}, error() {} }),
      showErrorMessage: (message) => { errors.push(message); return Promise.resolve(); } },
    commands: { registerCommand: (name, callback) => { commands.set(name, callback); return disposable; } },
    languages: { createDiagnosticCollection: () => ({ ...disposable, clear() {}, delete() {}, set() {} }), registerDocumentSymbolProvider: () => disposable },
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
  const context = { module: { exports: {} }, process: { platform, env: { PATH: extra.pathEnv ?? '' } }, require: (name) => {
    if (name === 'vscode') return vscode;
    if (name === 'vscode-languageclient/node') return { LanguageClient: FakeClient };
    if (name === './clafer') return require('../clafer.js');
    if (name === 'fs') return { existsSync: hasFile, statSync: () => ({ isFile: () => true }), realpathSync: (file) => file };
    if (name === 'child_process') return { spawn: (file, args, options) => {
      spawned.push({ file, args: Array.from(args), options });
      return Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    } };
    return require(name);
  } };
  vm.runInNewContext(source, context);
  context.module.exports.activate({ subscriptions: [] });
  return { commands, spawned, errors, servers, tools, configListener, settings };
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
