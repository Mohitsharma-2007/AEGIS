import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Check, Copy, FolderKanban, FolderOpen, Link2, MessageSquare, Plus, Trash2, Video } from 'lucide-react';

export type StudioKind = 'whiteboard' | 'motion' | 'sheets_docs' | 'meeting' | 'legal';
export type StudioLinkMode = 'standalone' | 'main_chat' | 'bot_chat' | 'meeting';

export interface StudioProjectItem<T = unknown> {
  id: string;
  studio: StudioKind;
  name: string;
  workspacePath?: string;
  linkMode: StudioLinkMode;
  linkedThreadId?: string;
  linkedThreadLabel?: string;
  linkedBotId?: string;
  linkedBotName?: string;
  linkedMeetingId?: string;
  linkedMeetingLabel?: string;
  payload: T;
  createdAt: string;
  updatedAt: string;
}

export type StudioProjectMetaPatch<T = unknown> = Partial<
  Pick<
    StudioProjectItem<T>,
    | 'name'
    | 'workspacePath'
    | 'linkMode'
    | 'linkedThreadId'
    | 'linkedThreadLabel'
    | 'linkedBotId'
    | 'linkedBotName'
    | 'linkedMeetingId'
    | 'linkedMeetingLabel'
  >
>;

interface LinkTargetThread {
  id: string;
  title: string;
}

interface LinkTargetBot {
  id: string;
  name: string;
}

interface LinkTargetMeeting {
  id: string;
  title: string;
}

const STUDIO_PREFIX: Record<StudioKind, string> = {
  whiteboard: 'prj_wb',
  motion: 'prj_mot',
  sheets_docs: 'prj_doc',
  meeting: 'prj_mtg',
  legal: 'prj_leg',
};

export function createProjectId(studio: StudioKind): string {
  return `${STUDIO_PREFIX[studio]}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
}

export function getDefaultWorkspacePath(studio: StudioKind, projectId: string): string {
  return `data/studio-projects/${studio}/${projectId}/workspace`;
}

/**
 * Persists a studio's project catalog via `/api/studio/projects/:studio` if mounted,
 * automatically falling back to `/api/studio/projects_<studio>` so multi-project storage
 * works seamlessly across all server builds.
 */
export async function loadStudioProjectCatalog<T>(studio: StudioKind): Promise<StudioProjectItem<T>[]> {
  try {
    const r = await fetch(`/api/studio/projects/${studio}`);
    if (r.ok) {
      const json = await r.json();
      if (json?.ok && Array.isArray(json.projects)) return json.projects as StudioProjectItem<T>[];
    }
  } catch {}
  try {
    const r2 = await fetch(`/api/studio/projects_${studio}`);
    if (r2.ok) {
      const json2 = await r2.json();
      if (json2?.ok && Array.isArray(json2.data)) return json2.data as StudioProjectItem<T>[];
    }
  } catch {}
  try {
    const raw = localStorage.getItem(`aegis_studio_projects_${studio}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as StudioProjectItem<T>[];
    }
  } catch {}
  return [];
}

export async function saveStudioProjectCatalog<T>(
  studio: StudioKind,
  projects: StudioProjectItem<T>[],
  changed?: StudioProjectItem<T>,
): Promise<void> {
  try {
    localStorage.setItem(`aegis_studio_projects_${studio}`, JSON.stringify(projects));
  } catch {}
  if (changed) {
    try {
      const r = await fetch(`/api/studio/projects/${studio}/${encodeURIComponent(changed.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changed),
      });
      if (r.ok) return;
    } catch {}
  }
  try {
    await fetch(`/api/studio/projects_${studio}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(projects),
    });
  } catch {}
}

export async function removeStudioProjectRemote(studio: StudioKind, projectId: string): Promise<void> {
  try {
    await fetch(`/api/studio/projects/${studio}/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
  } catch {}
}

interface StudioProjectBarProps<T> {
  studio: StudioKind;
  projects: StudioProjectItem<T>[];
  activeProject: StudioProjectItem<T>;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (opts: {
    name: string;
    workspacePath?: string;
    linkMode: StudioLinkMode;
    linkedThreadId?: string;
    linkedThreadLabel?: string;
    linkedBotId?: string;
    linkedBotName?: string;
    linkedMeetingId?: string;
    linkedMeetingLabel?: string;
  }) => void;
  onUpdateProjectMeta: (patch: StudioProjectMetaPatch<T>) => void;
  onDeleteProject: (projectId: string) => void;
  dark?: boolean;
}

export function StudioProjectBar<T>({
  studio,
  projects,
  activeProject,
  onSelectProject,
  onCreateProject,
  onUpdateProjectMeta,
  onDeleteProject,
  dark = true,
}: StudioProjectBarProps<T>) {
  const [threads, setThreads] = useState<LinkTargetThread[]>([]);
  const [bots, setBots] = useState<LinkTargetBot[]>([]);
  const [meetings, setMeetings] = useState<LinkTargetMeeting[]>([]);
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftLinkMode, setDraftLinkMode] = useState<StudioLinkMode>('standalone');
  const [draftThreadId, setDraftThreadId] = useState('');
  const [draftBotId, setDraftBotId] = useState('');
  const [draftMeetingId, setDraftMeetingId] = useState('');
  const [copiedField, setCopiedField] = useState<'id' | 'ws' | null>(null);

  const loadTargets = useCallback(async () => {
    try {
      const [linkRes, tRes, bRes] = await Promise.all([
        fetch('/api/studio/link-targets').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/threads').then((r) => r.json()).catch(() => ({ threads: [] })),
        fetch('/api/agents/bots').then((r) => r.json()).catch(() => ({ bots: [] })),
      ]);
      const tList = Array.isArray(linkRes?.threads) && linkRes.threads.length > 0
        ? linkRes.threads
        : Array.isArray(tRes?.threads) ? tRes.threads : Array.isArray(tRes) ? tRes : [];
      const bList = Array.isArray(linkRes?.bots) && linkRes.bots.length > 0
        ? linkRes.bots
        : Array.isArray(bRes?.bots) ? bRes.bots : [];
      const mList = Array.isArray(linkRes?.meetings) ? linkRes.meetings : [];

      setThreads(tList.map((t: { id: string; title?: string }) => ({ id: t.id, title: t.title || t.id })));
      setBots(
        bList.length > 0
          ? bList.map((b: { id: string; name?: string }) => ({ id: b.id, name: b.name === 'Maus' ? 'Aegis' : (b.name || b.id) }))
          : [{ id: 'bot-aegis-pilot', name: 'Aegis' }],
      );
      setMeetings(mList.map((m: { id: string; title?: string }) => ({ id: m.id, title: m.title || m.id })));
    } catch {}
  }, []);

  useEffect(() => {
    void loadTargets();
  }, [loadTargets]);

  const workspacePath = activeProject.workspacePath || getDefaultWorkspacePath(studio, activeProject.id);

  const copyText = (field: 'id' | 'ws', value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1600);
  };

  const barCls = dark
    ? 'bg-[#101015] border-white/[0.07] text-[#ededef]'
    : 'bg-[#f4efe4] border-[#e4ddcf] text-[#1c1917]';
  const inputCls = dark
    ? 'bg-[#0b0b0e] border-white/[0.1] text-[#ededef]'
    : 'bg-white border-[#ddd4c4] text-[#1c1917]';
  const mutedCls = dark ? 'text-[#8c8c96]' : 'text-[#6e665c]';

  return (
    <div className={`px-3 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0 ${barCls}`}>
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span className="inline-flex items-center gap-1.5 font-semibold shrink-0">
          <FolderKanban className="w-3.5 h-3.5 text-[#d96b52]" />
          <span>Project</span>
        </span>

        <select
          value={activeProject.id}
          onChange={(e) => onSelectProject(e.target.value)}
          className={`px-2 py-1 rounded-lg border text-[11px] font-medium max-w-[200px] ${inputCls}`}
          title="Switch project"
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.id.slice(0, 12)})
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => copyText('id', activeProject.id)}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-mono text-[10px] ${inputCls} hover:border-[#d96b52]/50`}
          title="Copy Project ID"
        >
          <span>{activeProject.id}</span>
          {copiedField === 'id' ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Copy className="w-2.5 h-2.5 opacity-60" />}
        </button>

        <button
          type="button"
          onClick={() => copyText('ws', workspacePath)}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-mono text-[10px] max-w-[230px] truncate ${inputCls} hover:border-[#d96b52]/50`}
          title={`Workspace path: ${workspacePath}`}
        >
          <FolderOpen className="w-2.5 h-2.5 text-amber-400 shrink-0" />
          <span className="truncate">{workspacePath}</span>
          {copiedField === 'ws' ? <Check className="w-2.5 h-2.5 text-emerald-400 shrink-0" /> : <Copy className="w-2.5 h-2.5 opacity-60 shrink-0" />}
        </button>

        {/* Link Mode Switcher: Direct Project ID vs Main Chat Thread vs Bot Chat vs Meeting */}
        <div className="inline-flex items-center gap-1.5">
          <Link2 className="w-3 h-3 text-[#d96b52]" />
          <select
            value={activeProject.linkMode}
            onChange={(e) => {
              const mode = e.target.value as StudioLinkMode;
              if (mode === 'standalone') {
                onUpdateProjectMeta({
                  linkMode: 'standalone',
                  linkedThreadId: '',
                  linkedThreadLabel: '',
                  linkedBotId: '',
                  linkedBotName: '',
                  linkedMeetingId: '',
                  linkedMeetingLabel: '',
                });
              } else if (mode === 'main_chat') {
                const first = threads[0];
                onUpdateProjectMeta({
                  linkMode: 'main_chat',
                  linkedThreadId: activeProject.linkedThreadId || first?.id || '',
                  linkedThreadLabel: activeProject.linkedThreadLabel || first?.title || 'Main Chat Thread',
                });
              } else if (mode === 'bot_chat') {
                const firstBot = bots[0];
                onUpdateProjectMeta({
                  linkMode: 'bot_chat',
                  linkedBotId: activeProject.linkedBotId || firstBot?.id || 'bot-aegis-pilot',
                  linkedBotName: activeProject.linkedBotName || firstBot?.name || 'Aegis',
                });
              } else {
                const firstMeeting = meetings[0];
                onUpdateProjectMeta({
                  linkMode: 'meeting',
                  linkedMeetingId: activeProject.linkedMeetingId || firstMeeting?.id || '',
                  linkedMeetingLabel: activeProject.linkedMeetingLabel || firstMeeting?.title || 'Meeting',
                });
              }
            }}
            className={`px-2 py-1 rounded-lg border text-[10.5px] ${inputCls}`}
            title="Project linkage mode"
          >
            <option value="standalone">Direct Project ID</option>
            <option value="main_chat">Linked · Main Chat Thread</option>
            <option value="bot_chat">Linked · Bot Chat</option>
            <option value="meeting">Linked · Meeting</option>
          </select>

          {activeProject.linkMode === 'main_chat' && (
            <div className="inline-flex items-center gap-1">
              <MessageSquare className="w-3 h-3 text-sky-400" />
              <select
                value={activeProject.linkedThreadId || ''}
                onChange={(e) => {
                  const found = threads.find((t) => t.id === e.target.value);
                  onUpdateProjectMeta({ linkedThreadId: e.target.value, linkedThreadLabel: found?.title || e.target.value });
                }}
                className={`px-2 py-1 rounded-lg border text-[10.5px] max-w-[170px] ${inputCls}`}
              >
                <option value="">Select chat thread…</option>
                {threads.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {activeProject.linkMode === 'bot_chat' && (
            <div className="inline-flex items-center gap-1">
              <Bot className="w-3 h-3 text-[#d96b52]" />
              <select
                value={activeProject.linkedBotId || ''}
                onChange={(e) => {
                  const found = bots.find((b) => b.id === e.target.value);
                  onUpdateProjectMeta({ linkedBotId: e.target.value, linkedBotName: found?.name || e.target.value });
                }}
                className={`px-2 py-1 rounded-lg border text-[10.5px] max-w-[150px] ${inputCls}`}
              >
                <option value="">Select bot chat…</option>
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {activeProject.linkMode === 'meeting' && (
            <div className="inline-flex items-center gap-1">
              <Video className="w-3 h-3 text-emerald-400" />
              <select
                value={activeProject.linkedMeetingId || ''}
                onChange={(e) => {
                  const found = meetings.find((m) => m.id === e.target.value);
                  onUpdateProjectMeta({ linkedMeetingId: e.target.value, linkedMeetingLabel: found?.title || e.target.value });
                }}
                className={`px-2 py-1 rounded-lg border text-[10.5px] max-w-[160px] ${inputCls}`}
              >
                <option value="">Select meeting…</option>
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {creating ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!draftName.trim()) return;
              const th = threads.find((t) => t.id === draftThreadId);
              const bt = bots.find((b) => b.id === draftBotId);
              const mt = meetings.find((m) => m.id === draftMeetingId);
              onCreateProject({
                name: draftName.trim(),
                linkMode: draftLinkMode,
                linkedThreadId: draftLinkMode === 'main_chat' ? (th?.id || threads[0]?.id) : undefined,
                linkedThreadLabel: draftLinkMode === 'main_chat' ? (th?.title || threads[0]?.title) : undefined,
                linkedBotId: draftLinkMode === 'bot_chat' ? (bt?.id || bots[0]?.id) : undefined,
                linkedBotName: draftLinkMode === 'bot_chat' ? (bt?.name || bots[0]?.name) : undefined,
                linkedMeetingId: draftLinkMode === 'meeting' ? (mt?.id || meetings[0]?.id) : undefined,
                linkedMeetingLabel: draftLinkMode === 'meeting' ? (mt?.title || meetings[0]?.title) : undefined,
              });
              setDraftName('');
              setCreating(false);
            }}
            className="flex items-center gap-1.5"
          >
            <input
              autoFocus
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder="New project name…"
              className={`px-2 py-1 rounded-lg border text-[11px] w-36 ${inputCls}`}
            />
            <select
              value={draftLinkMode}
              onChange={(e) => setDraftLinkMode(e.target.value as StudioLinkMode)}
              className={`px-1.5 py-1 rounded-lg border text-[10.5px] ${inputCls}`}
            >
              <option value="standalone">Direct ID</option>
              <option value="main_chat">Link Chat</option>
              <option value="bot_chat">Link Bot</option>
              <option value="meeting">Link Meeting</option>
            </select>
            {draftLinkMode === 'main_chat' && threads.length > 0 && (
              <select
                value={draftThreadId || threads[0]?.id || ''}
                onChange={(e) => setDraftThreadId(e.target.value)}
                className={`px-1.5 py-1 rounded-lg border text-[10.5px] max-w-[110px] ${inputCls}`}
              >
                {threads.map((t) => (
                  <option key={t.id} value={t.id}>{t.title}</option>
                ))}
              </select>
            )}
            {draftLinkMode === 'bot_chat' && bots.length > 0 && (
              <select
                value={draftBotId || bots[0]?.id || ''}
                onChange={(e) => setDraftBotId(e.target.value)}
                className={`px-1.5 py-1 rounded-lg border text-[10.5px] max-w-[100px] ${inputCls}`}
              >
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            )}
            {draftLinkMode === 'meeting' && meetings.length > 0 && (
              <select
                value={draftMeetingId || meetings[0]?.id || ''}
                onChange={(e) => setDraftMeetingId(e.target.value)}
                className={`px-1.5 py-1 rounded-lg border text-[10.5px] max-w-[110px] ${inputCls}`}
              >
                {meetings.map((m) => (
                  <option key={m.id} value={m.id}>{m.title}</option>
                ))}
              </select>
            )}
            <button type="submit" className="px-2.5 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white font-medium">
              Create
            </button>
            <button type="button" onClick={() => setCreating(false)} className={`px-1.5 py-1 ${mutedCls}`}>
              Cancel
            </button>
          </form>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white font-medium transition"
            >
              <Plus className="w-3 h-3" /> New Project
            </button>
            {projects.length > 1 && (
              <button
                type="button"
                onClick={() => onDeleteProject(activeProject.id)}
                className={`p-1 rounded-lg hover:text-rose-400 ${mutedCls}`}
                title="Delete current project"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
