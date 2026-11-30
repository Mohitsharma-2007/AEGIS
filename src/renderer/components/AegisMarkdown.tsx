import React from 'react';
import { RichMarkdownMessage } from './RareUiKit.js';

export interface AegisMarkdownProps {
  content: string;
  className?: string;
}

/**
 * Unified Obsidian Markdown Renderer shared across Workspace Chat,
 * Aegis Agents, and Artifacts Docs (GFM tables, task checkboxes,
 * copyable syntax-highlighted code blocks, KaTeX math, and Mermaid diagrams).
 */
export const AegisMarkdown: React.FC<AegisMarkdownProps> = ({ content, className = '' }) => {
  return (
    <div
      className={`aegis-markdown text-[13.5px] leading-relaxed text-[#f4f4f6] [&_table]:w-full [&_table]:border-collapse [&_th]:bg-[#141418] [&_th]:border [&_th]:border-white/[0.08] [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_td]:border [&_td]:border-white/[0.07] [&_td]:px-3 [&_td]:py-1.5 [&_blockquote]:border-l-2 [&_blockquote]:border-[#d96b52]/60 [&_blockquote]:pl-3 [&_blockquote]:text-[#9898a1] [&_a]:text-[#f09b87] [&_a]:underline [&_a]:underline-offset-2 ${className}`}
    >
      <RichMarkdownMessage content={content} />
    </div>
  );
};
