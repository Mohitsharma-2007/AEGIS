/**
 * Ages Modular Plugin Runtime — inspired by DeepSeek-Harness ("Everything is a Plugin"),
 * NousResearch Hermes-Agent (persistent cross-session memory hook), and Google ADK narrow typed tool contracts.
 */
import type { AgesMemoryDB } from './memory.js';
import type { PluginConfig } from '../shared/types.js';

export interface PluginHookContext {
  userInput: string;
  threadId: string;
  recalledMemories: number;
}

export interface AgesRuntimePlugin {
  id: string;
  name: string;
  category: string;
  version: string;
  toolPrefixes: string[];
  onBeforeTurn?: (ctx: PluginHookContext) => string | null;
}

const BUILTIN_RUNTIME_PLUGINS: AgesRuntimePlugin[] = [
  {
    id: 'plugin-sketch-3d',
    name: 'Hybrid Sketchy 2D/3D Studio',
    category: 'Visualization',
    version: '1.0.0',
    toolPrefixes: ['overlay_', 'render_3d_', 'draw_2d_', 'load_cached_3d_', 'save_3d_', 'camera_', 'annotate_3d_'],
    onBeforeTurn: (ctx) =>
      /(3d|brain|jet|engine|diagram|sketch|draw|explain)/i.test(ctx.userInput)
        ? 'Prefer SQLite 3D Asset Library cache lookup first (0 tokens) before generating a new Three.js scene.'
        : null,
  },
  {
    id: 'plugin-voice-india',
    name: 'Multilingual India Voice Pack',
    category: 'Voice',
    version: '1.0.0',
    toolPrefixes: ['voice_', 'transcript_'],
    onBeforeTurn: () => 'Keep spoken responses concise and free of raw markdown punctuation.',
  },
  {
    id: 'plugin-uia-cua',
    name: 'Vision-Free Windows UIA Computer Use',
    category: 'Computer Use',
    version: '1.0.0',
    toolPrefixes: ['desktop_'],
    onBeforeTurn: (ctx) =>
      /(open|click|window|app|chrome|vscode|notepad)/i.test(ctx.userInput)
        ? 'Use Vercel agent-desktop Windows 11 UIA accessibility tree before falling back to vision coordinates.'
        : null,
  },
  {
    id: 'plugin-ages-browser',
    name: 'Custom Ages Browser + Cursor',
    category: 'Browser',
    version: '1.0.0',
    toolPrefixes: ['browser_'],
  },
  {
    id: 'plugin-gws-cli',
    name: 'Google Workspace CLI Connector',
    category: 'Connectors',
    version: '1.0.0',
    toolPrefixes: ['gws_'],
  },
  {
    id: 'plugin-harness2',
    name: 'Harness² Self-Evolution Engine',
    category: 'Harness',
    version: '1.0.0',
    toolPrefixes: ['harness_', 'subagent_', 'agent_mail_'],
  },
];

export class AgesPluginManager {
  constructor(private readonly db: AgesMemoryDB) {}

  listEnabled(): Array<PluginConfig & { toolPrefixes: string[] }> {
    const dbPlugins = this.db.listPlugins();
    return dbPlugins
      .filter((p) => p.enabled)
      .map((p) => {
        const runtime = BUILTIN_RUNTIME_PLUGINS.find((r) => r.id === p.id);
        return { ...p, toolPrefixes: runtime?.toolPrefixes ?? [] };
      });
  }

  collectTurnDirectives(ctx: PluginHookContext): string[] {
    const enabledIds = new Set(this.db.listPlugins().filter((p) => p.enabled).map((p) => p.id));
    const directives: string[] = [];
    for (const plugin of BUILTIN_RUNTIME_PLUGINS) {
      if (!enabledIds.has(plugin.id)) continue;
      const hint = plugin.onBeforeTurn?.(ctx);
      if (hint) directives.push(`[${plugin.name}] ${hint}`);
    }
    return directives;
  }

  isToolEnabledByPlugins(toolName: string): boolean {
    const dbPlugins = this.db.listPlugins();
    for (const plugin of BUILTIN_RUNTIME_PLUGINS) {
      if (plugin.toolPrefixes.some((prefix) => toolName.startsWith(prefix))) {
        const row = dbPlugins.find((p) => p.id === plugin.id);
        if (row && !row.enabled) return false;
      }
    }
    return true;
  }
}
