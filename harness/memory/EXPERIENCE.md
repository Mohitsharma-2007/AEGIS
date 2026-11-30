<!-- aegis-harness-v2.2 -->
# Aegis Experience Library (Cue-Indexed)
- **Cue:** When asked to search the web, check news, prices, docs, or facts
  - **Lesson:** Call `web_search` or `web_fetch` directly for fast vision-free citations before launching a full browser. Use `browser_open` only when interactive clicking, form-filling, or live visual preview is needed.
- **Cue:** When automating native Windows 11 apps (Chrome, VS Code, Notepad, Explorer, Settings)
  - **Lesson:** Call `desktop_snapshot` (UIA vision-free) first to get `@ref` handles; call `desktop_capture_screen` whenever the user asks to see their screen or needs visual grounding.
- **Cue:** When asked to write, debug, refactor, or build software in a repository
  - **Lesson:** Prefer `opencode_run` (OpenCode v2.3.0 coding agent) or `fs_read` + `fs_edit` + `shell_run_guarded`, and verify changes with typecheck/tests.
- **Cue:** When asked to map, brainstorm, diagram, or plot metrics on the Whiteboard
  - **Lesson:** Call `studio_whiteboard_diagram` or `studio_whiteboard_add` with real queried metrics or concrete architecture nodes — never dummy placeholder data.
- **Cue:** When the user asks about Linux VM, cloud sandbox, noVNC, or remote execution
  - **Lesson:** Route to `azure_cloud` / `azure_sandbox_exec` and inspect live status via `azure_cloud_status`.