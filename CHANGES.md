# Release 0.7.1, Unreleased

* For Clafer 0.7.1.

* The solver is called by its project name, [Choco-solver](https://choco-solver.org/), instead of "Choco", in the settings, snippets and README.

* `npm test` finds the language server of a neighbouring `clafer-java` checkout, the new name of `chocosolver`; the old folder name still works.

* README: remove an outdated grammar version, and name the repository clafer-java.

# Release 0.7.0, Dec 31, 2026

* Document the stable containment-path names provided by clafersg 0.7.0 in instance terminals. The extension displays the solver's names directly; declaration navigation and scope commands still use model declaration names ([chocosolver#152](https://github.com/gsdlab/chocosolver/issues/152)).

# Release 0.6.1, Dec 22, 2026

* The jar fallback of the instance commands also passes the optimized MiniSat beside the prover, e.g., `lib/linux-x86_64/libminisat.so`, as the `clafersg` launchers now do, each library if it is there. Alloy solves next, check, fork and config with MiniSat, not the prover.
* The jar fallback of the instance commands passes the optimized MiniSat prover for the current OS and CPU, `lib/<os>-<arch>/` beside `clafersg.jar` (also on Windows: `lib/windows-x86_64/minisatprover.dll`), as the `clafersg` launchers now do, instead of `lib/libminisatprover.so` on Linux and macOS. The extension-host CI installs the release archive `clafer-tools-java-<version>.tar.gz` (`.zip` on Windows), checked against its `.sha256`.
* Exercise **Clafer: Instances (Alloy)** in the real VS Code extension host terminal across static and temporal models (using the `clafersg` launcher when present): verify Alloy is chosen even with `clafer.clafersgBackend` set to `z3`, workspace `clafer.claferIGArguments` (`--scope 2`) overrides user settings, `saveScopes`/`save`/`dot` write artifacts, rerunning replaces the previous terminal, and `q` exits cleanly. Block and check both Haskell `clafer` and `claferIG` executables in the host harness; neither may appear in the Java release bundle.

* Test the real VS Code extension host with the Java release bundle: activation, compile-on-save, imported-file Problems navigation, validation, live language-server features and restart. Haskell compiler invocations are blocked and checked.

* Run Instances (Alloy) with Java clafersg while preserving the command and existing Alloy argument settings. Prefer the solver launcher within each tools folder so its Java options and native solver setup are preserved; use the jar as a fallback. Exercise both paths with static and temporal Alloy sessions in CI.
* Compile and **Compile and Validate** also prefer the `claferc` launcher (`claferc.cmd` on Windows, run through `cmd.exe` with its arguments quoted) within each tools folder, and use `claferc.jar` with Java only as a fallback.

* Recognize Java build diagnostics in `file:line:column: message` form, including imported files, Windows paths and URLs. Build errors appear in Problems with source navigation when the language server is disabled or unavailable; successful rebuilds clear them. Legacy multiline diagnostics remain supported.

* Use the Java compiler `claferc` for compilation and validation by default. Generate Alloy, HTML and explicit Clafer without the legacy JavaScript export; source-based instance generation and user argument overrides are preserved. When only `claferc.jar` is installed, launch it directly with Java, including on Windows. An explicit `clafer.compiler` setting selects the older Haskell compiler when needed.

Earlier release notes are in [CHANGELOG.md](CHANGELOG.md).
