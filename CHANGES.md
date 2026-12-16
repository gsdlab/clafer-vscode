# Release 0.6.1 unreleased

* Use the Java compiler `claferc` for compilation and validation by default. Generate Alloy, HTML and explicit Clafer without the legacy JavaScript export; source-based instance generation and user argument overrides are preserved. When `claferc.jar` is installed, launch it directly with Java, including on Windows. An explicit `clafer.compiler` setting selects the older Haskell compiler when needed.

Earlier release notes are in [CHANGELOG.md](CHANGELOG.md).
