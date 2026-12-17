// Run the shipped extension in an isolated, real VS Code desktop.
const assert = require('node:assert/strict');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { runTests } = require('@vscode/test-electron');
const root = path.resolve(__dirname, '../..');
const version = '1.151.0';

async function main() {
  assert.ok(process.env.CLAFER_TOOLS, 'Set CLAFER_TOOLS to a Java release bundle');
  // macOS TMPDIR leaves too little room for VS Code's Unix-domain socket path.
  const temporaryRoot = process.platform === 'darwin' ? '/tmp' : os.tmpdir();
  const work = fsSync.realpathSync.native(await fs.mkdtemp(path.join(temporaryRoot, 'clafer host ')));
  const results = path.join(root, 'test-results', 'extension-host');
  await fs.rm(results, { recursive: true, force: true });
  await fs.mkdir(results, { recursive: true });
  try {
    const bundle = path.join(work, 'Java tools');
    await fs.cp(path.resolve(process.env.CLAFER_TOOLS), bundle, { recursive: true });
    for (const name of ['claferc.jar', 'clafersg.jar', 'clafer-ls.jar', 'alloy6.2.0.jar']) await fs.access(path.join(bundle, name));
    for (const tool of ['clafer', 'clafer.cmd', 'clafer.exe', 'claferIG', 'claferIG.cmd', 'claferIG.exe']) {
      await assert.rejects(fs.access(path.join(bundle, tool)), { code: 'ENOENT' },
        'Java release bundle must not include Haskell executable ' + tool);
    }
    const attempts = path.join(work, 'haskell-attempts');
    const trapBody = process.platform === 'win32'
      ? '@echo off\r\necho attempted>>"%CLAFER_SMOKE_ATTEMPTS%"\r\nexit /b 86\r\n'
      : '#!/bin/sh\nprintf "attempted\\n" >> "$CLAFER_SMOKE_ATTEMPTS"\nexit 86\n';
    const traps = {};
    for (const name of ['clafer', 'claferIG']) {
      const target = path.join(bundle, process.platform === 'win32' ? name + '.cmd' : name);
      await fs.writeFile(target, trapBody, { mode: 0o755 });
      if (process.platform !== 'win32') await fs.chmod(target, 0o755);
      traps[name] = target;
    }
    const trap = traps.clafer;
    const env = { ...process.env, PATH: bundle + path.delimiter + (process.env.PATH || ''),
      CLAFER_SMOKE_ATTEMPTS: attempts,
      JAVA_TOOL_OPTIONS: `-Dclafer.executable="${trap}"`, CLAFER_SMOKE_RESULTS: results };
    delete env.JDK_JAVA_OPTIONS; delete env._JAVA_OPTIONS; delete env.ELECTRON_RUN_AS_NODE;
    const probe = path.join(work, 'CompilerProbe.java');
    await fs.writeFile(probe, 'class CompilerProbe { public static void main(String[] args) throws Exception { System.exit(new ProcessBuilder(System.getProperty("clafer.executable")).start().waitFor()); }}');
    const control = spawnSync('java', [probe], { env, encoding: 'utf8', timeout: 60000 });
    assert.equal(control.status, 86, control.stderr);
    assert.match(await fs.readFile(attempts, 'utf8'), /attempted/);
    await fs.unlink(attempts);
    const igControl = process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/c', 'call', traps.claferIG], { env, encoding: 'utf8', timeout: 15000 })
      : spawnSync(traps.claferIG, [], { env, encoding: 'utf8', timeout: 15000 });
    assert.equal(igControl.status, 86, igControl.stderr);
    assert.match(await fs.readFile(attempts, 'utf8'), /attempted/);
    await fs.unlink(attempts);
    for (const profile of ['compiler', 'language-server']) {
      const workspace = path.join(work, profile + ' workspace');
      await fs.mkdir(path.join(workspace, '.vscode'), { recursive: true });
      const userData = path.join(work, profile + ' user');
      const workspaceSettings = {
        'clafer.toolsPath': bundle, 'clafer.languageServer': profile === 'language-server',
        'clafer.compileOnSave': profile === 'compiler',
        'security.workspace.trust.enabled': false,
        'extensions.autoUpdate': false, 'update.mode': 'none', 'telemetry.telemetryLevel': 'off',
      };
      if (profile === 'compiler') {
        await fs.mkdir(path.join(userData, 'User'), { recursive: true });
        await fs.writeFile(path.join(userData, 'User', 'settings.json'), JSON.stringify({
          'clafer.clafersgBackend': 'z3',
          'clafer.claferIGArguments': ['--scope', '1'],
        }));
        workspaceSettings['clafer.claferIGArguments'] = ['--scope', '2'];
      }
      await fs.writeFile(path.join(workspace, '.vscode', 'settings.json'), JSON.stringify(workspaceSettings));
      try {
        await runTests({ version, extensionDevelopmentPath: root,
          extensionTestsPath: path.join(__dirname, 'suite.cjs'),
          extensionTestsEnv: { ...env, CLAFER_SMOKE_PROFILE: profile, CLAFER_SMOKE_BUNDLE: bundle },
          launchArgs: [workspace, '--user-data-dir=' + userData,
            '--extensions-dir=' + path.join(work, profile + ' extensions'), '--disable-extensions',
            '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-gpu', '--no-sandbox'],
        });
      } finally {
        await fs.cp(path.join(userData, 'logs'), path.join(results, profile + '-logs'), { recursive: true }).catch(() => {});
      }
      const report = JSON.parse(await fs.readFile(path.join(results, profile + '.json'), 'utf8'));
      assert.equal(report.profile, profile);
      assert.equal(report.status, 'passed', report.error);
      await assert.rejects(fs.access(attempts), { code: 'ENOENT' }, 'The extension invoked a blocked Haskell executable');
    }
  } finally {
    await fs.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
