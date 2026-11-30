/**
 * Native TypeScript client linking Aegis Science (React) directly to the
 * local OpenScience engine via Ages's same-origin proxy (/api/os/*)
 * and Ages's SQLite/Python/Connector endpoints (/api/science/*).
 * Zero iframes — direct HTTP + SSE integration.
 */

export interface OsProject {
  id: string;
  worktree: string;
  name?: string;
  origin?: string;
  time?: {
    created?: number;
    updated?: number;
    activity?: number;
    archived?: number;
  };
}

export interface OsSession {
  id: string;
  projectID?: string;
  directory?: string;
  title?: string;
  time?: {
    created?: number;
    updated?: number;
  };
}

export interface OsMessagePart {
  id?: string;
  sessionID?: string;
  messageID?: string;
  type: string;
  text?: string;
  tool?: string;
  callID?: string;
  filename?: string;
  url?: string;
  mime?: string;
  time?: { start?: number; end?: number };
  state?: {
    status?: string;
    input?: Record<string, unknown>;
    output?: string;
    error?: string;
    title?: string;
    time?: { start?: number; end?: number };
    metadata?: Record<string, unknown>;
  };
  [key: string]: unknown;
}

export interface OsMessageEntry {
  info: {
    id: string;
    sessionID?: string;
    role: 'user' | 'assistant';
    modelID?: string;
    providerID?: string;
    agent?: string;
    tokens?: {
      input?: number;
      output?: number;
      reasoning?: number;
      cache?: { read?: number; write?: number };
    };
    time?: { created?: number; completed?: number };
    error?: { name?: string; data?: { message?: string } };
  };
  parts: OsMessagePart[];
}

export interface OsProviderModel {
  providerID: string;
  providerName: string;
  modelID: string;
  modelName: string;
  reasoning?: boolean;
  contextLimit?: number;
}

export interface OsFileNode {
  name: string;
  path: string;
  absolute?: string;
  type: 'file' | 'directory';
  ignored?: boolean;
}

export interface OsStoredArtifact {
  id: string;
  title?: string;
  filename?: string;
  kind?: string;
  mimeType?: string;
  size?: number;
  state?: 'active' | 'trash';
  currentVersionID?: string;
  createdAt?: number;
  updatedAt?: number;
  sourcePath?: string;
  sessionID?: string;
  /** Engine returns the current immutable version inline. */
  current?: {
    id?: string;
    version?: number;
    filename?: string;
    mimeType?: string;
    size?: number;
    createdAt?: number;
  };
  versions?: Array<{ id?: string; version?: number; filename?: string; mimeType?: string; size?: number }>;
}

export interface OsTodoItem {
  id?: string;
  content: string;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  priority?: string;
}

function projectHeaders(project?: { id?: string; worktree?: string }): Record<string, string> {
  const h: Record<string, string> = {};
  if (project?.worktree) h['x-openscience-directory'] = project.worktree;
  if (project?.id) h['x-openscience-project'] = project.id;
  return h;
}

async function osJson<T>(
  path: string,
  opts?: { method?: string; body?: unknown; project?: { id?: string; worktree?: string } },
): Promise<T> {
  const res = await fetch(`/api/os${path}`, {
    method: opts?.method || 'GET',
    headers: {
      Accept: 'application/json',
      ...(opts?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...projectHeaders(opts?.project),
    },
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Aegis Science engine error (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function modelRank(m: OsProviderModel): number {
  const id = `${m.providerID}/${m.modelID}`.toLowerCase();
  if (m.reasoning) return 0;
  if (/opus|sonnet|claude|gpt-5|o3|o1|r1|reasoner|thinking|gemini-2\.5|gemini-3|qwen3|deepseek-r/.test(id)) return 1;
  if (/mercury|llama-3\.3|qwen|deepseek|gpt-4/.test(id)) return 2;
  return 3;
}

export const openScienceClient = {
  async listProjects(): Promise<OsProject[]> {
    const data = await osJson<OsProject[]>('/project');
    return Array.isArray(data) ? data : [];
  },

  async createProject(input: { name: string; sources?: string[] }): Promise<OsProject> {
    const payload: Record<string, unknown> = {
      name: input.name.trim(),
    };
    if (input.sources && input.sources.length > 0) {
      payload.sources = input.sources.map((p) => ({ path: p, access: 'read-write' }));
    }
    return osJson<OsProject>('/global/project', { method: 'POST', body: payload });
  },

  async listSessions(project: OsProject): Promise<OsSession[]> {
    const data = await osJson<OsSession[]>('/session', { project });
    return Array.isArray(data) ? data : [];
  },

  async createSession(project: OsProject, title?: string): Promise<OsSession> {
    return osJson<OsSession>('/session', {
      method: 'POST',
      project,
      body: title ? { title } : {},
    });
  },

  async deleteSession(project: OsProject, sessionID: string): Promise<void> {
    await osJson(`/session/${encodeURIComponent(sessionID)}`, {
      method: 'DELETE',
      project,
    });
  },

  async listMessages(project: OsProject, sessionID: string): Promise<OsMessageEntry[]> {
    const data = await osJson<OsMessageEntry[]>(`/session/${encodeURIComponent(sessionID)}/message`, {
      project,
    });
    return Array.isArray(data) ? data : [];
  },

  async listTodos(project: OsProject, sessionID: string): Promise<OsTodoItem[]> {
    try {
      const data = await osJson<OsTodoItem[]>(`/session/${encodeURIComponent(sessionID)}/todo`, { project });
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  },

  async sendPromptAsync(
    project: OsProject,
    sessionID: string,
    input: {
      text: string;
      agent?: 'research' | 'plan';
      model?: { providerID: string; modelID: string };
      effort?: 'minimal' | 'low' | 'medium' | 'high';
      reasoningEffort?: 'minimal' | 'low' | 'medium' | 'high';
      delegationLevel?: 'off' | 'light' | 'standard' | 'high';
      delegationAutonomy?: 'interactive' | 'balanced' | 'autonomous';
    },
  ): Promise<void> {
    const body: Record<string, unknown> = {
      parts: [{ type: 'text', text: input.text }],
    };
    if (input.agent) body.agent = input.agent;
    if (input.model) body.model = input.model;
    const chosenEffort = input.reasoningEffort || input.effort;
    if (chosenEffort) {
      // Map UI reasoning effort to OpenScience's variant + research effort contract
      body.variant = chosenEffort;
      body.effort =
        chosenEffort === 'high'
          ? 'ultra'
          : chosenEffort === 'medium'
            ? 'high'
            : 'normal';
    }
    if (input.delegationLevel) {
      body.delegation = input.delegationLevel !== 'off';
      body.delegationSettings = {
        level: input.delegationLevel,
        autonomy: input.delegationAutonomy || 'balanced',
      };
    }
    await osJson(`/session/${encodeURIComponent(sessionID)}/prompt_async`, {
      method: 'POST',
      project,
      body,
    });
  },

  async abortSession(project: OsProject, sessionID: string): Promise<void> {
    await osJson(`/session/${encodeURIComponent(sessionID)}/abort`, {
      method: 'POST',
      project,
    });
  },

  async listFiles(project: OsProject, dirPath = ''): Promise<OsFileNode[]> {
    if (!project?.worktree) return [];
    const qs = `?path=${encodeURIComponent(dirPath)}`;
    const data = await osJson<OsFileNode[]>(`/file${qs}`, { project });
    return Array.isArray(data) ? data : [];
  },

  async findFiles(project: OsProject, query: string): Promise<string[]> {
    if (!project?.worktree) return [];
    const data = await osJson<string[]>(
      `/find/file?query=${encodeURIComponent(query)}&limit=40`,
      { project },
    );
    return Array.isArray(data) ? data : [];
  },

  async readFileContent(project: OsProject, filePath: string): Promise<{ content: string; type?: string }> {
    if (!project?.worktree || !filePath) return { content: '' };
    const data = await osJson<{ content?: string; type?: string }>(
      `/file/content?path=${encodeURIComponent(filePath)}`,
      { project },
    );
    return { content: String(data?.content ?? ''), type: data?.type };
  },

  async saveFileContent(project: OsProject, filePath: string, content: string): Promise<void> {
    if (!project?.worktree || !filePath) return;
    await osJson('/file/content', {
      method: 'PUT',
      project,
      body: { path: filePath, content },
    });
  },

  async listArtifactStore(project: OsProject, state: 'active' | 'trash' = 'active'): Promise<OsStoredArtifact[]> {
    if (!project?.worktree) return [];
    try {
      const data = await osJson<OsStoredArtifact[]>(`/file/artifact-store?state=${state}`, { project });
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  },

  async listFileArtifacts(project: OsProject): Promise<Array<{ path: string; name?: string; size?: number; mimeType?: string }>> {
    if (!project?.worktree) return [];
    try {
      const data = await osJson<Array<{ path: string; name?: string; size?: number; mimeType?: string }>>(
        '/file/artifacts',
        { project },
      );
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  },

  getRawFileUrl(project: OsProject, filePath: string): string {
    const params = new URLSearchParams({ path: filePath });
    if (project.worktree) params.set('directory', project.worktree);
    return `/api/os/file/raw?${params.toString()}`;
  },

  getArtifactRawUrl(project: OsProject, artifactId: string, versionID?: string): string {
    const params = new URLSearchParams();
    if (versionID) params.set('versionID', versionID);
    if (project.worktree) params.set('directory', project.worktree);
    const qs = params.toString();
    return `/api/os/file/artifact-store/${encodeURIComponent(artifactId)}/raw${qs ? `?${qs}` : ''}`;
  },

  async listConnectedModels(): Promise<OsProviderModel[]> {
    try {
      const data = await osJson<{
        all?: Array<{
          id: string;
          name?: string;
          models?: Record<
            string,
            { id?: string; name?: string; reasoning?: boolean; limit?: { context?: number } }
          >;
        }>;
        connected?: string[];
      }>('/provider');
      const connected = new Set(data?.connected || []);
      const out: OsProviderModel[] = [];
      for (const prov of data?.all || []) {
        if (connected.size > 0 && !connected.has(prov.id)) continue;
        const models = prov.models || {};
        for (const [mKey, mVal] of Object.entries(models).slice(0, 16)) {
          out.push({
            providerID: prov.id,
            providerName: prov.name || prov.id,
            modelID: mVal?.id || mKey,
            modelName: mVal?.name || mKey,
            reasoning: Boolean(mVal?.reasoning),
            contextLimit: mVal?.limit?.context,
          });
        }
      }
      out.sort((a, b) => modelRank(a) - modelRank(b));
      return out;
    } catch {
      return [];
    }
  },

  subscribeEvents(onEvent: (evt: { type?: string; properties?: Record<string, unknown> }) => void): () => void {
    let es: EventSource | null = null;
    try {
      es = new EventSource('/api/os/global/event');
      es.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as {
            payload?: { type?: string; properties?: Record<string, unknown> };
            type?: string;
            properties?: Record<string, unknown>;
          };
          onEvent(parsed.payload || parsed);
        } catch {}
      };
    } catch {}
    return () => {
      try {
        es?.close();
      } catch {}
    };
  },
};
