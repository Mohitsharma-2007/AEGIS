# Ages — Unified Desktop AI Workstation Architecture

> **Workspace:** `D:\Ages`  
> **Target:** Windows 11 x64 (AMD Ryzen 7 260 + NVIDIA RTX 5050 8 GB, 16 GB RAM)  
> **Stack:** Electron + React 19 + TypeScript + Vite + Tailwind CSS + GSAP + Three.js + Rough.js + SQLite (FTS5 + local vector embeddings) + Playwright + `agent-desktop` UIA + Python FastAPI CUDA Voice Sidecar

---

## 1. Open-Source Synthesis ("All Repos Combined Into One")

Ages fuses architectural patterns from the strongest open-source agent ecosystems (November 2026) into a single, cohesive, local-first Electron desktop application:

| Source Repo / Project | Core Pattern Adopted in Ages |
|---|---|
| **`jasonkneen/openclicky`** (Hey Clicky OS) | Full-screen transparent overlay, freehand scribble + rectangle highlight guidance marks (`VisualGuidanceMark`), `[POINT:x,y]` / `[TYPE:x,y]` visual pointers, wake-word architecture (`WakeWordDetector`), provider discovery, 3D generation queue + asset index, and `gog` Google Workspace CLI skill. |
| **`CopilotKit/OpenDots`** | Single unified desktop host shell: Chat + Threads, Memory tiers, Files, Agents/Mailboxes, Connections/MCP, Settings, and provider catalog with `models.dev` discovery. |
| **`CopilotKit/OpenMuse`** | Persistent **Agent Computer** browser with live takeover console, durable task leases, activity receipts, and personal context management. |
| **`google-research/harness2`** | Editable **8-component harness tree** (`D:\Ages\harness\`): `system_prompt`, `guardrails`, `memory`, `skills`, `tool_guidance`, `scripts`, `subagents`, `plugins` + cue-indexed Experience Library (`EXPERIENCE.md`). |
| **`vercel-labs/agent-desktop`** | Vision-free Windows 11 **UI Automation (UIA)** accessibility tree control (`snapshot` → `@ref` click/type/set_value/focus/scroll) + automatic Vision fallback for canvas/non-UIA apps. |
| **`googleworkspace/cli` (`gws`) & `gogcli`** | Official Google Workspace CLI (`gws`) + `gog` adapter for Gmail, Drive, Calendar, Docs, Sheets with structured JSON output and read-back verification. |
| **`n8n-io/nod` + `mercury-agent` + `itsaplan`** | Markdown subagents (`harness/subagents/<name>/AGENT.md`), spawn-time frozen child permissions (fail-closed), durable SQLite task/mail queue with leases, and concurrency caps. |
| **Sightline (`D:\Aegis 2\aegis\apps\sightline`)** | Deterministic 2D/3D scene compiler + procedural engineering models (cutaway turbofan jet engine, brain, circuits) upgraded with **Hand-Drawn Sketchy Toon + Ink Outline** Three.js rendering, **GSAP** camera flights, **Raycaster region Q&A**, and SQLite **3D Asset Memory Cache**. |

---

## 2. Core Subsystems

### 2.1 Provider Directory & Keyless/Stealth Mode (`src/shared/providers.ts` & `src/server/providers.ts`)
- Searchable provider catalog seeded with `models.dev`-style metadata + live `/models` discovery:
  - **Pinned:** OpenRouter, Groq, NVIDIA NIM, Google Gemini, OpenAI, Anthropic, Ollama (local), **Inception Labs** (direct + OpenRouter Mercury fallback), Custom OpenAI-Compatible, Custom Anthropic-Compatible.
  - **Extended:** Cerebras, Mistral, GitHub Models, DeepSeek, Together AI, Fireworks, xAI, LM Studio, llama.cpp.
  - **Keyless / Stealth Mode:** Zero-key local (Ollama/LM Studio) + optional-key free community endpoints (Pollinations.ai OpenAI-compatible router, OpenRouter `:free` auto-routing) with an explicit `"No API key required"` mode.

### 2.2 Full-Screen Transparent Overlay + Sketchy 2D & Inline Hybrid 3D (`src/overlay/`)
- **Global Hotkey:** Native Windows low-level keyboard hook (`electron/native-hotkey.ps1` using `WH_KEYBOARD_LL`) cleanly captures **`Win + Shift`** chord release without breaking `Win + Shift + S` or popping the Start Menu, plus customizable Electron shortcuts (`Alt + Shift + A`, `Ctrl + Shift + A`).
- **8 Annotation Tools:** `Drag Crop`, `Freehand Circle`, `Pen`, `Arrow`, `Highlight`, `Text Box`, `Clear`, plus `2D / 3D` mode toggle & voice prompt trigger.
- **2D Sketchy Engine (`src/overlay/Sketch2DEngine.ts`):** Powered by **Rough.js** with animated virtual pen-tip stroke playback in hand-drawn sketchbook marker colors (amber `#f59e0b`, cyan `#06b6d4`, coral `#f43f5e`, chalk `#f8fafc`, emerald `#10b981`).
- **Inline Hybrid 3D Engine (`src/overlay/ThreeDStudio.tsx` + `src/shared/threeBrain.ts`):**
  - Renders **directly inside the selected overlay region** (draggable, resizable, orbit, pan, zoom in/out, cutaway slider, exploded view — no modal popup!).
  - **Style Modes:** Default **Hand-Drawn Sketchy 3D** (toon shading + inverted-hull ink outlines + warm studio lighting) with 1-click toggle to **Realistic PBR**.
  - **Hybrid 3D Brain Pipeline:**
    1. **SQLite 3D Asset Cache Lookup (0 tokens):** Semantic match against `assets_3d` table first.
    2. **Built-in High-Detail Procedural Models:** Turbofan Jet Engine (cutaway + spinning fan/compressor/turbine + animated airflow streamlines), Human Brain (frontal/parietal/temporal/occipital lobes, cerebellum, brainstem, pulsing neural pathways), Heart, Planetary Gearbox, CPU Architecture, DNA Double Helix.
    3. **LLM Procedural Three.js Compiler:** Structured `Ages3DSceneSpec` + safe procedural geometry builder that automatically saves every newly generated 3D model to `assets_3d` for zero-token reuse.
  - **Interactive Region Q&A + Follow-Ups:** Clicking or circling any part on the 3D canvas triggers `THREE.Raycaster` → resolves part metadata → Ages explains that exact component and displays interactive **GSAP-animated follow-up chips** (e.g., *"Zoom closer & inspect internal structure?"*, *"Animate flow/signals here?"*, *"Save to Memory"*). Accepting smoothly flies the camera with GSAP.

### 2.3 Multilingual India Voice Engine & ONNX Wake Word (`services/voice/` + `src/renderer/lib/wakeWord.ts`)
- **ONNX Wake Word ("Hey Ages"):** Browser/Electron AudioWorklet MFCC + lightweight ONNX feature extractor (`onnxruntime-web` / spectral embedding fallback) with a **3-sample Voice Enrollment Wizard** storing personalized cosine voiceprint templates in SQLite.
- **Silero VAD:** Instant barge-in detection.
- **Python FastAPI CUDA Voice Sidecar (`services/voice/server.py`):**
  - Tuned for **RTX 5050 8 GB VRAM**: `faster-whisper` (`large-v3-turbo`, int8/fp16) for English + Hindi + Hinglish, optional AI4Bharat `IndicConformer` hook, **Edge-TTS** (`en-IN-NeerjaNeural` / `hi-IN-SwaraNeural` / `en-IN-PrabhatNeural`) zero-VRAM default + `Kokoro-82M` / `Qwen3-TTS` / `Chatterbox Multilingual` local engines + markdown/punctuation speech sanitizer.

### 2.4 SQLite Memory Engine & Transcript Manager (`src/server/memory.ts`)
- Database: `D:\Ages\data\ages.db` (Node built-in `node:sqlite` / `better-sqlite3` with WAL mode + FTS5).
- **Tables:** `threads`, `messages`, `transcripts`, `memories` (short-term + long-term + pinned + provenance + local embeddings), `memories_fts`, `knowledge_edges` (temporal entity-relation graph), `assets_3d` (reusable 3D/2D recipes + embeddings), `agent_runs`, `agent_mail`, `mcp_servers`, `plugins`, `audit_log`.

### 2.5 Custom Ages Browser, Hybrid Computer Use & ~60 Dedicated Tools (`src/server/tools/`)
- **Custom Ages Browser (`src/server/browser.ts`):** Sandboxed Playwright Chromium with injected **Ages Custom Cursor** (smooth Bezier glide, click ripple, label badge) and `@b1..@bN` numbered DOM refs, embedded preview + optional visible window toggle.
- **Hybrid Computer Use (`src/server/computerUse.ts`):** Vision-free Windows 11 UIA via `agent-desktop` CLI (`snapshot` → `click`/`type`/`set_value`/`focus`/`scroll`) + Vision coordinate fallback.
- **Google Workspace CLI (`src/server/gws.ts`):** Auto-detects `gws` (`@googleworkspace/cli`) and `gog` (`gogcli`) for structured JSON Gmail/Drive/Calendar/Docs/Sheets workflows.
- **60 Permission-Gated Tools** organized across 7 namespaces: Desktop UIA (14), Ages Browser (14), Overlay/2D/3D (10), Memory & Transcripts (8), Filesystem/Shell/Telemetry (6), Subagents & Harness² (6), MCP/Plugins/GWS (4) = **62 tools**.

### 2.6 Antigravity-Inspired Subagents & Harness² (`harness/` & `src/server/subagents.ts`)
- Editable Markdown charters in `D:\Ages\harness\subagents\`: `3d-architect.md`, `desktop-operator.md`, `browser-pilot.md`, `vision-analyst.md`, `researcher.md`, `coder.md`.
- Fail-closed child permission scopes, durable SQLite run queue, inter-agent mailbox, and dynamic MCP (`stdio`/`http`) + Plugin loader.
