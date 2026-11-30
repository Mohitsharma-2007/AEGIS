<!-- aegis-harness-v2.2 -->
---
name: agent-browser-desktop
description: Live Agent Browser & Agent Desktop operation with inline chat preview, Capture Screen, and Human Take Control handoff.
---
1. For web tasks needing interaction, open the URL with `browser_open`, inspect `@bN` refs via `browser_snapshot`, and act step by step.
2. For Windows desktop tasks, capture UIA tree with `desktop_snapshot` and screen state with `desktop_capture_screen`.
3. Respect Human Take Control mode whenever the user clicks Take Control in the inline preview HUD.