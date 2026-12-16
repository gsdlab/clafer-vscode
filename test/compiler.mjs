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

function extension(settings = {}, available = ['claferc', 'clafer'], platform = 'linux') {
  const commands = new Map(), spawned = [], errors = [];
  const tools = path.resolve('tools with spaces');
  const document = { uri: { fsPath: path.resolve('models with spaces/model.cfr') }, languageId: 'clafer', isUntitled: false, isDirty: false };
  const config = { get: (key, fallback) => key === 'toolsPath' ? tools : key === 'languageServer' ? false
    : settings[key] ?? defaults['clafer.' + key]?.default ?? fallback };
  const disposable = { dispose() {} };
  const vscode = {
    workspace: { getConfiguration: () => config, onDidChangeConfiguration: () => disposable,
      onDidSaveTextDocument: () => disposable, onDidCloseTextDocument: () => disposable },
    window: { activeTextEditor: { document }, createOutputChannel: () => ({ ...disposable, appendLine() {}, show() {}, error() {} }),
      showErrorMessage: (message) => { errors.push(message); return Promise.resolve(); } },
    commands: { registerCommand: (name, callback) => { commands.set(name, callback); return disposable; } },
    languages: { createDiagnosticCollection: () => disposable, registerDocumentSymbolProvider: () => disposable },
    SymbolKind: {},
  };
  const context = { module: { exports: {} }, process: { platform, env: { PATH: '' } }, require: (name) => {
    if (name === 'vscode') return vscode;
    if (name === 'vscode-languageclient/node') return {};
    if (name === './clafer') return require('../clafer.js');
    if (name === 'fs') return { existsSync: (file) => available.includes(path.basename(file)), statSync: () => ({ isFile: () => true }), realpathSync: (file) => file };
    if (name === 'child_process') return { spawn: (file, args, options) => {
      spawned.push({ file, args: Array.from(args), options });
      return Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    } };
    return require(name);
  } };
  vm.runInNewContext(source, context);
  context.module.exports.activate({ subscriptions: [] });
  return { commands, spawned, errors, tools };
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
