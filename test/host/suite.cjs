const assert = require('node:assert/strict');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const vscode = require('vscode'); // Supplied by the real extension host; never mocked.
const { setTimeout: delay } = require('node:timers/promises');
const alloyTerminal = require('./alloy-terminal.cjs');

function samePath(a, b) {
  const canonical = value => {
    try { value = fsSync.realpathSync.native(value); } catch {}
    return process.platform === 'win32' ? value.toLowerCase() : value;
  };
  return canonical(a) === canonical(b);
}

async function until(action, description) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) { const value = await action(); if (value) return value; await delay(100); }
  throw new Error('Timed out: ' + description);
}
async function replace(document, text, save = true) {
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), text);
  assert.ok(await vscode.workspace.applyEdit(edit));
  if (save) assert.ok(await document.save());
}
const errors = uri => vscode.languages.getDiagnostics(uri).filter(d => d.severity === vscode.DiagnosticSeverity.Error);

exports.run = async function () {
  const profile = process.env.CLAFER_SMOKE_PROFILE;
  const workspace = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const report = { profile, editor: vscode.version, status: 'failed', checks: [] };
  const mark = name => { report.checks.push(name); console.log('Passed: ' + name); };
  const model = path.join(workspace, 'model.cfr');
  const library = path.join(workspace, 'library.cfr');
  const valid = '//# OPTIONS --import=library.cfr\n// résumé\nA : Base\n';
  await fs.writeFile(library, 'abstract Base\n  child ?\n');
  await fs.writeFile(model, valid);
  try {
    const document = await vscode.workspace.openTextDocument(model);
    await vscode.window.showTextDocument(document);
    assert.equal(document.languageId, 'clafer');
    await until(() => vscode.extensions.getExtension('gsdlab.clafer-syntax')?.isActive, 'language activation');
    assert.ok((await vscode.commands.getCommands()).includes('clafer.compile'));
    mark('language activation and command registration');
    if (profile === 'compiler') {
      // Opening the document must be sufficient to activate the extension; saving uses its actual event listener.
      await replace(document, valid + 'B ?\n');
      for (const suffix of ['als', 'html', 'des.cfr']) {
        await until(() => fs.readFile(path.join(workspace, 'model.' + suffix), 'utf8').then(s => s.includes('B'), () => false), 'compile-on-save ' + suffix);
      }
      assert.equal(errors(document.uri).length, 0);
      await assert.rejects(fs.access(path.join(workspace, 'model.js')), { code: 'ENOENT' });
      mark('compile-on-save with imports, native outputs and no JavaScript export');
      const imported = await vscode.workspace.openTextDocument(library);
      await replace(imported, 'abstract Base : Missing\n');
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('clafer.compile');
      await until(() => errors(document.uri).some(d => d.relatedInformation?.some(r => samePath(r.location.uri.fsPath, imported.uri.fsPath))), 'diagnostic navigation to imported file');
      await until(() => errors(imported.uri).some(d => d.message.includes('Missing')), 'imported-file Problems diagnostic');
      const diagnostic = errors(imported.uri).find(d => d.message.includes('Missing'));
      assert.equal(diagnostic.range.start.line, 0);
      assert.equal(imported.getText(diagnostic.range), 'Missing');
      mark('build diagnostics in Problems with imported-file navigation');
      await replace(imported, 'abstract Base\n  child ?\n');
      await vscode.commands.executeCommand('clafer.compile');
      await until(() => !errors(document.uri).length && !errors(imported.uri).length, 'clear previous build diagnostics');
      mark('successful rebuild clears imported and root diagnostics');
      const compiledAlloy = await fs.readFile(path.join(workspace, 'model.als'), 'utf8');
      assert.ok(compiledAlloy.includes('run show'), 'Plain compile must emit run show before testing --validate');
      await fs.unlink(path.join(workspace, 'model.als'));
      await vscode.commands.executeCommand('clafer.validate');
      const alloy = await until(() => fs.readFile(path.join(workspace, 'model.als'), 'utf8')
        .then(s => s.includes('pred show') && s, () => false), 'validated Alloy output');
      assert.ok(!alloy.includes('run show'), 'Validate must pass --validate rather than just compile');
      mark('Compile and Validate with the real bundled Alloy validator');
      await alloyTerminal.verify(workspace, process.env.CLAFER_SMOKE_BUNDLE, mark);
    } else {
      const symbols = await until(async () => {
        const list = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', document.uri);
        return list?.some(s => s.name === 'A') && list;
      }, 'language-server outline');
      assert.ok(symbols.length);
      const definitions = await until(async () => {
        const list = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', document.uri, new vscode.Position(2, 5));
        return list?.length && list;
      }, 'imported definition through the language client');
      assert.ok(definitions.some(d => samePath((d.uri || d.targetUri).fsPath, library)));
      mark('real language client outline and imported definition');
      await replace(document, 'A : Missing\n', false);
      await until(() => errors(document.uri).some(d => d.message.includes('Missing')), 'unsaved live diagnostic');
      await replace(document, valid, false);
      await until(() => errors(document.uri).length === 0, 'clear live diagnostic after correction');
      mark('unsaved edits update Problems without a build');
      await vscode.commands.executeCommand('clafer.restartServer');
      await replace(document, 'A : AfterRestart\n', false);
      await until(() => errors(document.uri).some(d => d.message.includes('AfterRestart')), 'diagnostics after language-server restart');
      await replace(document, valid, false);
      await until(() => errors(document.uri).length === 0, 'clear diagnostic after restart');
      mark('language-server restart and recovery');
    }
    report.status = 'passed';
  } catch (error) { report.error = String(error.stack || error); throw error; }
  finally {
    await fs.writeFile(path.join(process.env.CLAFER_SMOKE_RESULTS, profile + '.json'), JSON.stringify(report, null, 2) + '\n');
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  }
};
