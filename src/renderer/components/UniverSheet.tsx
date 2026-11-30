import React, { useEffect, useRef, useState } from 'react';
import { CommandType, type IWorkbookData } from '@univerjs/core';
import { createUniver, defaultTheme, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import SheetsCoreEnUS from '@univerjs/preset-sheets-core/locales/en-US';
import { UniverSheetsConditionalFormattingPreset } from '@univerjs/preset-sheets-conditional-formatting';
import SheetsCfEnUS from '@univerjs/preset-sheets-conditional-formatting/locales/en-US';
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation';
import SheetsDvEnUS from '@univerjs/preset-sheets-data-validation/locales/en-US';
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter';
import SheetsFilterEnUS from '@univerjs/preset-sheets-filter/locales/en-US';
import { UniverSheetsFindReplacePreset } from '@univerjs/preset-sheets-find-replace';
import SheetsFindReplaceEnUS from '@univerjs/preset-sheets-find-replace/locales/en-US';
import { UniverSheetsHyperLinkPreset } from '@univerjs/preset-sheets-hyper-link';
import SheetsHyperLinkEnUS from '@univerjs/preset-sheets-hyper-link/locales/en-US';
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note';
import SheetsNoteEnUS from '@univerjs/preset-sheets-note/locales/en-US';
import { UniverSheetsSortPreset } from '@univerjs/preset-sheets-sort';
import SheetsSortEnUS from '@univerjs/preset-sheets-sort/locales/en-US';
import '@univerjs/preset-sheets-core/lib/index.css';
import '@univerjs/preset-sheets-filter/lib/index.css';
import '@univerjs/preset-sheets-sort/lib/index.css';
import '@univerjs/preset-sheets-find-replace/lib/index.css';
import '@univerjs/preset-sheets-conditional-formatting/lib/index.css';
import '@univerjs/preset-sheets-data-validation/lib/index.css';
import '@univerjs/preset-sheets-hyper-link/lib/index.css';
import '@univerjs/preset-sheets-note/lib/index.css';

interface UniverSheetProps {
  projectKey: string;
  initialWorkbook: Partial<IWorkbookData>;
  darkMode: boolean;
  onWorkbookChange: (snapshot: Partial<IWorkbookData>) => void;
  onReady?: () => void;
}

const AEGIS_UNIVER_THEME = {
  ...defaultTheme,
  primary: {
    ...defaultTheme.primary,
    500: '#e27962',
    600: '#d96b52',
    700: '#b85039',
  },
};

export const UniverSheet: React.FC<UniverSheetProps> = ({
  projectKey,
  initialWorkbook,
  darkMode,
  onWorkbookChange,
  onReady,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<ReturnType<typeof createUniver>['univerAPI'] | null>(null);
  const latestOnChangeRef = useRef(onWorkbookChange);
  latestOnChangeRef.current = onWorkbookChange;
  const initialWbRef = useRef(initialWorkbook);
  initialWbRef.current = initialWorkbook;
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
        [LocaleType.EN_US]: mergeLocales(
          SheetsCoreEnUS,
          SheetsFilterEnUS,
          SheetsSortEnUS,
          SheetsFindReplaceEnUS,
          SheetsCfEnUS,
          SheetsDvEnUS,
          SheetsHyperLinkEnUS,
          SheetsNoteEnUS,
        ),
      },
      theme: AEGIS_UNIVER_THEME,
      darkMode,
      presets: [
        UniverSheetsCorePreset({
          container: mountNode,
          ribbonType: 'classic',
          disableAutoFocus: true,
          formulaBar: true,
          footer: { sheetBar: true, statisticBar: true, menus: true, zoomSlider: true },
        }),
        UniverSheetsFilterPreset(),
        UniverSheetsSortPreset(),
        UniverSheetsFindReplacePreset(),
        UniverSheetsConditionalFormattingPreset(),
        UniverSheetsDataValidationPreset(),
        UniverSheetsHyperLinkPreset(),
        UniverSheetsNotePreset(),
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
    const fWorkbook = univerAPI.createWorkbook(initialWbRef.current);

    let saveTimer: ReturnType<typeof setTimeout> | null = null;
    const sub = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (ev) => {
      if (ev.type !== CommandType.MUTATION) return;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        if (disposed) return;
        try {
          latestOnChangeRef.current(fWorkbook.save());
        } catch {}
      }, 380);
    });

    setReady(true);
    onReady?.();

    return () => {
      disposed = true;
      if (saveTimer) clearTimeout(saveTimer);
      sub?.dispose();
      try {
        latestOnChangeRef.current(fWorkbook.save());
      } catch {}
      apiRef.current = null;
      try {
        univer.dispose();
      } catch {}
      setTimeout(() => mountNode.remove(), 350);
      setReady(false);
    };
  }, [projectKey]);

  // Live dark-mode sync without remounting workbook
  useEffect(() => {
    try {
      apiRef.current?.toggleDarkMode(darkMode);
    } catch {}
  }, [darkMode]);

  return (
    <div className="relative flex-1 min-h-0 w-full h-full overflow-hidden" data-aegis-univer="sheets">
      <div ref={hostRef} className="absolute inset-0 w-full h-full" />
      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-[#8c8c96] bg-[#121216]">
          Initializing Aegis Sheets Engine…
        </div>
      )}
    </div>
  );
};
