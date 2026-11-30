import React, { useMemo, useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronRight,
  Eye,
  FileCode2,
  FileText,
  Globe,
  Layers,
  Monitor,
  Cpu,
  Terminal,
  Wrench,
} from 'lucide-react';

export interface WorkspaceToolCardLike {
  tool: string;
  status: 'ok' | 'error';
  summary: string;
  action?: 'open_3d' | 'open_browser' | 'open_desktop' | 'open_whiteboard' | 'open_drawing' | 'open_artifact';
  previewImage?: string;
  url?: string;
  projectId?: string;
  filePath?: string;
  fileName?: string;
  format?: string;
}

interface WorkspaceChainOfThoughtProps {
  steps: string[];
  toolCards?: WorkspaceToolCardLike[];
  isPending?: boolean;
  onSelectFile?: (fileName: string) => void;
  onInspectTool?: (card: WorkspaceToolCardLike) => void;
}

interface GroupedRow {
  id: string;
  kind: 'commands' | 'files' | 'vision' | 'browser' | 'memory' | 'reasoning';
  label: string;
  count: number;
  items: Array<{
    text: string;
    badge?: string;
    fileName?: string;
    status?: 'ok' | 'error';
    card?: WorkspaceToolCardLike;
  }>;
}

const FILE_EXT_REGEX = /\b([A-Za-z0-9_.-]+\.(?:ts|tsx|js|jsx|py|md|pdf|docx|xlsx|csv|pptx|tex|html|css|json|sql|sh|ps1|glb|gltf|obj|stl|mp4|webm|png|jpg|jpeg|webp|svg|c|cpp|rs|go))\b/gi;

function getExtBadge(filename: string): string {
  const ext = filename.split('.').pop()?.toUpperCase() || 'FILE';
  if (ext === 'TSX' || ext === 'TS') return 'TS';
  if (ext === 'JSX' || ext === 'JS') return 'JS';
  if (ext === 'JPEG') return 'JPG';
  return ext.slice(0, 4);
}

export const WorkspaceChainOfThought: React.FC<WorkspaceChainOfThoughtProps> = ({
  steps,
  toolCards = [],
  isPending = false,
  onSelectFile,
  onInspectTool,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const { groups, summaryHeadline, filePills } = useMemo(() => {
    const commandItems: GroupedRow['items'] = [];
    const fileItems: GroupedRow['items'] = [];
    const visionItems: GroupedRow['items'] = [];
    const browserItems: GroupedRow['items'] = [];
    const memoryItems: GroupedRow['items'] = [];
    const reasoningItems: GroupedRow['items'] = [];
    const seenFiles = new Set<string>();

    const extractFilesFromText = (txt: string) => {
      const matches = txt.match(FILE_EXT_REGEX);
      if (!matches) return;
      for (const m of matches) {
        const clean = m.trim();
        if (!seenFiles.has(clean.toLowerCase())) {
          seenFiles.add(clean.toLowerCase());
          fileItems.push({ text: clean, fileName: clean, badge: getExtBadge(clean) });
        }
      }
    };

    for (const card of toolCards) {
      extractFilesFromText(`${card.summary} ${card.fileName || ''} ${card.filePath || ''}`);
      if (card.fileName && !seenFiles.has(card.fileName.toLowerCase())) {
        seenFiles.add(card.fileName.toLowerCase());
        fileItems.push({
          text: card.fileName,
          fileName: card.fileName,
          badge: getExtBadge(card.fileName),
          status: card.status,
          card,
        });
      }
      if (/vision|screen|desktop|annotate|overlay/i.test(card.tool)) {
        visionItems.push({ text: card.summary || card.tool, badge: 'VISION', status: card.status, card });
      } else if (/browser|web|search|fetch|url/i.test(card.tool)) {
        browserItems.push({ text: card.summary || card.tool, badge: 'WEB', status: card.status, card });
      } else {
        commandItems.push({ text: `${card.tool} — ${card.summary}`, badge: card.status === 'error' ? 'ERR' : 'CMD', status: card.status, card });
      }
    }

    for (const rawStep of steps) {
      const step = String(rawStep || '').trim();
      if (!step) continue;
      extractFilesFromText(step);
      if (/screenshot|screen|ocr|vision|capture|desktop/i.test(step)) {
        visionItems.push({ text: step });
      } else if (/browser|url|http|web|search|tab|cdp/i.test(step)) {
        browserItems.push({ text: step });
      } else if (/memory|vault|stair|recall|rag|context|project/i.test(step)) {
        memoryItems.push({ text: step });
      } else if (/executing|ran|command|tool|spawn|slash|dispatch|shell/i.test(step)) {
        commandItems.push({ text: step });
      } else {
        reasoningItems.push({ text: step });
      }
    }

    const built: GroupedRow[] = [];
    if (visionItems.length > 0) built.push({ id: 'vision', kind: 'vision', label: 'Inspected screen', count: visionItems.length, items: visionItems });
    if (browserItems.length > 0) built.push({ id: 'browser', kind: 'browser', label: 'Browsed web', count: browserItems.length, items: browserItems });
    if (commandItems.length > 0) built.push({ id: 'commands', kind: 'commands', label: 'Ran commands', count: commandItems.length, items: commandItems });
    if (fileItems.length > 0) built.push({ id: 'files', kind: 'files', label: 'Touched files', count: fileItems.length, items: fileItems });
    if (memoryItems.length > 0) built.push({ id: 'memory', kind: 'memory', label: 'Recalled context', count: memoryItems.length, items: memoryItems });
    if (reasoningItems.length > 0) built.push({ id: 'reasoning', kind: 'reasoning', label: 'Reasoning trace', count: reasoningItems.length, items: reasoningItems });

    const parts: string[] = [];
    if (fileItems.length > 0) parts.push(`${fileItems.length} file${fileItems.length === 1 ? '' : 's'}`);
    if (commandItems.length > 0) parts.push(`ran ${commandItems.length} command${commandItems.length === 1 ? '' : 's'}`);
    if (visionItems.length > 0) parts.push(`analyzed screen`);
    if (browserItems.length > 0) parts.push(`checked browser`);
    if (memoryItems.length > 0) parts.push(`recalled memory`);
    const totalCount = steps.length + toolCards.length;
    const headline = parts.length > 0
      ? parts.slice(0, 3).join(', ')
      : `Thought through ${totalCount} step${totalCount === 1 ? '' : 's'}`;

    return {
      groups: built,
      summaryHeadline: headline.charAt(0).toUpperCase() + headline.slice(1),
      filePills: fileItems,
    };
  }, [steps, toolCards]);

  if (groups.length === 0 && !isPending) return null;

  const renderGroupIcon = (kind: GroupedRow['kind']) => {
    switch (kind) {
      case 'commands':
        return <Terminal className="w-3.5 h-3.5 text-[#8c8c96]" />;
      case 'files':
        return <FileCode2 className="w-3.5 h-3.5 text-[#d96b52]" />;
      case 'vision':
        return <Eye className="w-3.5 h-3.5 text-[#d96b52]" />;
      case 'browser':
        return <Globe className="w-3.5 h-3.5 text-sky-400" />;
      case 'memory':
        return <Brain className="w-3.5 h-3.5 text-emerald-400" />;
      default:
        return <Cpu className="w-3.5 h-3.5 text-[#9898a1]" />;
    }
  };

  return (
    <div className="w-full space-y-1.5 select-none">
      {/* Ultra-clean single-line Claude/Cursor style toggle */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="group inline-flex items-center gap-2 py-1 px-1.5 -ml-1.5 rounded-lg text-[12px] text-[#8c8c96] hover:text-[#ededef] hover:bg-white/[0.035] transition"
      >
        <span className="text-[#64646d] group-hover:text-[#ededef] transition">
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </span>
        {isPending ? (
          <span className="w-1.5 h-1.5 rounded-full bg-[#d96b52] animate-pulse" />
        ) : (
          <Wrench className="w-3 h-3 text-[#64646d] group-hover:text-[#d96b52] transition" />
        )}
        <span className="font-medium tracking-[-0.01em]">{summaryHeadline}</span>
        <span className="font-mono text-[10px] text-[#64646d] tabular-nums">
          {steps.length + toolCards.length}
        </span>
      </button>

      {/* Collapsible nested rows (matching Reference Image 5 — minimal, clean, scannable) */}
      {expanded && (
        <div className="pl-2.5 ml-1.5 border-l border-white/[0.08] space-y-1.5 py-0.5">
          {groups.map((grp) => {
            const isGroupOpen = openGroups[grp.id] ?? (groups.length <= 2 || grp.kind === 'files');
            return (
              <div key={grp.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => setOpenGroups((prev) => ({ ...prev, [grp.id]: !isGroupOpen }))}
                  className="w-full flex items-center gap-2 py-1 px-1.5 rounded-md text-[12px] text-[#a1a1aa] hover:text-[#ededef] hover:bg-white/[0.03] transition text-left"
                >
                  <span className="text-[#5c5c66]">
                    {isGroupOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                  </span>
                  {renderGroupIcon(grp.kind)}
                  <span className="font-medium text-[#c4c4ce]">{grp.label}</span>
                  <span className="font-mono text-[10.5px] text-[#64646d] tabular-nums">{grp.count}</span>
                </button>

                {isGroupOpen && (
                  <div className="pl-5 space-y-1.5">
                    {grp.kind === 'files' ? (
                      grp.items.map((item, idx) => (
                        <button
                          key={`${item.text}-${idx}`}
                          type="button"
                          onClick={() => {
                            if (item.card && onInspectTool) onInspectTool(item.card);
                            else if (item.fileName && onSelectFile) onSelectFile(item.fileName);
                          }}
                          className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#16161b] hover:bg-[#1c1c23] border border-white/[0.07] hover:border-white/[0.14] transition text-left group"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {/\.(ts|tsx|js|jsx|py|html|css|json|c|cpp|rs|go)$/i.test(item.text) ? (
                              <FileCode2 className="w-3.5 h-3.5 text-[#8c8c96] group-hover:text-[#d96b52] shrink-0" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-[#8c8c96] group-hover:text-[#d96b52] shrink-0" />
                            )}
                            <span className="text-[12.5px] text-[#e4e4e7] font-medium truncate">{item.text}</span>
                          </div>
                          {item.badge && (
                            <span className="px-1.5 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] font-mono text-[9.5px] text-[#9898a1] shrink-0">
                              {item.badge}
                            </span>
                          )}
                        </button>
                      ))
                    ) : (
                      grp.items.map((item, idx) => (
                        <div
                          key={`${grp.id}-${idx}`}
                          onClick={() => item.card && onInspectTool?.(item.card)}
                          className={`flex items-start justify-between gap-2.5 py-1 px-2 rounded-lg text-[11.5px] leading-relaxed text-[#9898a1] ${
                            item.card ? 'hover:bg-white/[0.04] hover:text-[#ededef] cursor-pointer transition' : ''
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <span
                              className={`mt-1.5 w-1 h-1 rounded-full shrink-0 ${
                                item.status === 'error' ? 'bg-rose-400' : 'bg-[#64646d]'
                              }`}
                            />
                            <span className="break-words">{item.text}</span>
                          </div>
                          {item.badge && (
                            <span className="font-mono text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.04] text-[#7c7c85] shrink-0">
                              {item.badge}
                            </span>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* When collapsed, surface file pills only if files were touched without needing extra click */}
      {!expanded && filePills.length > 0 && filePills.length <= 3 && (
        <div className="flex flex-wrap items-center gap-1.5 pl-4">
          {filePills.map((fp, i) => (
            <button
              key={`${fp.text}-${i}`}
              type="button"
              onClick={() => {
                if (fp.card && onInspectTool) onInspectTool(fp.card);
                else if (fp.fileName && onSelectFile) onSelectFile(fp.fileName);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#16161b] hover:bg-[#1e1e25] border border-white/[0.07] hover:border-white/[0.15] text-[11.5px] text-[#d4d4dc] transition"
            >
              <FileCode2 className="w-3 h-3 text-[#d96b52]" />
              <span className="truncate max-w-[180px]">{fp.text}</span>
              {fp.badge && (
                <span className="font-mono text-[9px] text-[#7c7c85] px-1 rounded bg-white/[0.05]">{fp.badge}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
