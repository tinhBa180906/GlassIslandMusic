# GlassIsland Live Activities for VS Code & Cursor

Zero-dependency VS Code & Cursor extension that streams live build tasks, long-running terminal / AI agent commands, workspace compiler errors, and debug sessions directly to **GlassIsland Music** (`http://127.0.0.1:17845`).

## 1-Click Install (Windows PowerShell)

```powershell
powershell -ExecutionPolicy Bypass -File .\integrations\vscode-glassisland\install.ps1
```

Then reload VS Code / Cursor (`Ctrl+Shift+P` -> **Developer: Reload Window**).

## Features
- **Tasks & Builds:** Automatically displays running tasks and pass/fail exit codes.
- **Terminal & AI Agent Commands:** Filters trivial commands (`cd`, `ls`, `dir`, `cls`, `pwd`, etc.) and surfaces any command running `>= 2.0s`.
- **Workspace Compiler Diagnostics:** Debounced (`800ms`) error counter showing top file name; clears automatically at 0 errors.
- **Debug Sessions:** Surfaces active debug sessions (`Debugging · <Session>`).
- **Silent Offline Backoff:** Zero popup spam when GlassIsland Music is closed (`5s -> 15s -> 30s` backoff).
