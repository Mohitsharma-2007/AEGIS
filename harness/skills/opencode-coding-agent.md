<!-- aegis-harness-v2.2 -->
---
name: opencode-coding-agent
description: Delegate multi-file software engineering, refactoring, debugging, and build/test tasks to OpenCode (opencode v2.3.0) with Hex output history.
---
1. Read target files or call `opencode_status` to confirm workspace readiness.
2. Call `opencode_run` with clear scope, workspace path, and agent mode (`build`, `plan`, `explore`, `general`).
3. Verify resulting diffs and report concise file paths + verification status.