# Clafer for VS Code

Syntax highlighting for [Clafer](https://www.clafer.org) (`.cfr` files): keywords, operators, comments, and number and string literals,
the Clafer language server (errors as you type, the outline, go to definition, references, hovers, completion and rename),
compilation, and the instance generators. Also provides:

* comment toggling (`Ctrl+/`), bracket matching and auto-closing,
* folding of nested clafers by indentation,
* the outline of the clafers of a model, in the Outline view, breadcrumbs and **Go to Symbol in Editor** (`Ctrl+Shift+O`): from the language server, or by the layout of the model without it,
* word selection that treats identifiers like `x'` as one word,
* snippets: `abstract`, `super`, `ref`, `refbag`, `xor`/`or`/`mux`/`opt`, `enum`, `constraint`, `assert`, `goal`, `some`/`no`/`one`/`lone`, `all`, `if`, `let`, `statemachine`, `transition`, `guarded`, `initial`/`final`, `each`/`together` (the clock of `:=`), `initially`, `scenario`, `next`, `never`/`sometime`/`lonce`/`always`, `must`, `choco`, `alloy`, and the directives `options` (also with the integer range: `intrange`, and the decimal digits: `decimaldigits`), `fragment` and `summary`,
* highlighting of Clafer in Markdown code blocks (` ```clafer ` and ` ```{.clafer …} `, as in ClaferWiki pages),
* an icon for `.cfr` files (shown when your file icon theme has none for Clafer).

The highlighting follows the Clafer grammar (`clafer.cf`), including temporal operators, `finalref`/`finaltarget`, and embedded `[alloy| … |]` and `[choco| … |]` blocks (choco blocks are highlighted as JavaScript).

Compiler directives (`//# OPTIONS …`, `//# FRAGMENT`, `//# GRAPH`, `//# STATS`, `//# SUMMARY`) are highlighted only where the compiler recognizes them: `OPTIONS` on the first line of the file, the others alone on a line with no extra whitespace. A directive that is shown as an ordinary comment will be ignored by the compiler. It was originally ported from [Clafer Tools for Sublime Text](https://github.com/gsdlab/ClaferToolsST).

## The language server

The Clafer language server, `clafer-ls.jar` of the [Clafer tools](https://wiselab.uwaterloo.ca/clafer-tools-binary-distributions) 0.7.0 (Java 21 or later), checks the open models as they are edited, with the Java frontend of [clafer-java](https://github.com/gsdlab/clafer-java), and gives:

* the errors, in the model and in the Problems panel; an error in a file that the model imports is shown in that file, and at the start of the model with the file and the position in it,
* the outline,
* **Go to Definition** (`F12`) and **Find All References** (`Shift+F12`) of clafers and of the locals of quantifiers and `let`,
* hovers, with a clafer's declaration,
* completion of the names in scope, and after a `.` of the children of a path,
* **Rename Symbol** (`F2`) of a clafer or a local, in the open models and the files they import.

It runs when `clafer-ls.jar` is in the folder set by `clafer.toolsPath`, next to `clafer-ls` or the selected compiler on `PATH`, and `java` is found; its log is in the Output panel **Clafer Language Server**. **Clafer: Restart Language Server** restarts it. Without it, the errors are the compiler's when a model is saved, and the outline is by the layout of the model.

## Compilation and instance generation

Compilation uses the Java `claferc` compiler from [Clafer Tools](https://wiselab.uwaterloo.ca/clafer-tools-binary-distributions) 0.7.0 (Java 21 or later),
either on `PATH` or in the folder set by `clafer.toolsPath`. Compilation, validation, the language server and both instance commands use the Java bundle. **Clafer: Instances (Alloy)** requires Clafer Tools 0.6.1 or later: 0.6.0 cannot run static Alloy models or all saved compiler options. Select `clafer.compiler: "clafer"` to compile with an older Haskell installation.

* Saving a Clafer model compiles it (setting `clafer.compileOnSave`), and so does **Clafer: Compile** in the Command Palette.
  The compiler's output is in the Output panel **Clafer**. Without the language server, the compiler's errors are shown in the model and in the Problems panel;
  an error in a file that the model imports (`--import`, Clafer 0.5.4) is shown in that file, and at the start of the model with the file and the position in it.
* **Clafer: Compile and Validate** also validates the generated Alloy and explicit Clafer outputs.
* **Clafer: Instances (Alloy)** and **Clafer: Instances (clafersg)** run `clafersg` with explicit Alloy or the configured backend on the model in a terminal. A new run replaces the terminal of the previous run of that generator on that model.
  clafersg uses the backend of the setting `clafer.clafersgBackend`: by default `auto`, which solves a static model with Choco-solver and a temporal model with Alloy, and, since Clafer 0.6.1, a static model with `real` or `double` with Z3.
  **Clafer: Instances (clafersg, Choose Backend)** asks for the backend of one run: `auto`, `choco`, `alloy` or `z3` (Clafer 0.6.1; static and temporal models, with `real`, `double` and unbounded integers).

Settings:

* `clafer.toolsPath`: the folder of the Clafer tools (`claferc`, `clafersg`, `clafer-ls.jar`, `alloy6.2.0.jar`); empty (the default): use the tools on `PATH`.
* `clafer.languageServer`: run the language server (default: on).
* `clafer.languageServerJavaArguments`: the arguments of `java` for the language server, before `-jar`, e.g., `["-Xmx1g"]` (default: none).
* `clafer.compiler`: `claferc` (the default), or `clafer` for a legacy Haskell installation.
* `clafer.arguments`: the arguments of the selected compiler; the model is added at the end. Default: `["-m", "alloy", "-m", "html", "--self-contained", "-m", "clafer"]`, which also writes the rich explicit model (`.des.cfr`).
* `clafer.claferIGArguments`: additional `clafersg` arguments for **Clafer: Instances (Alloy)**. This setting keeps its existing name so saved options still apply. Java Alloy, REPL mode and the source file are selected automatically. Default: `["--diff", "--addtypes"]`: each next instance, or state of a trace, as its changes from the previous one, as in ClaferIDE, and the clafers with their types, e.g., `A : P`.
* `clafer.clafersgBackend`: the backend of clafersg (`--backend`) for **Clafer: Instances (clafersg)**: `auto` (the default), `choco`, `alloy` or `z3`. `auto` passes no `--backend`, so it also works with Clafer Tools 0.6.0; the others need Clafer Tools 0.6.1.
* `clafer.compileOnSave`: compile a model when it is saved (default: on); without the language server, this also shows the compiler's errors.

## Installation

Either build and install a `.vsix` package:

```bash
npx @vscode/vsce package
code --install-extension clafer-syntax-0.7.0.vsix
```

or copy this folder, with its `node_modules` after `npm install --omit=dev`, into `~/.vscode/extensions/` and restart VS Code.

## Testing

`npm test` checks the parsing of the compiler's errors and the outline (`test/compile.mjs`), starts the language server as the extension does and checks its errors and outline (`test/server.mjs`; the jar is `$CLAFER_LS_JAR` or the one built in `../clafer-java/lsp/target`, and the test is skipped without it or `java`), then tokenizes every `.cfr` file under the given directories (by default `../clafer/test/positive`) the way VS Code does and fails if a file ends inside an unclosed comment, string or embedded block, or contains an invalid token:

```bash
npm install
npm test -- ../clafer/test/positive ../ClaferCaseStudies
```

Set `CLAFER_TEST_SOLVER` to a compatible `clafersg.jar` beside its `clafersg` and
`clafersg.cmd` launchers and make Java 21+ available
through `JAVA_HOME` or `PATH` to also exercise static and temporal Alloy sessions
through the registered instance command, using both the launcher and jar fallback.
These checks stub the editor UI and run the resulting command with the real JVM.

CI runs the tests that need no other project on Linux, Windows and Apple Silicon: without
`CLAFER_LS_JAR` and `CLAFER_TEST_SOLVER`, the language server and Alloy session tests are
skipped. Those, the grammar check over clafer's models and the real editor smoke tests below run
in the integration CI of the `clafer-tools` repository, with the Java tools and clafer at the
revisions its submodule pointers name.

### Java compiler default (since 0.6.1)

Compilation and **Compile and Validate** use `claferc` from Clafer Tools 0.6.1 or later. Set `clafer.toolsPath` to the unpacked tools folder, or put it on `PATH`. The default outputs are Alloy, HTML and explicit Clafer; `clafersg` already loads the source `.cfr`, so generating a `.js` file is unnecessary.

Existing `clafer.arguments` overrides are preserved. If yours contains `-m choco`, remove that pair to avoid the legacy JavaScript export path. For an older installation, explicitly select `"clafer.compiler": "clafer"`. **Instances (Alloy)** runs `clafersg --backend alloy --repl` and no longer needs `claferIG`. Existing `clafer.claferIGArguments` overrides are preserved. Compilation, validation and all instance commands prefer the `claferc` and `clafersg` launchers (`claferc.cmd` and `clafersg.cmd` on Windows) within each tools folder, preserving their Java options and native solver setup. They fall back to `claferc.jar` and `clafersg.jar` when that folder has no launcher. Earlier folders still take precedence over later ones. The jar fallback also uses the optimized MiniSat prover and MiniSat installed beside the jar in `lib/<os>-<arch>/`, as the launchers do (e.g., `lib/linux-x86_64/libminisatprover.so` and `libminisat.so`, `lib/macos-arm64/libminisatprover.dylib` and `libminisat.dylib`, `lib/windows-x86_64/minisatprover.dll` and `minisat.dll`).

### Real editor smoke tests

`npm run test:host` launches an isolated VS Code 1.151.0 desktop using the
[official extension test runner](https://code.visualstudio.com/api/working-with-extensions/testing-extension).
Set `CLAFER_TOOLS` to an unpacked Java release bundle (`clafer-tools-<version>/` of
`clafer-tools-java-<version>.tar.gz` or `.zip`) containing `claferc.jar`,
`clafer-ls.jar` and `alloy6.2.0.jar`, with Java 21 on `PATH`. Headless Linux
also needs Xvfb (`xvfb-run -a npm run test:host`). Missing tools fail the run.

The extension activates through a real Clafer document. Separate fresh editor
profiles test compilation with the language server disabled and live language
services with it enabled. Checks cover compile-on-save, native output files,
imported-file Problems and navigation, successful correction, Alloy validation,
unsaved diagnostics, outline, definitions and server restart. The test copies
the tools into a path containing spaces and proves a Haskell compiler tripwire
works before requiring that no editor workflow invokes it. User editor settings
and installed extensions are not reused. Reports and VS Code logs are retained
under `test-results/`; editor interaction uses the real VS Code API rather than
mouse automation. Instance terminals are covered separately by the registered
command checks and real Java Alloy sessions described above.

The integration CI of the `clafer-tools` repository runs them on Linux with the
`clafer-tools-java-<version>` archive built from its clafer-java submodule, checked
against its `.sha256` and unpacked as a user does.

With clafersg 0.7.0, instance trees keep short local labels, while references and
diffs identify objects with containment-path names such as `Rack__cost`.
Repeated anonymous siblings retain numbered labels within a solution or temporal
trace; independent solver runs do not establish shared identities for them.
The extension renders these names directly in the terminal. Model navigation and
scope commands continue to refer to declarations, not instance labels.
