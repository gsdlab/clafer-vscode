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
  const commands = new Map(), spawned = [], children = [], errors = [], servers = [];
  const diagnostics = new Map(), statuses = [];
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
  const document = model(path.resolve('models with spaces/model.cfr'), 'A\n');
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
      setStatusBarMessage: (message) => statuses.push(message),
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
  const context = { module: { exports: {} }, process: { platform, env: { PATH: extra.pathEnv ?? '' } }, require: (name) => {
    if (name === 'vscode') return vscode;
    if (name === 'vscode-languageclient/node') return { LanguageClient: FakeClient };
    if (name === './clafer') return require('../clafer.js');
    if (name === 'fs') return { existsSync: hasFile, statSync: () => ({ isFile: () => true }), realpathSync: (file) => file };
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
  return { commands, spawned, children, errors, servers, tools, configListener, settings, diagnostics, statuses, document, imported };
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
