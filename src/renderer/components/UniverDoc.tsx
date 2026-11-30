import React, { useEffect, useRef, useState } from 'react';
import { CommandType, type IDocumentData } from '@univerjs/core';
import '@univerjs/docs/facade';
import { convertBodyToHtml } from '@univerjs/docs-ui';
import { createUniver, defaultTheme, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverDocsCorePreset } from '@univerjs/preset-docs-core';
import DocsCoreEnUS from '@univerjs/preset-docs-core/locales/en-US';
import { UniverDocsHyperLinkPreset } from '@univerjs/preset-docs-hyper-link';
import DocsHyperLinkEnUS from '@univerjs/preset-docs-hyper-link/locales/en-US';
import '@univerjs/preset-docs-core/lib/index.css';
import '@univerjs/preset-docs-hyper-link/lib/index.css';

interface UniverDocProps {
  projectKey: string;
  initialDocument: Partial<IDocumentData>;
  darkMode: boolean;
  onDocumentChange: (snapshot: Partial<IDocumentData>) => void;
  onExportHtmlReady?: (getHtml: () => string) => void;
}

const AEGIS_UNIVER_DOC_THEME = {
  ...defaultTheme,
  primary: {
    ...defaultTheme.primary,
    500: '#e27962',
    600: '#d96b52',
    700: '#b85039',
  },
};

export const UniverDoc: React.FC<UniverDocProps> = ({
  projectKey,
  initialDocument,
  darkMode,
  onDocumentChange,
  onExportHtmlReady,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<ReturnType<typeof createUniver>['univerAPI'] | null>(null);
  const onChangeRef = useRef(onDocumentChange);
  onChangeRef.current = onDocumentChange;
  const initialDocRef = useRef(initialDocument);
  initialDocRef.current = initialDocument;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const mountNode = document.createElement('div');
    mountNode.style.width = '100%';
    mountNode.style.height = '100%';
    host.appendChild(mountNode);

    const { univer, univerAPI } = createUniver({
      locale: LocaleType.EN_US,
      locales: {
        [LocaleType.EN_US]: mergeLocales(DocsCoreEnUS, DocsHyperLinkEnUS),
      },
      theme: AEGIS_UNIVER_DOC_THEME,
      darkMode,
      presets: [
        UniverDocsCorePreset({
          container: mountNode,
          ribbonType: 'classic',
          disableAutoFocus: true,
          toc: true,
        }),
        UniverDocsHyperLinkPreset(),
      ],
    });

    if (disposed) {
      try {
        univer.dispose();
      } catch {}
      setTimeout(() => mountNode.remove(), 350);
      return;
    }

    apiRef.current = univerAPI;
    const fDoc = univerAPI.createDocument(initialDocRef.current);

    onExportHtmlReady?.(() => {
      try {
        const snap = fDoc.getDocumentDataModel().getSnapshot();
        return convertBodyToHtml(snap);
      } catch {
        return '';
      }
    });

    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    const sub = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (ev) => {
      if (ev.type !== CommandType.MUTATION) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        if (disposed) return;
        try {
          onChangeRef.current(fDoc.getDocumentDataModel().getSnapshot());
        } catch {}
      }, 380);
    });

    setReady(true);

    return () => {
      disposed = true;
      if (saveTimer) clearTimeout(saveTimer);
      sub?.dispose();
      try {
        onChangeRef.current(fDoc.getDocumentDataModel().getSnapshot());
      } catch {}
      apiRef.current = null;
      try {
        univer.dispose();
      } catch {}
      setTimeout(() => mountNode.remove(), 350);
      setReady(false);
    };
  }, [projectKey]);

  useEffect(() => {
    try {
      apiRef.current?.toggleDarkMode(darkMode);
    } catch {}
  }, [darkMode]);

  return (
    <div className="relative flex-1 min-h-0 w-full h-full overflow-hidden" data-aegis-univer="docs">
      <div ref={hostRef} className="absolute inset-0 w-full h-full" />
      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-[#8c8c96] bg-[#121216]">
          Initializing Aegis Docs Engine…
        </div>
      )}
    </div>
  );
};
