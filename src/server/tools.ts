import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import type { AgesToolDefinition } from '../shared/types.js';
import type { AgesMemoryDB } from './memory.js';
import type { ComputerUseStepDecision, HybridComputerUseEngine } from './computerUse.js';
import type { AgesCustomBrowser } from './browser.js';
import type { GoogleWorkspaceCliBridge } from './gws.js';
import type { AgesHarnessManager } from './harness.js';
import { runCloudVisionOrJson } from './providers.js';
import {
  appendWhiteboardElements,
  normalizePayload,
  resolveTargetWhiteboardProject,
  type WhiteboardChartDatum,
  type WhiteboardChartType,
  type WhiteboardItemKind,
  type WhiteboardTone,
} from './whiteboardAgent.js';
import { buildProceduralFallbackScene, buildSketch2DSpec, matchBuiltin3DScene } from '../shared/threeBrain.js';
import { runFreePiWebFetch, runFreePiWebSearch } from './webSearch.js';
import {
  activateWorkspaceScene,
  executeWin32WindowOp,
  executeWindowsFileTask,
  executeWindowsSystemApi,
  launchWindowsNativeTool,
  matchWindowsNativeTool,
} from './windowsNativeSuite.js';
import { callCloudGemini } from './cloudHarness.js';
import { runGeminiWebTurn, setGeminiWebModel } from './geminiWeb.js';

const execFileAsync = promisify(execFile);

export const AGES_TOOL_CATALOG: AgesToolDefinition[] = [
  // 1. Desktop UIA & Hybrid Computer Use (14 tools)
  { name: 'desktop_snapshot', category: 'desktop_uia', description: 'Capture Windows 11 native UI Automation accessibility tree (@ref) with zero vision cost.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { app: 'string?', skeleton: 'boolean?' } },
  { name: 'desktop_find', category: 'desktop_uia', description: 'Find UI elements by text or role in the active Windows UIA tree.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { query: 'string', app: 'string?' } },
  { name: 'desktop_click_ref', category: 'desktop_uia', description: 'Click an accessibility element by @ref without guessing pixels.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { ref: 'string' } },
  { name: 'desktop_double_click_ref', category: 'desktop_uia', description: 'Double-click an accessibility element by @ref.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { ref: 'string' } },
  { name: 'desktop_type_ref', category: 'desktop_uia', description: 'Type text directly into a UIA input element by @ref.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { ref: 'string', text: 'string' } },
  { name: 'desktop_set_value', category: 'desktop_uia', description: 'Set exact text value on a Windows UIA control.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { ref: 'string', value: 'string' } },
  { name: 'desktop_scroll', category: 'desktop_uia', description: 'Scroll an accessibility container up or down.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { ref: 'string', dy: 'number' } },
  { name: 'desktop_list_windows', category: 'desktop_uia', description: 'List all open desktop application windows on Windows 11.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'desktop_focus_window', category: 'desktop_uia', description: 'Bring a desktop app window into foreground focus.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { app: 'string' } },
  { name: 'desktop_minimize_window', category: 'desktop_uia', description: 'Minimize a specific app window or the active foreground window using Win32 UIA.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { app: 'string?' } },
  { name: 'desktop_maximize_window', category: 'desktop_uia', description: 'Maximize a specific app window or the active foreground window.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { app: 'string?' } },
  { name: 'desktop_restore_window', category: 'desktop_uia', description: 'Restore a minimized/maximized window.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { app: 'string?' } },
  { name: 'desktop_minimize_all', category: 'desktop_uia', description: 'Minimize all open windows to reveal the desktop.', risk: 'write', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'desktop_snap_window', category: 'desktop_uia', description: 'Snap the active or named window to left, right, up, or down.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { side: 'left|right|up|down', app: 'string?' } },
  { name: 'desktop_resize_window', category: 'desktop_uia', description: 'Resize a native application window.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { app: 'string', width: 'number', height: 'number' } },
  { name: 'desktop_launch_app', category: 'desktop_uia', description: 'Launch a Windows application (Chrome, VS Code, Notepad, Calculator, Terminal, etc.).', risk: 'write', requiresApproval: false, visionFree: true, parameters: { app: 'string' } },
  { name: 'desktop_close_app', category: 'desktop_uia', description: 'Close a running Windows application.', risk: 'destructive', requiresApproval: true, visionFree: true, parameters: { app: 'string' } },
  { name: 'desktop_hotkey', category: 'desktop_uia', description: 'Send a keyboard shortcut chord to the focused window.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { keys: 'string' } },
  { name: 'desktop_vision_click', category: 'desktop_uia', description: 'Vision-grounded fallback click for canvas/game surfaces without UIA trees.', risk: 'write', requiresApproval: false, visionFree: false, parameters: { x: 'number', y: 'number', label: 'string?' } },
  { name: 'desktop_capture_screen', category: 'desktop_uia', description: 'Capture a live DPI-aware JPEG screenshot of the primary Windows 11 screen + active window title.', risk: 'read', requiresApproval: false, visionFree: false, parameters: { maxWidth: 'number?' } },
  { name: 'desktop_click_at', category: 'desktop_uia', description: 'Click an exact screen coordinate (x, y) on This PC desktop.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { x: 'number', y: 'number', button: 'left|right?' } },
  { name: 'desktop_type_text', category: 'desktop_uia', description: 'Paste/type text cleanly into the currently focused desktop window.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { text: 'string', submit: 'boolean?' } },
  { name: 'desktop_scroll_at', category: 'desktop_uia', description: 'Scroll the mouse wheel at screen coordinates (x, y).', risk: 'write', requiresApproval: false, visionFree: true, parameters: { x: 'number', y: 'number', dy: 'number?' } },
  { name: 'desktop_take_control', category: 'desktop_uia', description: 'Toggle Human Take Control mode on Aegis Desktop.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { enabled: 'boolean' } },
  { name: 'win32_window_op', category: 'desktop_uia', description: 'Win32 user32.dll window operations: list_detailed, topmost_on, topmost_off, opacity, move_resize, tile_side_by_side, close.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { op: 'string', app: 'string?', secondApp: 'string?', opacityPercent: 'number?', x: 'number?', y: 'number?', width: 'number?', height: 'number?' } },
  { name: 'win32_native_tool', category: 'desktop_uia', description: 'Launch any Windows native application, MMC admin snap-in, Control Panel applet, ms-settings URI, or 32-bit SysWOW64 tool.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { tool: 'string' } },
  { name: 'win32_system_api', category: 'desktop_uia', description: 'Windows Core Audio / WMI / user32 / powrprof APIs: set_volume_percent, set_brightness, set_theme, lock_screen, sleep_pc, pixel_under_cursor, gpu_cpu_telemetry, wifi_status.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { action: 'string', value: 'string|number?' } },
  { name: 'windows_file_task', category: 'filesystem_shell', description: 'Find files across Windows drives, open latest download, or organize Downloads by file type.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { op: 'find_file|open_latest_download|organize_downloads', query: 'string?' } },
  { name: 'workspace_scene', category: 'desktop_uia', description: 'Activate a multi-window human workspace scene (Coding Mode, Study Mode, Focus Mode, Meeting Mode).', risk: 'write', requiresApproval: false, visionFree: true, parameters: { scene: 'string' } },

  // 2. Custom Ages Browser + Animated Cursor (14 tools)
  { name: 'browser_open', category: 'ages_browser', description: 'Navigate the dedicated Ages Browser to a URL with animated Ages cursor.', risk: 'read', requiresApproval: false, parameters: { url: 'string', headed: 'boolean?' } },
  { name: 'browser_snapshot', category: 'ages_browser', description: 'Extract interactive numbered @b1..@bN DOM refs and live viewport preview.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'browser_click', category: 'ages_browser', description: 'Glide the Ages custom cursor to @bN and click with ripple feedback.', risk: 'write', requiresApproval: false, parameters: { ref: 'string' } },
  { name: 'browser_type', category: 'ages_browser', description: 'Focus @bN input and fill text, optionally submitting.', risk: 'write', requiresApproval: false, parameters: { ref: 'string', text: 'string', submit: 'boolean?' } },
  { name: 'browser_hover', category: 'ages_browser', description: 'Hover the Ages custom cursor over a DOM ref.', risk: 'read', requiresApproval: false, parameters: { ref: 'string' } },
  { name: 'browser_scroll', category: 'ages_browser', description: 'Scroll the active Ages Browser page vertically.', risk: 'read', requiresApproval: false, parameters: { deltaY: 'number' } },
  { name: 'browser_drag', category: 'ages_browser', description: 'Drag from one @bN element to another in Ages Browser.', risk: 'write', requiresApproval: false, parameters: { fromRef: 'string', toRef: 'string' } },
  { name: 'browser_select', category: 'ages_browser', description: 'Select an option inside a dropdown in Ages Browser.', risk: 'write', requiresApproval: false, parameters: { ref: 'string', value: 'string' } },
  { name: 'browser_press', category: 'ages_browser', description: 'Press a keyboard key inside Ages Browser.', risk: 'write', requiresApproval: false, parameters: { key: 'string' } },
  { name: 'browser_tabs', category: 'ages_browser', description: 'Inspect open tabs in the sandboxed Ages Browser.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'browser_extract_dom', category: 'ages_browser', description: 'Read clean structured text content from the current page.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'browser_screenshot', category: 'ages_browser', description: 'Capture live screenshot of the Ages Browser viewport.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'browser_evaluate', category: 'ages_browser', description: 'Evaluate a read-only DOM query inside Ages Browser.', risk: 'write', requiresApproval: true, parameters: { script: 'string' } },
  { name: 'browser_close', category: 'ages_browser', description: 'Close the isolated Ages Browser instance.', risk: 'write', requiresApproval: false, parameters: {} },
  { name: 'browser_click_at', category: 'ages_browser', description: 'Click an exact viewport coordinate (x, y) inside Aegis Browser with coral pilot ripple.', risk: 'write', requiresApproval: false, parameters: { x: 'number', y: 'number' } },
  { name: 'browser_type_text', category: 'ages_browser', description: 'Type text directly into the currently focused field inside Aegis Browser.', risk: 'write', requiresApproval: false, parameters: { text: 'string', submit: 'boolean?' } },
  { name: 'browser_take_control', category: 'ages_browser', description: 'Toggle Human Take Control mode inside Aegis Browser.', risk: 'write', requiresApproval: false, parameters: { enabled: 'boolean' } },

  // 3. Visual Overlay, Sketchy 2D & Hybrid 3D Brain (10 tools)
  { name: 'overlay_open', category: 'overlay_3d', description: 'Open the full-screen transparent Windows annotation overlay.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'overlay_capture_region', category: 'overlay_3d', description: 'Capture full display + cropped/annotated focus region.', risk: 'read', requiresApproval: false, parameters: { region: 'object?' } },
  { name: 'draw_2d_sketch', category: 'overlay_3d', description: 'Render a Rough.js animated hand-drawn 2D explanation diagram on the overlay.', risk: 'write', requiresApproval: false, parameters: { topic: 'string' } },
  { name: 'render_3d_scene', category: 'overlay_3d', description: 'Compile and render an interactive Three.js sketchy/PBR 3D model inline inside the overlay.', risk: 'write', requiresApproval: false, parameters: { prompt: 'string', style: 'sketchy|pbr' } },
  { name: 'load_cached_3d_asset', category: 'overlay_3d', description: 'Check SQLite 3D Asset Library for a zero-token reusable 3D model.', risk: 'read', requiresApproval: false, parameters: { query: 'string' } },
  { name: 'save_3d_asset', category: 'overlay_3d', description: 'Persist a newly generated 3D model into Ages Asset Memory for future zero-token loads.', risk: 'write', requiresApproval: false, parameters: { spec: 'object' } },
  { name: 'camera_zoom_part', category: 'overlay_3d', description: 'Smoothly GSAP-fly the 3D camera into a specific named part on the active 3D scene.', risk: 'read', requiresApproval: false, parameters: { partId: 'string' } },
  { name: 'toggle_3d_cutaway', category: 'overlay_3d', description: 'Toggle outer shell cutaway or exploded view on the inline 3D model.', risk: 'read', requiresApproval: false, parameters: { enabled: 'boolean' } },
  { name: 'annotate_3d_part', category: 'overlay_3d', description: 'Answer "what is this region telling about?" and attach a callout pin + follow-up chips.', risk: 'read', requiresApproval: false, parameters: { partId: 'string', question: 'string' } },
  { name: 'clear_overlay', category: 'overlay_3d', description: 'Clear active 2D pen strokes and close inline 3D scene.', risk: 'read', requiresApproval: false, parameters: {} },

  // 4. SQLite Hybrid Memory, Graph & Transcripts (8 tools)
  { name: 'memory_store', category: 'memory', description: 'Save a short-term or long-term fact/preference into SQLite with FTS5 + vector embedding.', risk: 'write', requiresApproval: false, parameters: { title: 'string', content: 'string', tier: 'short|long' } },
  { name: 'memory_recall_hybrid', category: 'memory', description: 'Search Ages memory using hybrid FTS5 lexical + cosine vector similarity.', risk: 'read', requiresApproval: false, parameters: { query: 'string', limit: 'number?' } },
  { name: 'memory_graph_link', category: 'memory', description: 'Create a temporal entity-relation edge in the knowledge graph.', risk: 'write', requiresApproval: false, parameters: { source: 'string', relation: 'string', target: 'string' } },
  { name: 'memory_graph_query', category: 'memory', description: 'Query connected entities in the Ages knowledge graph.', risk: 'read', requiresApproval: false, parameters: { entity: 'string?' } },
  { name: 'memory_pin', category: 'memory', description: 'Pin or unpin a critical memory item so it always ranks high.', risk: 'write', requiresApproval: false, parameters: { id: 'string', pinned: 'boolean' } },
  { name: 'memory_forget', category: 'memory', description: 'Delete an outdated memory record from SQLite and FTS5.', risk: 'destructive', requiresApproval: true, parameters: { id: 'string' } },
  { name: 'memory_update', category: 'memory', description: 'Update an existing memory record (title, content, tags, tier, pinned).', risk: 'write', requiresApproval: false, parameters: { id: 'string', title: 'string (optional)', content: 'string (optional)', tags: 'string[] (optional)', tier: 'short|long (optional)', pinned: 'boolean (optional)' } },
  { name: 'memory_list_3d_library', category: 'memory', description: 'List all saved reusable 3D models in the local Ages Asset Library.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'transcript_search', category: 'memory', description: 'Search saved multilingual voice transcripts across sessions.', risk: 'read', requiresApproval: false, parameters: { query: 'string' } },

  // 5. Filesystem, Guarded Shell & Telemetry (6 tools)
  { name: 'fs_read', category: 'filesystem_shell', description: 'Read a local file safely with bounded preview.', risk: 'read', requiresApproval: false, parameters: { path: 'string' } },
  { name: 'fs_write', category: 'filesystem_shell', description: 'Write a file inside allowed workspace paths.', risk: 'write', requiresApproval: true, parameters: { path: 'string', content: 'string' } },
  { name: 'fs_exists', category: 'filesystem_shell', description: 'Check if a local file or directory exists.', risk: 'read', requiresApproval: false, parameters: { path: 'string' } },
  { name: 'shell_run_guarded', category: 'filesystem_shell', description: 'Execute a guarded read/dev PowerShell command with timeout.', risk: 'destructive', requiresApproval: true, parameters: { command: 'string' } },
  { name: 'system_telemetry', category: 'filesystem_shell', description: 'Inspect live CPU, RAM, OS, and uptime telemetry of the Windows laptop.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'voice_status', category: 'filesystem_shell', description: 'Check ONNX wake-word enrollment state and RTX 5050 voice sidecar readiness.', risk: 'read', requiresApproval: false, parameters: {} },

  // 6. Antigravity Subagents & Harness² Evolution (6 tools)
  { name: 'subagent_spawn', category: 'subagents_harness', description: 'Spawn an isolated specialist subagent from harness/subagents/*.md with frozen permissions.', risk: 'write', requiresApproval: false, parameters: { agentId: 'string', objective: 'string' } },
  { name: 'subagent_status', category: 'subagents_harness', description: 'Inspect durable subagent run statuses and results.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'agent_mail_send', category: 'subagents_harness', description: 'Send a structured handoff message between agents in the durable mailbox.', risk: 'write', requiresApproval: false, parameters: { from: 'string', to: 'string', subject: 'string', body: 'string' } },
  { name: 'agent_mail_inbox', category: 'subagents_harness', description: 'Read agent mailbox threads.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'harness_record_lesson', category: 'subagents_harness', description: 'Append a cue-indexed Experience Library lesson into Harness².', risk: 'write', requiresApproval: false, parameters: { cue: 'string', lesson: 'string' } },
  { name: 'harness_list_components', category: 'subagents_harness', description: 'List all 8 editable Harness² slots and files.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'harness_evolve', category: 'subagents_harness', description: 'Create or update a Harness² component (skills, scripts, subagents, memory, tool_guidance).', risk: 'write', requiresApproval: false, parameters: { slot: 'string', name: 'string', content: 'string' } },
  { name: 'bot_create', category: 'subagents_harness', description: 'Create and register an autonomous Aegis Bot with runnable script & initial background patrol job.', risk: 'write', requiresApproval: false, parameters: { name: 'string', archetype: 'string?', perspective: 'string?', description: 'string?', code: 'string?' } },
  { name: 'bot_dispatch_task', category: 'subagents_harness', description: 'Dispatch a live background agent task to an Aegis Bot or subagent charter.', risk: 'write', requiresApproval: false, parameters: { agentId: 'string', botId: 'string?', title: 'string?', objective: 'string', perspective: 'string?' } },

  // 7. Google Workspace CLI (gws/gog), MCP & Plugins (6 tools)
  { name: 'gws_status', category: 'mcp_gws_plugins', description: 'Detect local Google Workspace CLI (gws / gog) installation and auth status.', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'gws_gmail_search', category: 'mcp_gws_plugins', description: 'Search Gmail via structured Google Workspace CLI.', risk: 'read', requiresApproval: false, parameters: { query: 'string' } },
  { name: 'gws_drive_search', category: 'mcp_gws_plugins', description: 'Search Google Drive files via structured Google Workspace CLI.', risk: 'read', requiresApproval: false, parameters: { query: 'string' } },
  { name: 'gws_calendar_events', category: 'mcp_gws_plugins', description: 'List upcoming Google Calendar events via CLI.', risk: 'read', requiresApproval: false, parameters: { range: 'string?' } },
  { name: 'mcp_list_servers', category: 'mcp_gws_plugins', description: 'List registered dynamic MCP servers (stdio/HTTP).', risk: 'read', requiresApproval: false, parameters: {} },
  { name: 'plugin_toggle', category: 'mcp_gws_plugins', description: 'Enable or disable a modular Ages plugin.', risk: 'write', requiresApproval: false, parameters: { id: 'string', enabled: 'boolean' } },
  // Native Aegis Science AI Tools (ESMFold, AlphaFold 2, RCSB PDB, OpenAlex/arXiv/PubMed, bio.tools, PhysiCell Disease Lab)
  { name: 'science_fold_esmfold', category: 'mcp_gws_plugins', description: 'Fold an amino acid sequence into 3D atomic PDB coordinates + pLDDT confidence via Meta ESMFold (ESM-2).', risk: 'read', requiresApproval: false, parameters: { sequence: 'string' } },
  { name: 'science_fetch_alphafold', category: 'mcp_gws_plugins', description: 'Fetch an AlphaFold 2 predicted 3D protein structure and pLDDT score by UniProt accession (e.g. P00533).', risk: 'read', requiresApproval: false, parameters: { uniprotId: 'string' } },
  { name: 'science_fetch_pdb', category: 'mcp_gws_plugins', description: 'Fetch an experimental 3D structure from RCSB PDB by 4-char PDB ID (e.g. 1M17, 1BNA, 2LZM).', risk: 'read', requiresApproval: false, parameters: { pdbId: 'string' } },
  { name: 'science_search_papers', category: 'mcp_gws_plugins', description: 'Search live research papers across OpenAlex, arXiv, and PubMed/Europe PMC.', risk: 'read', requiresApproval: false, parameters: { query: 'string', limit: 'number?' } },
  { name: 'science_search_biotools', category: 'mcp_gws_plugins', description: 'Search 30,000+ scientific tools on bio.tools plus Chai-1, ESM-2, AlphaFold 2, and PhysiCell.', risk: 'read', requiresApproval: false, parameters: { query: 'string' } },
  { name: 'science_simulate_disease', category: 'mcp_gws_plugins', description: 'Simulate disease -> causal protein target, mutation mechanism, drug IC50s & PhysiCell cell lab parameters.', risk: 'read', requiresApproval: false, parameters: { disease: 'string' } },
  // Native Aegis Studio & Azure Cloud / Domain Mail AI Tools
  { name: 'studio_whiteboard_read', category: 'mcp_gws_plugins', description: 'Inspect current items, edges, and sketches on an Aegis Whiteboard project.', risk: 'read', requiresApproval: false, parameters: { projectId: 'string?', threadId: 'string?', botId: 'string?' } },
  { name: 'studio_whiteboard_add', category: 'mcp_gws_plugins', description: 'Add a node (sticky, section, chart, rect, diamond, circle, text, image) directly onto the shared Aegis Whiteboard project.', risk: 'write', requiresApproval: false, parameters: { title: 'string', body: 'string', kind: 'string?', tone: 'string?', chartType: 'string?', series: 'array?', projectId: 'string?', threadId: 'string?', botId: 'string?' } },
  { name: 'studio_whiteboard_diagram', category: 'mcp_gws_plugins', description: 'Add multiple connected nodes & labeled edges directly onto an Aegis Whiteboard project.', risk: 'write', requiresApproval: false, parameters: { items: 'array', edges: 'array?', projectId: 'string?', threadId: 'string?', botId: 'string?' } },
  { name: 'studio_sheet_update', category: 'mcp_gws_plugins', description: 'Update a cell or formula (e.g. =SUM(B2:B5)) in Aegis Sheets & Docs.', risk: 'write', requiresApproval: false, parameters: { cell: 'string', value: 'string' } },
  { name: 'studio_generate_3d', category: 'mcp_gws_plugins', description: 'Generate a real-time interactive Three.js PBR 3D scene for any architecture, machine, or biological structure.', risk: 'read', requiresApproval: false, parameters: { prompt: 'string' } },
  // Project-level tools (MMA)
  { name: 'studio_project_read', category: 'mcp_gws_plugins', description: 'Read the linked Studio Project record (name, link mode, linked chat/bot, payload items) by ID.', risk: 'read', requiresApproval: false, parameters: { projectId: 'string', studio: 'string?' } },
  { name: 'studio_project_update', category: 'mcp_gws_plugins', description: 'Update a Studio Project (name, payload items, tokens/doc text) by ID.', risk: 'write', requiresApproval: false, parameters: { projectId: 'string', studio: 'string?', name: 'string?', payload: 'object?', tokens: 'string?' } },
  { name: 'studio_project_create', category: 'mcp_gws_plugins', description: 'Create a new Studio Project (whiteboard/motion/sheets_docs/meeting) with optional link mode to the current chat or bot.', risk: 'write', requiresApproval: false, parameters: { studio: 'string', name: 'string', linkMode: 'string?', linkTarget: 'string?' } },
  // Additional Desktop UIA, System, Browser & Direct Search Tools (ensuring full catalog parity)
  { name: 'desktop_status', category: 'desktop_uia', description: 'Inspect Windows UIA Engine & screen status.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'desktop_list_displays', category: 'desktop_uia', description: 'List attached displays and virtual desktop bounds.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'desktop_list_apps', category: 'desktop_uia', description: 'List installed/running desktop apps on This PC.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'desktop_right_click_ref', category: 'desktop_uia', description: 'Right-click an accessibility @ref element.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { ref: 'string' } },
  { name: 'desktop_select_option', category: 'desktop_uia', description: 'Select dropdown option by UIA @ref.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { ref: 'string', option: 'string' } },
  { name: 'desktop_toggle_ref', category: 'desktop_uia', description: 'Toggle checkbox or switch by UIA @ref.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { ref: 'string' } },
  { name: 'desktop_move_window', category: 'desktop_uia', description: 'Move an open window to x,y screen coordinates.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { app: 'string', x: 'number', y: 'number' } },
  { name: 'desktop_open_url', category: 'desktop_uia', description: 'Open URL in the host Windows default browser.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { url: 'string' } },
  { name: 'desktop_open_path', category: 'desktop_uia', description: 'Open a local file/folder path in Windows Explorer/Shell.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { path: 'string' } },
  { name: 'desktop_clipboard_read', category: 'desktop_uia', description: 'Read current Windows clipboard text.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'desktop_clipboard_write', category: 'desktop_uia', description: 'Write text into Windows clipboard.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { text: 'string' } },
  { name: 'desktop_notify', category: 'desktop_uia', description: 'Show native Windows notification toast.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { title: 'string', message: 'string' } },
  { name: 'device_media_play_pause', category: 'desktop_uia', description: 'Toggle media play/pause on laptop.', risk: 'write', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'device_media_next', category: 'desktop_uia', description: 'Skip to next media track.', risk: 'write', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'device_media_previous', category: 'desktop_uia', description: 'Return to previous media track.', risk: 'write', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'device_volume_up', category: 'desktop_uia', description: 'Increase system audio volume.', risk: 'write', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'device_volume_down', category: 'desktop_uia', description: 'Decrease system audio volume.', risk: 'write', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'device_volume_mute', category: 'desktop_uia', description: 'Toggle system audio mute.', risk: 'write', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'device_network_info', category: 'filesystem_shell', description: 'Read network interface IP addresses.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'device_running_processes', category: 'filesystem_shell', description: 'List top running CPU processes on laptop.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { limit: 'number?' } },
  { name: 'device_disk_space', category: 'filesystem_shell', description: 'Check disk space across drives.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'device_battery_status', category: 'filesystem_shell', description: 'Inspect battery charge and charging state.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'device_listening_ports', category: 'filesystem_shell', description: 'List active listening TCP ports on laptop.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'git_repo_status', category: 'filesystem_shell', description: 'Inspect git repository working tree status.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { cwd: 'string?' } },
  { name: 'git_repo_log', category: 'filesystem_shell', description: 'Show recent git commit log entries.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { cwd: 'string?', limit: 'number?' } },
  { name: 'mcp_laptop_harness_status', category: 'mcp_gws_plugins', description: 'Check configured MCP servers and laptop harness status.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'web_search', category: 'ages_browser', description: 'Direct fast web search (FreePi/DuckDuckGo) without opening a Chrome window.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { query: 'string', numResults: 'number?' } },
  { name: 'web_fetch', category: 'ages_browser', description: 'Directly fetch clean text content of any web URL without opening Chrome.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { url: 'string' } },
  { name: 'studio_create_document', category: 'mcp_gws_plugins', description: 'Generate any document (Docs, Sheets, PowerPoint .pptx, PDF, Markdown, LaTeX, 3D, etc.) into Aegis Docs & Preview Pane.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { title: 'string', format: 'string', content: 'string', projectId: 'string?', threadId: 'string?' } },
  { name: 'studio_create_motion', category: 'mcp_gws_plugins', description: 'Create an interactive Aegis Motion composition project linked to a Chat ID.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { prompt: 'string', threadId: 'string?', title: 'string?' } },
  // Email tools — Google Workspace OAuth ONLY (legacy SMTP removed)
  { name: 'gws_gmail_send', category: 'mcp_gws_plugins', description: 'Send an outbound email via Google Workspace OAuth (gws CLI / OAuth bridge).', risk: 'write', requiresApproval: true, parameters: { to: 'string', subject: 'string', body: 'string', botId: 'string?' } },
  { name: 'domain_mail_send', category: 'mcp_gws_plugins', description: 'Alias to send domain/workspace email via Google Workspace OAuth.', risk: 'write', requiresApproval: true, parameters: { to: 'string', subject: 'string', body: 'string', botId: 'string?' } },
  // OpenCode Coding Agent, Hex Dictation/Output & 256-dim Memory Maintenance
  { name: 'opencode_run', category: 'filesystem_shell', description: 'Execute an autonomous coding, debugging, refactoring, or build task using OpenCode (opencode v2.3.0) with fallback provider.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { prompt: 'string', workspace: 'string?', agent: 'build|plan|explore|general?' } },
  { name: 'opencode_status', category: 'filesystem_shell', description: 'Check installed OpenCode CLI version, Hex config, and coding session counts.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'hex_rewrite', category: 'memory', description: 'Refine or clean spoken dictation or rough notes into crisp formatted text via the Hex Output Refiner.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { text: 'string', instruction: 'string?' } },
  { name: 'hex_history', category: 'memory', description: 'Search Hex dictation, voice command, and rewrite output history.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { query: 'string?' } },
  { name: 'memory_stats', category: 'memory', description: 'Inspect 256-dim SQLite memory vector coverage, tiers, threads, and transcript counts.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'memory_reindex', category: 'memory', description: 'Recompute 256-dim semantic + char-ngram embeddings across all stored memories.', risk: 'write', requiresApproval: false, visionFree: true, parameters: {} },
  // Enhanced Vercel agent-desktop + Vision Model Computer Use & Token-Saving Harness CLI
  { name: 'desktop_computer_use_loop', category: 'desktop_uia', description: 'Run a full Vision Model + Vercel agent-desktop UIA observe->act->verify loop on Windows 11 apps (uses @ref accessibility tree first, Vision fallback for non-UIA surfaces).', risk: 'write', requiresApproval: false, visionFree: false, parameters: { goal: 'string', app: 'string?', maxSteps: 'number?', preferVision: 'boolean?' } },
  { name: 'desktop_get_prop', category: 'desktop_uia', description: 'Read a UIA element property (text, value, title, bounds, role, states) by @ref via agent-desktop.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { ref: 'string', prop: 'text|value|title|bounds|role|states?' } },
  { name: 'desktop_is_state', category: 'desktop_uia', description: 'Check a UIA element state (visible, enabled, checked, focused, expanded, selected) by @ref via agent-desktop.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { ref: 'string', state: 'visible|enabled|checked|focused|expanded|selected?' } },
  { name: 'desktop_press_combo', category: 'desktop_uia', description: 'Send a native key combination (e.g. ctrl+c, alt+tab, return, escape) via agent-desktop.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { combo: 'string' } },
  { name: 'desktop_wait', category: 'desktop_uia', description: 'Wait deterministically for a UIA element, text, window appearance, or duration via agent-desktop.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { ms: 'number?', element: 'string?', text: 'string?', window: 'string?', timeoutMs: 'number?' } },
  { name: 'desktop_batch', category: 'desktop_uia', description: 'Execute a bounded sequential JSON command batch via agent-desktop in one fast call.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { commands: 'array' } },
  { name: 'desktop_hover_ref', category: 'desktop_uia', description: 'Hover physical cursor over an accessibility @ref element (--headed).', risk: 'write', requiresApproval: false, visionFree: true, parameters: { ref: 'string' } },
  { name: 'desktop_drag', category: 'desktop_uia', description: 'Drag from one @ref or point to another via agent-desktop (--headed).', risk: 'write', requiresApproval: false, visionFree: true, parameters: { from: 'string', to: 'string' } },
  { name: 'desktop_list_surfaces', category: 'desktop_uia', description: 'List accessibility surfaces (window, menu, sheet, taskbar) for an app via agent-desktop.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { app: 'string?' } },
  { name: 'desktop_notifications', category: 'desktop_uia', description: 'List Windows Notification Center notifications via agent-desktop.', risk: 'read', requiresApproval: false, visionFree: true, parameters: {} },
  { name: 'desktop_launch_cdp', category: 'desktop_uia', description: 'Launch a Chromium/Electron desktop app with DevTools port (--cdp) so Aegis Browser can inspect its web contents.', risk: 'write', requiresApproval: false, visionFree: true, parameters: { app: 'string' } },
  { name: 'aegis_code_batch_cli', category: 'filesystem_shell', description: 'Token-saving compact CLI runner for coding tasks: executes multiple read/search/status commands in one call and returns deduplicated compressed output.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { cwd: 'string?', commands: 'array' } },
  // --- Cloud harness: heavy / special requests routed to Gemini via the Render MCP ---
  { name: 'cloud_gemini_code', category: 'mcp_gws_plugins', description: 'Route a HARD coding task (build/clone an app, multi-file feature, refactor, tricky bug) to Gemini for complete, runnable production code.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { task: 'string', language: 'string?', context: 'string?' } },
  { name: 'cloud_gemini_reason', category: 'mcp_gws_plugins', description: 'Route heavy reasoning (architecture, planning, deep research synthesis, long analysis) to Gemini Pro.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { prompt: 'string', system: 'string?' } },
  { name: 'cloud_gemini_review', category: 'mcp_gws_plugins', description: 'Route a senior code review (bugs, security, concurrency, logic errors) to Gemini.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { code: 'string', criteria: 'string?' } },
  // --- Gemini Web (no API key): drives the user's signed-in gemini.google.com tab ---
  { name: 'gemini_web_consult', category: 'mcp_gws_plugins', description: 'Consult the user\'s signed-in Gemini Web tab for hard coding, design or reasoning. Continues the stored Gemini chat thread unless newThread is true. Models: Neon (quality), Hydrogen (fast), Argon, Carbon, Pro.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { prompt: 'string', model: 'string?', thinking: 'string?', threadId: 'string?', newThread: 'boolean?' } },
  { name: 'gemini_web_model', category: 'mcp_gws_plugins', description: 'Switch the Gemini Web model (Neon / Hydrogen / Argon / Carbon / Pro) inside the current thread without resetting it.', risk: 'read', requiresApproval: false, visionFree: true, parameters: { model: 'string', thinking: 'string?' } },
];

export interface ToolContext {
  db: AgesMemoryDB;
  computerUse: HybridComputerUseEngine;
  browser: AgesCustomBrowser;
  gws: GoogleWorkspaceCliBridge;
  harness: AgesHarnessManager;
  /** Optional live-activity tap so the UI can show tools/files/shell/browser work in real time. */
  onActivity?: (evt: {
    tool: string;
    category: string;
    phase: 'start' | 'end';
    ok?: boolean;
    summary?: string;
    args?: Record<string, unknown>;
    durationMs?: number;
  }) => void;
}

export async function executeAgesTool(
  ctx: ToolContext,
  toolName: string,
  args: Record<string, unknown> = {},
  confirmed = false,
): Promise<{ ok: boolean; tool: string; requiresConfirmation?: boolean; result?: unknown; error?: string }> {
  const def = AGES_TOOL_CATALOG.find((t) => t.name === toolName);
  if (!def) {
    return { ok: false, tool: toolName, error: `Unknown Ages tool: ${toolName}` };
  }

  const settings = ctx.db.getSettings();
  if (def.category === 'desktop_uia' && !settings.permissions.desktopControl) {
    return { ok: false, tool: toolName, error: 'Desktop Control permission is disabled in Settings.' };
  }
  if (def.category === 'ages_browser' && !settings.permissions.browserControl) {
    return { ok: false, tool: toolName, error: 'Ages Browser permission is disabled in Settings.' };
  }
  if (def.requiresApproval && settings.permissions.confirmDestructive && !settings.permissions.autoApproveAll && !confirmed) {
    ctx.db.logAudit(toolName, args, 'awaiting_confirmation', 'Blocked until explicit keyboard confirmation');
    return {
      ok: false,
      tool: toolName,
      requiresConfirmation: true,
      error: `Tool "${toolName}" requires explicit keyboard confirmation before execution.`,
    };
  }

  const startedAt = Date.now();
  ctx.onActivity?.({ tool: toolName, category: def.category, phase: 'start', args });
  try {
    let result: unknown;
    switch (toolName) {
      case 'desktop_snapshot':
        result = await ctx.computerUse.snapshot(args.app as string | undefined, args.skeleton !== false);
        break;
      case 'desktop_find':
        result = await ctx.computerUse.find(String(args.query || ''), args.app as string | undefined);
        break;
      case 'desktop_click_ref':
        result = await ctx.computerUse.clickRef(String(args.ref || ''));
        break;
      case 'desktop_double_click_ref':
        result = await ctx.computerUse.doubleClickRef(String(args.ref || ''));
        break;
      case 'desktop_type_ref':
        result = await ctx.computerUse.typeRef(String(args.ref || ''), String(args.text || ''));
        break;
      case 'desktop_set_value':
        result = await ctx.computerUse.setValueRef(String(args.ref || ''), String(args.value || ''));
        break;
      case 'desktop_list_windows':
        result = await ctx.computerUse.listWindows();
        break;
      case 'desktop_focus_window':
        result = await ctx.computerUse.focusWindow(String(args.app || ''));
        break;
      case 'desktop_minimize_window':
        result = await ctx.computerUse.setWindowState('minimize', args.app ? String(args.app) : undefined);
        break;
      case 'desktop_maximize_window':
        result = await ctx.computerUse.setWindowState('maximize', args.app ? String(args.app) : undefined);
        break;
      case 'desktop_restore_window':
        result = await ctx.computerUse.setWindowState('restore', args.app ? String(args.app) : undefined);
        break;
      case 'desktop_minimize_all':
        result = await ctx.computerUse.minimizeAllWindows();
        break;
      case 'desktop_snap_window':
        result = await ctx.computerUse.snapWindow(
          (String(args.side || 'left') as 'left' | 'right' | 'up' | 'down'),
          args.app ? String(args.app) : undefined,
        );
        break;
      case 'desktop_launch_app':
        result = await ctx.computerUse.launchApp(String(args.app || 'notepad'));
        break;
      case 'desktop_close_app':
        result = await ctx.computerUse.closeApp(String(args.app || ''));
        break;
      case 'desktop_status':
        result = await ctx.computerUse.status();
        break;
      case 'desktop_list_displays':
        result = await ctx.computerUse.listDisplays();
        break;
      case 'desktop_list_apps':
        result = await ctx.computerUse.listApps();
        break;
      case 'desktop_right_click_ref':
        result = await ctx.computerUse.rightClickRef(String(args.ref || ''));
        break;
      case 'desktop_select_option':
        result = await ctx.computerUse.selectRef(String(args.ref || ''), String(args.option || ''));
        break;
      case 'desktop_toggle_ref':
        result = await ctx.computerUse.toggleRef(String(args.ref || ''));
        break;
      case 'desktop_scroll':
        result = await ctx.computerUse.scrollRef(String(args.ref || ''), Number(args.dy || -300));
        break;
      case 'desktop_resize_window':
        result = await ctx.computerUse.resizeWindow(String(args.app || ''), Number(args.width || 1280), Number(args.height || 800));
        break;
      case 'desktop_move_window':
        result = await ctx.computerUse.moveWindow(String(args.app || ''), Number(args.x || 0), Number(args.y || 0));
        break;
      case 'desktop_open_url':
        result = await ctx.computerUse.openUrl(String(args.url || 'https://example.com'));
        break;
      case 'desktop_open_path':
        result = await ctx.computerUse.openPath(String(args.path || ''));
        break;
      case 'desktop_clipboard_read':
        result = await ctx.computerUse.readClipboard();
        break;
      case 'desktop_clipboard_write':
        result = await ctx.computerUse.writeClipboard(String(args.text || ''));
        break;
      case 'desktop_hotkey':
        result = await ctx.computerUse.pressNamedHotkey(String(args.keys || ''));
        break;
      case 'desktop_vision_click':
        result = await ctx.computerUse.mouseClickAt(Number(args.x || 0), Number(args.y || 0), 'left');
        break;
      case 'win32_window_op':
        result = await executeWin32WindowOp({
          op: String(args.op || 'list_detailed') as
            | 'list_detailed'
            | 'topmost_on'
            | 'topmost_off'
            | 'opacity'
            | 'move_resize'
            | 'tile_side_by_side'
            | 'close',
          app: args.app ? String(args.app) : undefined,
          secondApp: args.secondApp ? String(args.secondApp) : undefined,
          opacityPercent: args.opacityPercent !== undefined ? Number(args.opacityPercent) : undefined,
          x: args.x !== undefined ? Number(args.x) : undefined,
          y: args.y !== undefined ? Number(args.y) : undefined,
          width: args.width !== undefined ? Number(args.width) : undefined,
          height: args.height !== undefined ? Number(args.height) : undefined,
        });
        break;
      case 'win32_native_tool': {
        const entry = matchWindowsNativeTool(String(args.tool || ''));
        if (!entry) {
          result = await ctx.computerUse.launchApp(String(args.tool || 'notepad'));
        } else {
          result = await launchWindowsNativeTool(entry);
        }
        break;
      }
      case 'win32_system_api':
        result = await executeWindowsSystemApi({
          action: String(args.action || 'gpu_cpu_telemetry') as
            | 'set_volume_percent'
            | 'set_brightness'
            | 'set_theme'
            | 'lock_screen'
            | 'sleep_pc'
            | 'pixel_under_cursor'
            | 'gpu_cpu_telemetry'
            | 'wifi_status',
          value: args.value as string | number | undefined,
        });
        break;
      case 'windows_file_task':
        result = await executeWindowsFileTask({
          op: String(args.op || 'find_file') as 'find_file' | 'open_latest_download' | 'organize_downloads',
          query: args.query ? String(args.query) : undefined,
        });
        break;
      case 'workspace_scene':
        result = await activateWorkspaceScene(String(args.scene || 'coding'));
        break;
      case 'desktop_notify':
        result = await ctx.computerUse.notifyDesktop(String(args.title || 'Ages'), String(args.message || ''));
        break;
      case 'device_media_play_pause':
        result = await ctx.computerUse.mediaControl('play_pause');
        break;
      case 'device_media_next':
        result = await ctx.computerUse.mediaControl('next');
        break;
      case 'device_media_previous':
        result = await ctx.computerUse.mediaControl('previous');
        break;
      case 'device_volume_up':
        result = await ctx.computerUse.mediaControl('volume_up');
        break;
      case 'device_volume_down':
        result = await ctx.computerUse.mediaControl('volume_down');
        break;
      case 'device_volume_mute':
        result = await ctx.computerUse.mediaControl('mute');
        break;
      case 'device_network_info':
        result = os.networkInterfaces();
        break;
      case 'device_running_processes': {
        const lim = Number(args.limit || 12);
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-Command', `Get-Process | Sort-Object CPU -Descending | Select-Object -First ${lim} Id,ProcessName,CPU,WorkingSet64 | ConvertTo-Json -Compress`],
          { timeout: 10000, windowsHide: true },
        );
        result = JSON.parse(stdout || '[]');
        break;
      }
      case 'device_disk_space': {
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-Command', 'Get-PSDrive -PSProvider FileSystem | Select-Object Name,Used,Free | ConvertTo-Json -Compress'],
          { timeout: 10000, windowsHide: true },
        );
        result = JSON.parse(stdout || '[]');
        break;
      }
      case 'device_battery_status': {
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-Command', 'Get-CimInstance Win32_Battery | Select-Object EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress'],
          { timeout: 10000, windowsHide: true },
        );
        result = JSON.parse(stdout || '{}');
        break;
      }
      case 'device_listening_ports': {
        const { stdout } = await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-Command', 'Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Select-Object -First 25 LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress'],
          { timeout: 10000, windowsHide: true },
        );
        result = JSON.parse(stdout || '[]');
        break;
      }
      case 'git_repo_status': {
        const cwd = String(args.cwd || process.cwd());
        const { stdout } = await execFileAsync('git', ['-C', cwd, 'status', '-sb'], { timeout: 8000, windowsHide: true });
        result = { cwd, status: stdout.trim() };
        break;
      }
      case 'git_repo_log': {
        const cwd = String(args.cwd || process.cwd());
        const lim = Number(args.limit || 10);
        const { stdout } = await execFileAsync('git', ['-C', cwd, 'log', `-n`, String(lim), '--oneline'], { timeout: 8000, windowsHide: true });
        result = { cwd, log: stdout.trim().split('\n') };
        break;
      }
      case 'mcp_laptop_harness_status':
        result = {
          bridge: 'laptop-mcp-harness',
          configuredServers: ctx.db.listMcpServers(),
          agentDesktopAvailable: (await ctx.computerUse.status()).ok,
        };
        break;
      case 'browser_open':
        result = await ctx.browser.open(String(args.url || 'example.com'), Boolean(args.headed));
        break;
      case 'browser_snapshot':
      case 'browser_screenshot':
        result = await ctx.browser.snapshot(true);
        break;
      case 'browser_click':
        result = await ctx.browser.click(String(args.ref || ''));
        break;
      case 'browser_type':
        result = await ctx.browser.type(String(args.ref || ''), String(args.text || ''), Boolean(args.submit));
        break;
      case 'browser_scroll':
        result = await ctx.browser.scroll(Number(args.deltaY || 500));
        break;
      case 'browser_extract_dom':
        result = await ctx.browser.extractDomText();
        break;
      case 'browser_hover':
        result = await ctx.browser.hover(String(args.ref || ''));
        break;
      case 'browser_drag':
        result = await ctx.browser.drag(String(args.fromRef || ''), String(args.toRef || ''));
        break;
      case 'browser_select':
        result = await ctx.browser.selectOption(String(args.ref || ''), String(args.value || ''));
        break;
      case 'browser_press':
        result = await ctx.browser.pressKey(String(args.key || 'Enter'));
        break;
      case 'browser_tabs':
        result = await ctx.browser.listTabs();
        break;
      case 'browser_evaluate':
        result = await ctx.browser.evaluate(String(args.script || 'document.title'));
        break;
      case 'web_search':
        result = await runFreePiWebSearch(String(args.query || ''), Number(args.numResults || 6));
        break;
      case 'web_fetch':
        result = await runFreePiWebFetch(String(args.url || ''));
        break;
      case 'browser_close':
        result = await ctx.browser.close();
        break;
      case 'overlay_open':
      case 'overlay_capture_region':
      case 'camera_zoom_part':
      case 'toggle_3d_cutaway':
      case 'annotate_3d_part':
      case 'clear_overlay': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/voice/command`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text:
              toolName === 'overlay_open'
                ? 'open drawing'
                : toolName === 'clear_overlay'
                  ? 'clear overlay'
                  : `${toolName} ${JSON.stringify(args)}`,
          }),
        }).catch(() => null);
        result = res ? await res.json().catch(() => ({ ok: true, tool: toolName, args })) : { ok: true, tool: toolName, args };
        break;
      }
      case 'load_cached_3d_asset':
        result = ctx.db.findCached3DAsset(String(args.query || ''));
        break;
      case 'save_3d_asset': {
        const spec = (args.spec && typeof args.spec === 'object' ? args.spec : args) as Parameters<AgesMemoryDB['save3DAsset']>[0];
        result = ctx.db.save3DAsset(spec);
        break;
      }
      case 'render_3d_scene': {
        const prompt = String(args.prompt || 'turbofan jet engine');
        const cached = ctx.db.findCached3DAsset(prompt);
        const scene = cached ?? ctx.db.save3DAsset(matchBuiltin3DScene(prompt) ?? buildProceduralFallbackScene(prompt));
        result = scene;
        void fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/voice/command`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: `show 3d ${prompt}`, scene }),
        }).catch(() => {});
        break;
      }
      case 'draw_2d_sketch': {
        const sketch = buildSketch2DSpec(String(args.topic || 'Concept Sketch'));
        result = sketch;
        void fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/voice/command`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: `draw 2d ${String(args.topic || 'Concept Sketch')}`, sketch }),
        }).catch(() => {});
        break;
      }
      case 'memory_store':
        result = ctx.db.addMemory({
          title: String(args.title || 'Saved Fact'),
          content: String(args.content || ''),
          tier: (args.tier as 'short' | 'long') || 'long',
          category: 'fact',
          source: 'agent_tool',
          pinned: false,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
        });
        break;
      case 'memory_recall_hybrid':
        result = ctx.db.recallMemories(String(args.query || ''), Number(args.limit || 8));
        break;
      case 'memory_graph_link':
        result = ctx.db.addKnowledgeEdge({
          sourceEntity: String(args.source || ''),
          relation: String(args.relation || 'related_to'),
          targetEntity: String(args.target || ''),
          context: String(args.context || ''),
          confidence: 0.9,
        });
        break;
      case 'memory_graph_query':
        result = ctx.db.listKnowledgeEdges(args.entity ? String(args.entity) : undefined);
        break;
      case 'memory_pin':
        ctx.db.togglePinMemory(String(args.id || ''), args.pinned !== false);
        result = { ok: true, id: String(args.id || ''), pinned: args.pinned !== false };
        break;
      case 'memory_forget':
        ctx.db.deleteMemory(String(args.id || ''));
        result = { ok: true, deleted: String(args.id || '') };
        break;
      case 'memory_update':
        ctx.db.updateMemory(String(args.id || ''), {
          title: args.title ? String(args.title) : undefined,
          content: args.content ? String(args.content) : undefined,
          tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
          tier: args.tier === 'short' || args.tier === 'long' ? args.tier : undefined,
          pinned: typeof args.pinned === 'boolean' ? args.pinned : undefined,
        });
        result = { ok: true, id: String(args.id || '') };
        break;
      case 'memory_list_3d_library':
        result = ctx.db.list3DAssets();
        break;
      case 'transcript_search':
        result = ctx.db.listTranscripts(String(args.query || ''));
        break;
      case 'fs_read': {
        const p = String(args.path || '');
        if (!existsSync(p)) throw new Error(`File not found: ${p}`);
        result = { path: p, content: readFileSync(p, 'utf8').slice(0, 16000) };
        break;
      }
      case 'fs_write': {
        const p = String(args.path || '');
        writeFileSync(p, String(args.content || ''), 'utf8');
        result = { path: p, written: true };
        break;
      }
      case 'fs_exists':
        result = { path: String(args.path || ''), exists: existsSync(String(args.path || '')) };
        break;
      case 'shell_run_guarded': {
        const cmd = String(args.command || '');
        if (/(rm\s+-rf|format\s+|del\s+\/s|remove-item\s+-recurse\s+c:\\)/i.test(cmd)) {
          throw new Error('Blocked destructive shell pattern by Harness² Guardrails.');
        }
        const { stdout, stderr } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', cmd], {
          timeout: 15000,
          windowsHide: true,
        });
        result = { stdout: stdout.slice(0, 4000), stderr: stderr.slice(0, 1000) };
        break;
      }
      case 'system_telemetry':
        result = {
          hostname: os.hostname(),
          platform: `${os.platform()} ${os.release()}`,
          cpus: os.cpus().length,
          cpuModel: os.cpus()[0]?.model,
          totalMemGB: Number((os.totalmem() / 1e9).toFixed(1)),
          freeMemGB: Number((os.freemem() / 1e9).toFixed(1)),
          uptimeMin: Math.round(os.uptime() / 60),
        };
        break;
      case 'voice_status':
        result = { wakeWord: settings.wakeWord, voice: settings.voice };
        break;
      case 'agent_mail_send':
        result = ctx.db.sendAgentMail(
          String(args.from || 'ages'),
          String(args.to || '3d-architect'),
          String(args.subject || 'Task Handoff'),
          String(args.body || ''),
        );
        break;
      case 'agent_mail_inbox':
        result = ctx.db.listAgentMail();
        break;
      case 'harness_record_lesson':
        ctx.harness.appendExperience(String(args.cue || ''), String(args.lesson || ''));
        result = { saved: true };
        break;
      case 'harness_list_components':
        result = ctx.harness.listComponents().map((c) => ({ slot: c.slot, name: c.name }));
        break;
      case 'harness_evolve': {
        const slot = String(args.slot || 'skills') as Parameters<AgesHarnessManager['upsertComponent']>[0];
        const name = String(args.name || `component-${Date.now()}.md`);
        const content = String(args.content || '');
        result = ctx.harness.upsertComponent(slot, name, content);
        break;
      }
      case 'subagent_spawn': {
        const port = process.env.AGES_API_PORT || process.env.PORT || 4320;
        const res = await fetch(`http://127.0.0.1:${port}/api/subagents/spawn`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agentId: String(args.agentId || 'researcher'),
            objective: String(args.objective || 'Execute autonomous background task'),
            perspective: args.perspective ? String(args.perspective) : 'operator',
          }),
        });
        result = await res.json();
        break;
      }
      case 'subagent_status': {
        const port = process.env.AGES_API_PORT || process.env.PORT || 4320;
        const [runsRes, jobsRes, botsRes] = await Promise.all([
          fetch(`http://127.0.0.1:${port}/api/subagents`).then((r) => r.json()).catch(() => ({ runs: [] })),
          fetch(`http://127.0.0.1:${port}/api/agents/background-jobs`).then((r) => r.json()).catch(() => ({ jobs: [] })),
          fetch(`http://127.0.0.1:${port}/api/agents/bots`).then((r) => r.json()).catch(() => ({ bots: [] })),
        ]);
        result = { runs: runsRes, jobs: jobsRes, bots: botsRes };
        break;
      }
      case 'bot_create': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/agents/bots`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: String(args.name || 'Aegis Worker Bot'),
            parentAgentId: 'coder',
            archetype: ['scout', 'coder', 'sentinel', 'librarian', 'custom'].includes(String(args.archetype || ''))
              ? String(args.archetype)
              : 'custom',
            perspective: String(args.perspective || 'operator'),
            description: String(args.description || 'Autonomous Aegis Bot created via Harness² tool.'),
            spawnInitialJob: true,
          }),
        });
        if (args.code) {
          const slug = String(args.name || 'bot').toLowerCase().replace(/[^a-z0-9]+/g, '-');
          ctx.harness.upsertComponent('scripts', `${slug}.mjs`, String(args.code));
        }
        result = await res.json();
        break;
      }
      case 'bot_dispatch_task': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/agents/background-jobs`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agentId: String(args.agentId || 'researcher'),
            botId: args.botId ? String(args.botId) : undefined,
            title: args.title ? String(args.title) : undefined,
            objective: String(args.objective || 'Execute autonomous task'),
            perspective: String(args.perspective || 'operator'),
          }),
        });
        result = await res.json();
        break;
      }
      case 'gws_status':
        result = await ctx.gws.detect();
        break;
      case 'gws_gmail_search':
        result = await ctx.gws.runCommand('gmail', ['search', String(args.query || 'newer_than:7d')]);
        break;
      case 'gws_drive_search':
        result = await ctx.gws.runCommand('drive', ['search', String(args.query || '')]);
        break;
      case 'gws_calendar_events':
        result = await ctx.gws.runCommand('calendar', ['list']);
        break;
      case 'mcp_list_servers':
        result = ctx.db.listMcpServers();
        break;
      case 'plugin_toggle':
        ctx.db.togglePlugin(String(args.id || ''), Boolean(args.enabled));
        result = { updated: true };
        break;
      case 'science_fold_esmfold': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/science/fold/esmfold`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sequence: String(args.sequence || '') }),
        });
        result = await res.json();
        break;
      }
      case 'science_fetch_alphafold': {
        const res = await fetch(
          `http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/science/alphafold/${encodeURIComponent(String(args.uniprotId || ''))}`,
        );
        result = await res.json();
        break;
      }
      case 'science_fetch_pdb': {
        const res = await fetch(
          `http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/science/pdb/${encodeURIComponent(String(args.pdbId || ''))}`,
        );
        result = await res.json();
        break;
      }
      case 'science_search_papers': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/science/datasets/papers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: String(args.query || ''), limit: Number(args.limit || 5) }),
        });
        result = await res.json();
        break;
      }
      case 'science_search_biotools': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/science/biotools/search`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: String(args.query || ''), limit: 8 }),
        });
        result = await res.json();
        break;
      }
      case 'science_simulate_disease': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/science/disease/simulate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ disease: String(args.disease || '') }),
        });
        result = await res.json();
        break;
      }
      case 'studio_whiteboard_read': {
        const proj = resolveTargetWhiteboardProject({
          projectId: args.projectId ? String(args.projectId) : undefined,
          threadId: args.threadId ? String(args.threadId) : undefined,
          botId: args.botId ? String(args.botId) : undefined,
          createIfMissing: false,
        });
        const payload = normalizePayload(proj.payload);
        result = {
          ok: true,
          projectId: proj.id,
          name: proj.name,
          linkMode: proj.linkMode,
          items: payload.items.map((it) => ({ id: it.id, kind: it.kind, title: it.title, x: it.x, y: it.y, w: it.w, h: it.h, body: it.body.slice(0, 140) })),
          edgesCount: payload.edges.length,
          strokesCount: payload.strokes.length,
        };
        break;
      }
      case 'studio_whiteboard_add': {
        const series = Array.isArray(args.series)
          ? (args.series as WhiteboardChartDatum[])
          : undefined;
        const kind = (args.kind ? String(args.kind) : series ? 'chart' : 'section') as WhiteboardItemKind;
        const tone = (args.tone ? String(args.tone) : args.difficulty === 'Hardest' ? 'rose' : args.difficulty === 'Easiest' ? 'sage' : 'cream') as WhiteboardTone;
        const chartType = args.chartType ? (String(args.chartType) as WhiteboardChartType) : undefined;
        const out = await appendWhiteboardElements({
          projectId: args.projectId ? String(args.projectId) : undefined,
          threadId: args.threadId ? String(args.threadId) : undefined,
          botId: args.botId ? String(args.botId) : undefined,
          items: [
            {
              kind,
              title: String(args.title || 'Whiteboard Note').slice(0, 64),
              body: String(args.body || ''),
              tone,
              chartType,
              series,
            },
          ],
        });
        result = { ok: true, projectId: out.project.id, name: out.project.name, added: out.addedItems[0], totalItems: out.project.payload.items.length };
        break;
      }
      case 'studio_whiteboard_diagram': {
        const rawItems = Array.isArray(args.items) ? (args.items as Array<Record<string, unknown>>) : [];
        const rawEdges = Array.isArray(args.edges) ? (args.edges as Array<{ from: string; to: string; label?: string; style?: 'dashed' | 'solid' }>) : [];
        const out = await appendWhiteboardElements({
          projectId: args.projectId ? String(args.projectId) : undefined,
          threadId: args.threadId ? String(args.threadId) : undefined,
          botId: args.botId ? String(args.botId) : undefined,
          items: rawItems.map((it) => ({
            id: it.id ? String(it.id) : undefined,
            kind: (it.kind ? String(it.kind) : 'section') as WhiteboardItemKind,
            title: String(it.title || 'Node'),
            body: String(it.body || ''),
            tone: (it.tone ? String(it.tone) : 'cream') as WhiteboardTone,
            chartType: it.chartType ? (String(it.chartType) as WhiteboardChartType) : undefined,
            series: Array.isArray(it.series) ? (it.series as WhiteboardChartDatum[]) : undefined,
          })),
          edges: rawEdges,
        });
        result = {
          ok: true,
          projectId: out.project.id,
          name: out.project.name,
          addedItems: out.addedItems.length,
          addedEdges: out.addedEdges.length,
        };
        break;
      }
      case 'studio_sheet_update': {
        const base = `http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}`;
        const cur = (await fetch(`${base}/api/studio/sheets`).then((r) => r.json()).catch(() => ({}))) as {
          data?: { cells?: Record<string, string>; doc?: string };
        };
        const cells = { ...(cur.data?.cells || {}), [String(args.cell || 'A1').toUpperCase()]: String(args.value || '') };
        await fetch(`${base}/api/studio/sheets`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cells, doc: cur.data?.doc || '' }),
        });
        result = { ok: true, cell: String(args.cell || 'A1').toUpperCase(), value: String(args.value || '') };
        break;
      }
      case 'studio_create_document': {
        const port = process.env.AGES_API_PORT || process.env.PORT || 4320;
        const res = await fetch(`http://127.0.0.1:${port}/api/docs/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: String(args.title || 'Aegis Document'),
            format: String(args.format || 'md'),
            content: String(args.content || ''),
            projectId: args.projectId ? String(args.projectId) : undefined,
            threadId: args.threadId ? String(args.threadId) : undefined,
          }),
        });
        result = await res.json();
        break;
      }
      case 'studio_create_motion': {
        const port = process.env.AGES_API_PORT || process.env.PORT || 4320;
        const res = await fetch(`http://127.0.0.1:${port}/api/studio/motion/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: String(args.prompt || 'Product Launch Motion Intro'),
            title: args.title ? String(args.title) : undefined,
            threadId: args.threadId ? String(args.threadId) : undefined,
          }),
        });
        result = await res.json();
        break;
      }
      case 'studio_project_read': {
        const studio = String(args.studio || 'whiteboard');
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/studio/projects/${encodeURIComponent(studio)}/${encodeURIComponent(String(args.projectId || ''))}`);
        result = await res.json();
        break;
      }
      case 'studio_project_update': {
        const studio = String(args.studio || 'whiteboard');
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/studio/projects/${encodeURIComponent(studio)}/${encodeURIComponent(String(args.projectId || ''))}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: args.name !== undefined ? String(args.name) : undefined,
            tokens: args.tokens !== undefined ? String(args.tokens) : undefined,
            payload: args.payload !== undefined ? args.payload : undefined,
          }),
        });
        result = await res.json();
        break;
      }
      case 'studio_project_create': {
        const studio = String(args.studio || 'whiteboard');
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/studio/projects/${encodeURIComponent(studio)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: String(args.name || 'Untitled Project'),
            linkMode: args.linkMode ? String(args.linkMode) : undefined,
            linkTarget: args.linkTarget ? String(args.linkTarget) : undefined,
          }),
        });
        result = await res.json();
        break;
      }
      case 'studio_generate_3d': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/visual/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: String(args.prompt || 'Transformer architecture'), mode: '3d', style: 'pbr' }),
        });
        result = await res.json();
        break;
      }
      case 'azure_cloud_status': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/azure/status`);
        result = await res.json();
        break;
      }
      case 'azure_sandbox_exec': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/azure/sandbox/exec`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: String(args.command || 'uname -a'), cwd: args.cwd ? String(args.cwd) : undefined }),
        });
        result = await res.json();
        break;
      }
      case 'gws_gmail_send':
      case 'domain_mail_send': {
        const res = await fetch(`http://127.0.0.1:${process.env.AGES_API_PORT || process.env.PORT || 4320}/api/gws/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            to: String(args.to || ''),
            subject: String(args.subject || ''),
            body: String(args.body || ''),
            botId: args.botId ? String(args.botId) : undefined,
          }),
        });
        result = await res.json();
        break;
      }
      case 'desktop_capture_screen': {
        result = await ctx.computerUse.captureScreen(Number(args.maxWidth || 1280));
        break;
      }
      case 'desktop_click_at': {
        result = await ctx.computerUse.mouseClickAt(
          Number(args.x || 0),
          Number(args.y || 0),
          args.button === 'right' ? 'right' : 'left',
        );
        break;
      }
      case 'desktop_type_text': {
        result = await ctx.computerUse.typeText(String(args.text || ''), Boolean(args.submit));
        break;
      }
      case 'desktop_scroll_at': {
        result = await ctx.computerUse.scrollAt(Number(args.x || 640), Number(args.y || 400), Number(args.dy ?? -360));
        break;
      }
      case 'desktop_take_control': {
        result = ctx.computerUse.setTakeControl(Boolean(args.enabled));
        break;
      }
      case 'browser_click_at': {
        result = await ctx.browser.clickAt(Number(args.x || 0), Number(args.y || 0));
        break;
      }
      case 'browser_type_text': {
        result = await ctx.browser.typeText(String(args.text || ''), Boolean(args.submit));
        break;
      }
      case 'browser_take_control': {
        result = await ctx.browser.setTakeControl(Boolean(args.enabled));
        break;
      }
      case 'opencode_run': {
        const port = process.env.AGES_API_PORT || process.env.PORT || 4320;
        const res = await fetch(`http://127.0.0.1:${port}/api/opencode/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: String(args.prompt || ''),
            workspace: args.workspace ? String(args.workspace) : undefined,
            agent: args.agent ? String(args.agent) : 'build',
          }),
        });
        result = await res.json();
        break;
      }
      case 'opencode_status': {
        const port = process.env.AGES_API_PORT || process.env.PORT || 4320;
        const res = await fetch(`http://127.0.0.1:${port}/api/opencode/status`);
        result = await res.json();
        break;
      }
      case 'hex_rewrite': {
        const port = process.env.AGES_API_PORT || process.env.PORT || 4320;
        const res = await fetch(`http://127.0.0.1:${port}/api/hex/rewrite`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: String(args.text || ''),
            instruction: args.instruction ? String(args.instruction) : undefined,
          }),
        });
        result = await res.json();
        break;
      }
      case 'hex_history': {
        const port = process.env.AGES_API_PORT || process.env.PORT || 4320;
        const q = args.query ? `?q=${encodeURIComponent(String(args.query))}` : '';
        const res = await fetch(`http://127.0.0.1:${port}/api/hex/history${q}`);
        result = await res.json();
        break;
      }
      case 'memory_stats': {
        result = ctx.db.getMemoryStats();
        break;
      }
      case 'memory_reindex': {
        result = ctx.db.reindexAllMemoryEmbeddings();
        break;
      }
      case 'desktop_computer_use_loop': {
        const goal = String(args.goal || '').trim();
        if (!goal) throw new Error('goal is required for desktop_computer_use_loop');
        result = await ctx.computerUse.runHybridComputerUseLoop({
          goal,
          app: args.app ? String(args.app) : undefined,
          maxSteps: Number(args.maxSteps || 5),
          preferVision: Boolean(args.preferVision),
          decideNext: async (loopCtx) => {
            const recentSteps = loopCtx.history
              .slice(-6)
              .map((h) => `[s${h.step} ${h.phase}/${h.engine}] ${h.action}: ${h.detail} (ok=${h.ok})`)
              .join('\n');
            const sysPrompt = `You are the Aegis Hybrid Computer Use Controller (Vercel agent-desktop UIA + Vision Model).
Rules:
1. Prefer agent-desktop UIA @ref actions (click_ref, double_click_ref, type_ref, set_value_ref, scroll_ref, press, focus_window, launch_app, wait) whenever a matching @ref exists in the UIA JSON tree.
2. Only use Vision pixel coordinates (click_at with x,y on ${loopCtx.screenWidth}x${loopCtx.screenHeight}) when no UIA @ref exists for the target (canvas/custom UI).
3. Return ONLY strict JSON matching:
{"thought":"short reasoning","done":false,"action":"click_ref|double_click_ref|right_click_ref|type_ref|set_value_ref|scroll_ref|press|click_at|type_text|focus_window|launch_app|wait|done","ref":"@s...:eN","text":"","keys":"","x":0,"y":0,"dy":-300,"app":"","ms":500,"summary":""}`;
            const userPrompt = `Goal: ${loopCtx.goal}
Step: ${loopCtx.step} | Active Window: ${loopCtx.activeWindow} | Screen: ${loopCtx.screenWidth}x${loopCtx.screenHeight}
Recent History:
${recentSteps || '(none)'}

agent-desktop UIA Tree JSON (compact):
${loopCtx.uiaJson.slice(0, 4800)}`;

            const visionRes = await runCloudVisionOrJson({
              systemPrompt: sysPrompt,
              userPrompt,
              imageDataUrl: loopCtx.screenshotDataUrl,
              jsonMode: true,
              preferredApiKey: settings.providers[settings.activeProviderId]?.apiKey,
              allowTextFallbackOnImage: true,
            });
            try {
              const raw = (visionRes.text || '').trim();
              const jsonMatch = raw.match(/\{[\s\S]*\}/);
              if (jsonMatch) {
                const parsed = JSON.parse(jsonMatch[0]) as ComputerUseStepDecision;
                if (parsed && parsed.action) return parsed;
              }
            } catch {}
            return {
              done: true,
              action: 'done',
              summary: visionRes.text?.slice(0, 240) || 'Observed desktop state and paused.',
            };
          },
        });
        break;
      }
      case 'desktop_get_prop': {
        result = await ctx.computerUse.getElementProp(
          String(args.ref || ''),
          (String(args.prop || 'text') as 'text' | 'value' | 'title' | 'bounds' | 'role' | 'states'),
        );
        break;
      }
      case 'desktop_is_state': {
        result = await ctx.computerUse.checkElementState(
          String(args.ref || ''),
          (String(args.state || 'visible') as 'visible' | 'enabled' | 'checked' | 'focused' | 'expanded' | 'selected'),
        );
        break;
      }
      case 'desktop_press_combo': {
        result = await ctx.computerUse.pressCombo(String(args.combo || args.keys || 'return'));
        break;
      }
      case 'desktop_wait': {
        result = await ctx.computerUse.waitFor({
          ms: args.ms ? Number(args.ms) : undefined,
          element: args.element ? String(args.element) : undefined,
          text: args.text ? String(args.text) : undefined,
          window: args.window ? String(args.window) : undefined,
          timeoutMs: args.timeoutMs ? Number(args.timeoutMs) : undefined,
        });
        break;
      }
      case 'desktop_batch': {
        const commands = Array.isArray(args.commands) ? (args.commands as Array<Record<string, unknown>>) : [];
        result = await ctx.computerUse.batch(commands);
        break;
      }
      case 'desktop_hover_ref': {
        result = await ctx.computerUse.hoverRef(String(args.ref || ''));
        break;
      }
      case 'desktop_drag': {
        result = await ctx.computerUse.drag(String(args.from || ''), String(args.to || ''));
        break;
      }
      case 'desktop_list_surfaces': {
        result = await ctx.computerUse.listSurfaces(args.app ? String(args.app) : undefined);
        break;
      }
      case 'desktop_notifications': {
        result = await ctx.computerUse.listNotifications();
        break;
      }
      case 'desktop_launch_cdp': {
        result = await ctx.computerUse.launchWithCdp(String(args.app || 'chrome'));
        break;
      }
      case 'cloud_gemini_code': {
        result = await callCloudGemini('code', {
          prompt: String(args.task || args.prompt || ''),
          language: args.language ? String(args.language) : undefined,
          context: args.context ? String(args.context) : undefined,
        });
        break;
      }
      case 'cloud_gemini_reason': {
        result = await callCloudGemini('reason', {
          prompt: String(args.prompt || ''),
          system: args.system ? String(args.system) : undefined,
        });
        break;
      }
      case 'cloud_gemini_review': {
        result = await callCloudGemini('review', {
          code: String(args.code || ''),
          context: args.criteria ? String(args.criteria) : undefined,
        });
        break;
      }
      case 'gemini_web_consult': {
        result = await runGeminiWebTurn({
          prompt: String(args.prompt || ''),
          model: args.model ? String(args.model) : undefined,
          thinking: args.thinking ? String(args.thinking) : undefined,
          threadId: args.threadId ? String(args.threadId) : 'agent-gemini-web',
          newThread: Boolean(args.newThread),
          timeoutMs: 150_000,
        });
        break;
      }
      case 'gemini_web_model': {
        result = await setGeminiWebModel(String(args.model || 'Neon'), args.thinking ? String(args.thinking) : undefined);
        break;
      }
      case 'aegis_code_batch_cli': {
        const cwd = String(args.cwd || process.cwd());
        const commands = Array.isArray(args.commands) ? args.commands.map((c) => String(c)).slice(0, 6) : [];
        const outputs: Array<{ command: string; ok: boolean; compactOutput: string }> = [];
        for (const cmd of commands) {
          if (/(rm\s+-rf|del\s+\/s|format\s+|shutdown|reg\s+delete)/i.test(cmd)) {
            outputs.push({ command: cmd, ok: false, compactOutput: 'Blocked destructive command in batch CLI.' });
            continue;
          }
          try {
            const { stdout, stderr } = await execFileAsync(
              'powershell.exe',
              ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
              { cwd: existsSync(cwd) ? cwd : process.cwd(), timeout: 15000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
            );
            const rawLines = `${stdout}\n${stderr}`.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
            // Token-saving line deduplication + smart head/tail compression
            const deduped: string[] = [];
            for (const l of rawLines) {
              if (deduped[deduped.length - 1] !== l) deduped.push(l);
            }
            const compact =
              deduped.length > 48
                ? [...deduped.slice(0, 28), `... [${deduped.length - 44} lines compressed] ...`, ...deduped.slice(-16)].join('\n')
                : deduped.join('\n');
            outputs.push({ command: cmd, ok: true, compactOutput: compact.slice(0, 2600) });
          } catch (e) {
            outputs.push({ command: cmd, ok: false, compactOutput: (e instanceof Error ? e.message : String(e)).slice(0, 600) });
          }
        }
        result = { ok: true, cwd, count: outputs.length, outputs };
        break;
      }
      default: {
        ctx.db.logAudit(toolName, args, 'error', `Unimplemented tool handler: ${toolName}`);
        return {
          ok: false,
          tool: toolName,
          error: `Tool "${toolName}" is not implemented in executeAgesTool. Choose an active tool from AGES_TOOL_CATALOG.`,
        };
      }
    }

    ctx.db.logAudit(toolName, args, 'ok', JSON.stringify(result ?? {}).slice(0, 400));
    ctx.onActivity?.({
      tool: toolName,
      category: def.category,
      phase: 'end',
      ok: true,
      summary: JSON.stringify(result ?? {}).slice(0, 180),
      durationMs: Date.now() - startedAt,
    });
    return { ok: true, tool: toolName, result };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.db.logAudit(toolName, args, 'error', msg);
    ctx.onActivity?.({ tool: toolName, category: def.category, phase: 'end', ok: false, summary: msg, durationMs: Date.now() - startedAt });
    return { ok: false, tool: toolName, error: msg };
  }
}
