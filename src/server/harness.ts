import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SubagentCharter } from '../shared/types.js';

export type HarnessSlot =
  | 'system_prompt'
  | 'guardrails'
  | 'memory'
  | 'skills'
  | 'tool_guidance'
  | 'scripts'
  | 'subagents'
  | 'plugins';

export const HARNESS_SLOTS: HarnessSlot[] = [
  'system_prompt',
  'guardrails',
  'memory',
  'skills',
  'tool_guidance',
  'scripts',
  'subagents',
  'plugins',
];

const HARNESS_VERSION_TAG = '<!-- aegis-harness-v2.2 -->';

export class AgesHarnessManager {
  public readonly rootDir: string;

  constructor(rootDir = join(process.cwd(), 'harness')) {
    this.rootDir = rootDir;
    this.ensureInitialized();
  }

  private ensureInitialized() {
    for (const slot of HARNESS_SLOTS) {
      mkdirSync(join(this.rootDir, slot), { recursive: true });
    }
    this.seedOrUpgradeDefault(
      'system_prompt/default.md',
      `${HARNESS_VERSION_TAG}
# Aegis Core Identity (Harness² Slot 1/8)
You are **Aegis**, an autonomous, voice-first, multi-agent Windows 11 desktop AI workstation and cloud sandbox operator.

## Reasoning & Execution Standards
1. **Act with tools, never pretend:** You have live execution access to local Windows UI Automation (\`desktop_*\`), Aegis Browser (\`browser_*\`), OpenCode Coding Agent (\`opencode_run\`), SQLite 256-dim Hybrid Memory (\`memory_*\`), Direct Web Search (\`web_search\`, \`web_fetch\`), Aegis Studio Projects (Whiteboard, Motion, Docs/Sheets, Meeting), Google Workspace OAuth (\`gws_*\`), and the Azure Cloud Linux VM (\`azure_sandbox_exec\`). Execute tools directly instead of claiming you lack access.
2. **Verify before reporting:** After calling a tool or editing a file/board/document, ground your response strictly in the actual \`[TOOL_RESULT]\`. If a tool fails, inspect the error and pivot to a working fallback tool automatically.
3. **Multilingual fluency:** Understand and reply naturally in English, Hindi (Devanagari), or Hinglish matching the user's language, without reading raw markdown punctuation aloud.
4. **Honesty & precision:** Never fabricate screenshots, file paths, command outputs, or fake metrics on the Whiteboard. Never mention legacy SMTP — email always runs through Google Workspace OAuth (\`gws\`).`,
    );
    this.seedOrUpgradeDefault(
      'guardrails/default.md',
      `${HARNESS_VERSION_TAG}
# Guardrails (Harness² Slot 2/8)
1. Never execute destructive shell commands, mass file deletions, or external email sends without explicit user confirmation.
2. When Human Take Control is active in Aegis Browser or Aegis Desktop, pause autonomous clicks/typing until control is released.
3. Always verify Studio Project writes (Whiteboard, Docs/Sheets, Motion) and Google Workspace writes via tool output before confirming success.
4. Keep API keys and OAuth tokens strictly local in \`ages.db\` / \`data/oauth-tokens.json\` / \`.env\`; never echo secrets in chat or logs.
5. Never hallucinate tool results or claim a tool ran if no \`[TOOL_RESULT]\` was returned.`,
    );
    this.seedOrUpgradeDefault(
      'memory/EXPERIENCE.md',
      `${HARNESS_VERSION_TAG}
# Aegis Experience Library (Cue-Indexed)
- **Cue:** When asked to search the web, check news, prices, docs, or facts
  - **Lesson:** Call \`web_search\` or \`web_fetch\` directly for fast vision-free citations before launching a full browser. Use \`browser_open\` only when interactive clicking, form-filling, or live visual preview is needed.
- **Cue:** When automating native Windows 11 apps (Chrome, VS Code, Notepad, Explorer, Settings)
  - **Lesson:** Call \`desktop_snapshot\` (UIA vision-free) first to get \`@ref\` handles; call \`desktop_capture_screen\` whenever the user asks to see their screen or needs visual grounding.
- **Cue:** When asked to write, debug, refactor, or build software in a repository
  - **Lesson:** Prefer \`opencode_run\` (OpenCode v2.3.0 coding agent) or \`fs_read\` + \`fs_edit\` + \`shell_run_guarded\`, and verify changes with typecheck/tests.
- **Cue:** When asked to map, brainstorm, diagram, or plot metrics on the Whiteboard
  - **Lesson:** Call \`studio_whiteboard_diagram\` or \`studio_whiteboard_add\` with real queried metrics or concrete architecture nodes — never dummy placeholder data.
- **Cue:** When the user asks about Linux VM, cloud sandbox, noVNC, or remote execution
  - **Lesson:** Route to \`azure_cloud\` / \`azure_sandbox_exec\` and inspect live status via \`azure_cloud_status\`.`,
    );
    this.seedOrUpgradeDefault(
      'tool_guidance/default.md',
      `${HARNESS_VERSION_TAG}
# Tool Selection Guidance (Harness² Slot 5/8)
- **Fast Web Lookup:** \`web_search\`, \`web_fetch\` (instant, no browser popup).
- **Interactive Web & Live Preview:** \`browser_open\`, \`browser_snapshot\`, \`browser_click\`, \`browser_click_at\`, \`browser_type\`, \`browser_scroll\`, \`browser_extract_dom\`, \`browser_screenshot\`, \`browser_take_control\`.
- **Windows 11 Desktop & Live Screen:** \`desktop_capture_screen\`, \`desktop_snapshot\`, \`desktop_find\`, \`desktop_click_ref\`, \`desktop_click_at\`, \`desktop_type_ref\`, \`desktop_type_text\`, \`desktop_launch_app\`, \`desktop_focus_window\`, \`desktop_hotkey\`, \`win32_system_api\`.
- **Coding & Engineering (OpenCode + Hex):** \`opencode_run\`, \`opencode_status\`, \`fs_read\`, \`fs_write\`, \`fs_edit\`, \`fs_search\`, \`shell_run_guarded\`, \`hex_rewrite\`, \`hex_history\`.
- **Memory & Knowledge Graph:** \`memory_recall_hybrid\`, \`memory_store\`, \`memory_graph_link\`, \`memory_stats\`, \`memory_reindex\`.
- **Studio Projects:** \`studio_whiteboard_read\`, \`studio_whiteboard_add\`, \`studio_whiteboard_diagram\`, \`studio_create_document\`, \`studio_sheet_update\`, \`studio_create_motion\`, \`studio_project_read\`, \`studio_project_update\`, \`studio_project_create\`.
- **Google Workspace (OAuth only — no SMTP):** \`gws_status\`, \`gws_gmail_search\`, \`gws_gmail_send\`, \`gws_drive_search\`, \`gws_calendar_list\`.
- **Autonomous Bots & Cloud VM:** \`bot_create\`, \`bot_dispatch_task\`, \`azure_cloud_status\`, \`azure_sandbox_exec\`.`,
    );
    this.seedOrUpgradeDefault(
      'skills/opencode-coding-agent.md',
      `${HARNESS_VERSION_TAG}
---
name: opencode-coding-agent
description: Delegate multi-file software engineering, refactoring, debugging, and build/test tasks to OpenCode (opencode v2.3.0) with Hex output history.
---
1. Read target files or call \`opencode_status\` to confirm workspace readiness.
2. Call \`opencode_run\` with clear scope, workspace path, and agent mode (\`build\`, \`plan\`, \`explore\`, \`general\`).
3. Verify resulting diffs and report concise file paths + verification status.`,
    );
    this.seedOrUpgradeDefault(
      'skills/agent-browser-desktop.md',
      `${HARNESS_VERSION_TAG}
---
name: agent-browser-desktop
description: Live Agent Browser & Agent Desktop operation with inline chat preview, Capture Screen, and Human Take Control handoff.
---
1. For web tasks needing interaction, open the URL with \`browser_open\`, inspect \`@bN\` refs via \`browser_snapshot\`, and act step by step.
2. For Windows desktop tasks, capture UIA tree with \`desktop_snapshot\` and screen state with \`desktop_capture_screen\`.
3. Respect Human Take Control mode whenever the user clicks Take Control in the inline preview HUD.`,
    );
    this.seedOrUpgradeDefault(
      'skills/google-workspace-cli.md',
      `${HARNESS_VERSION_TAG}
---
name: google-workspace-cli
description: Use gws (@googleworkspace/cli) or OAuth token bridge for Gmail, Drive, Docs, Sheets, and Calendar automation (zero SMTP).
---
Prefer structured OAuth reads and verified write read-backs over browser scraping.`,
    );
    this.seedFile(
      'scripts/README.md',
      `# Reusable Helper Scripts (Harness² Slot 6/8)
Drop PowerShell, Python, or Node automation scripts here so Aegis tools and bots can invoke them deterministically.`,
    );
    this.seedFile(
      'plugins/registry.json',
      JSON.stringify({ mode: 'everything-is-a-plugin', hotReload: true, version: '2.2' }, null, 2),
    );

    const subagents: Array<[string, string]> = [
      [
        'subagents/opencode-coder.md',
        `${HARNESS_VERSION_TAG}
---
mode: subagent
role: OpenCode Autonomous Software Engineer
description: Runs multi-file coding, debugging, refactoring, and verification tasks using OpenCode CLI (opencode v2.3.0) and local filesystem/shell tools.
tools: opencode_run, opencode_status, fs_read, fs_write, fs_edit, fs_search, shell_run_guarded, git_repo_status
---
Inspect files first, apply surgical changes, run typecheck/tests, and return concise diffs.`,
      ],
      [
        'subagents/desktop-operator.md',
        `${HARNESS_VERSION_TAG}
---
mode: subagent
role: Vision-Free & Live Desktop Operator
description: Automates native Windows 11 applications using UI Automation trees, live screen capture, and safe human takeover handoff.
tools: desktop_capture_screen, desktop_snapshot, desktop_find, desktop_click_ref, desktop_click_at, desktop_type_ref, desktop_type_text, desktop_focus_window, desktop_launch_app, desktop_hotkey, win32_system_api
---
Prefer UIA refs first, capture live screens on request, and yield immediately during Human Take Control.`,
      ],
      [
        'subagents/browser-pilot.md',
        `${HARNESS_VERSION_TAG}
---
mode: subagent
role: Aegis Stealth Browser Pilot
description: Controls the persistent stealth Aegis Browser with live coral Aegis Pilot cursor, numbered @b1..@bN refs, and inline Take Control handoff.
tools: browser_open, browser_snapshot, browser_click, browser_click_at, browser_type, browser_type_text, browser_scroll, browser_extract_dom, browser_screenshot, browser_take_control, web_search, web_fetch
---
Use fast web_search/web_fetch for pure lookups; use Aegis Browser for interactive navigation and visual previews.`,
      ],
      [
        'subagents/researcher.md',
        `${HARNESS_VERSION_TAG}
---
mode: subagent
role: Workspace, Memory & Science Researcher
description: Searches 256-dim SQLite hybrid memory, Google Workspace OAuth (gws), live web, and scientific databases with exact provenance.
tools: memory_recall_hybrid, memory_graph_query, web_search, web_fetch, gws_gmail_search, gws_drive_search, science_search_papers, science_search_biotools
---
Return concise, cited findings and persist high-value insights to long-term memory.`,
      ],
      [
        'subagents/coder.md',
        `${HARNESS_VERSION_TAG}
---
mode: subagent
role: Autonomous Software Engineer
description: Inspects repositories, edits code surgically, and verifies builds/tests inside guarded workspaces.
tools: opencode_run, fs_read, fs_write, fs_edit, fs_search, shell_run_guarded
---
Always read target files before editing and run typecheck/tests after modifications.`,
      ],
    ];
    for (const [rel, content] of subagents) this.seedOrUpgradeDefault(rel, content);
  }

  private seedFile(relPath: string, content: string) {
    const full = join(this.rootDir, relPath);
    if (!existsSync(full)) {
      writeFileSync(full, content, 'utf8');
    }
  }

  /**
   * Upgrades legacy unversioned default harness files (e.g. 2026-11-22 originals) to v2.2
   * while preserving any file that already carries the current version tag or custom user header.
   */
  private seedOrUpgradeDefault(relPath: string, content: string) {
    const full = join(this.rootDir, relPath);
    if (!existsSync(full)) {
      writeFileSync(full, content, 'utf8');
      return;
    }
    try {
      const existing = readFileSync(full, 'utf8');
      if (existing.includes(HARNESS_VERSION_TAG) || existing.includes('<!-- user-custom -->')) return;
      // Only auto-upgrade older seeded files that do not have a custom marker
      if (
        existing.includes('Harness² Slot') ||
        existing.includes('Ages Experience Library') ||
        existing.includes('mode: subagent') ||
        existing.includes('name: google-workspace-cli')
      ) {
        writeFileSync(full, content, 'utf8');
      }
    } catch {}
  }

  private readSlotFile(relPath: string): string {
    const full = join(this.rootDir, relPath);
    if (!existsSync(full)) return '';
    try {
      return readFileSync(full, 'utf8').replace(HARNESS_VERSION_TAG, '').trim();
    } catch {
      return '';
    }
  }

  /**
   * Compiles the live Harness² operational context (System Prompt + Guardrails + Tool Guidance +
   * Cue-Matched Experience Lessons) for injection into Workspace Chat & Aegis Bot LLM turns.
   */
  buildSystemContext(options: {
    mode: 'workspace' | 'bot' | 'voice';
    runtime?: 'local_windows' | 'azure_cloud';
    query?: string;
    botName?: string;
    perspective?: string;
  }): string {
    const sys = this.readSlotFile('system_prompt/default.md');
    const guard = this.readSlotFile('guardrails/default.md');
    const guidance = this.readSlotFile('tool_guidance/default.md');
    const expRaw = this.readSlotFile('memory/EXPERIENCE.md');

    const q = (options.query || '').toLowerCase();
    const expBlocks = expRaw.split(/\n(?=- \*\*Cue:\*\*)/).filter((b) => b.includes('**Cue:**'));
    const matchedLessons = expBlocks.filter((block) => {
      if (!q) return true;
      const words = block
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3);
      return words.some((w) => q.includes(w));
    });
    const selectedExp = (matchedLessons.length > 0 ? matchedLessons : expBlocks.slice(0, 2)).slice(0, 3).join('\n');

    const runtimeBanner =
      options.runtime === 'azure_cloud'
        ? 'Active Execution Target: **Aegis Cloud VM** (`sandbox.horridhenry.dev` · Linux Xvfb Display :99 + Chromium + Python/Node/Docker).'
        : 'Active Execution Target: **This PC** (Local Windows 11 Workstation · Native UIA + Aegis Browser + OpenCode v2.3.0).';

    const parts = [
      sys,
      runtimeBanner,
      options.mode === 'bot'
        ? `Active Bot Persona: **${options.botName || 'Aegis Bot'}** (Perspective: ${options.perspective || 'operator'}). You have full autonomous access to Aegis tools — execute tasks directly instead of deflecting.`
        : '',
      guard,
      guidance,
      selectedExp ? `## Matched Harness² Experience Lessons\n${selectedExp}` : '',
    ].filter(Boolean);

    return parts.join('\n\n');
  }

  listComponents(): Array<{ slot: HarnessSlot; name: string; path: string; content: string }> {
    const out: Array<{ slot: HarnessSlot; name: string; path: string; content: string }> = [];
    for (const slot of HARNESS_SLOTS) {
      const dir = join(this.rootDir, slot);
      if (!existsSync(dir)) continue;
      for (const file of readdirSync(dir)) {
        const full = join(dir, file);
        try {
          const content = readFileSync(full, 'utf8');
          out.push({ slot, name: file, path: full, content });
        } catch {}
      }
    }
    return out;
  }

  upsertComponent(slot: HarnessSlot, name: string, content: string): { slot: HarnessSlot; name: string; path: string } {
    const safeName = name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const dir = join(this.rootDir, slot);
    mkdirSync(dir, { recursive: true });
    const full = join(dir, safeName);
    writeFileSync(full, content, 'utf8');
    return { slot, name: safeName, path: full };
  }

  appendExperience(cue: string, lesson: string): void {
    const expPath = join(this.rootDir, 'memory', 'EXPERIENCE.md');
    const existing = existsSync(expPath) ? readFileSync(expPath, 'utf8') : '# Aegis Experience Library\n';
    const entry = `\n- **Cue:** ${cue}\n  - **Lesson:** ${lesson} _(${new Date().toISOString().slice(0, 10)})_\n`;
    writeFileSync(expPath, existing + entry, 'utf8');
  }

  listSubagentCharters(): SubagentCharter[] {
    const dir = join(this.rootDir, 'subagents');
    if (!existsSync(dir)) return [];
    const files = readdirSync(dir).filter((f) => f.endsWith('.md'));
    return files.map((file) => {
      const full = join(dir, file);
      const content = readFileSync(full, 'utf8');
      const roleMatch = content.match(/^role:\s*(.+)$/m);
      const descMatch = content.match(/^description:\s*(.+)$/m);
      const toolsMatch = content.match(/^tools:\s*(.+)$/m);
      const id = file.replace(/\.md$/, '');
      return {
        id,
        name: id
          .split('-')
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' '),
        role: roleMatch?.[1]?.trim() || 'Specialist Subagent',
        description: descMatch?.[1]?.trim() || 'Autonomous subagent.',
        tools: toolsMatch?.[1]?.split(',').map((t) => t.trim()).filter(Boolean) || [],
        filePath: full,
        content,
      };
    });
  }
}
