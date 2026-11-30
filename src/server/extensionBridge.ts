export interface ExtensionTabInfo {
  id: number;
  windowId: number;
  title: string;
  url: string;
  active: boolean;
  pinned: boolean;
  audible: boolean;
  muted: boolean;
  debugging: boolean;
}

export interface ExtensionDownloadInfo {
  id: number;
  filename: string;
  fullPath: string;
  url: string;
  state: string;
  bytesReceived: number;
  totalBytes: number;
  mime: string;
}

export interface ExtensionSnapshot {
  connected: boolean;
  browser: string;
  activeTabId: number | null;
  activeUrl: string;
  activeTitle: string;
  attachedDebugTabs: number[];
  tabs: ExtensionTabInfo[];
  downloads: ExtensionDownloadInfo[];
  consoleLogs: Array<{ tabId?: number; level: string; text: string; ts: string }>;
  networkErrors: Array<{ tabId?: number; errorText: string; type: string; ts: string }>;
  lastSeenAt: string;
}

interface QueuedCommand {
  id: string;
  action: string;
  args: Record<string, unknown>;
  createdAt: number;
}

interface PendingWaiter {
  resolve: (val: unknown) => void;
  timer: NodeJS.Timeout;
}

class AgesBrowserExtensionBridge {
  private snapshot: ExtensionSnapshot = {
    connected: false,
    browser: 'Chrome / Edge',
    activeTabId: null,
    activeUrl: '',
    activeTitle: '',
    attachedDebugTabs: [],
    tabs: [],
    downloads: [],
    consoleLogs: [],
    networkErrors: [],
    lastSeenAt: '',
  };

  private queue: QueuedCommand[] = [];
  private waiters = new Map<string, PendingWaiter>();

  public getStatus(): ExtensionSnapshot & { online: boolean } {
    const lastMs = this.snapshot.lastSeenAt ? Date.parse(this.snapshot.lastSeenAt) : 0;
    const online = lastMs > 0 && Date.now() - lastMs < 8000;
    return {
      ...this.snapshot,
      connected: online,
      online,
    };
  }

  public reportSnapshot(data: Partial<ExtensionSnapshot>): QueuedCommand[] {
    this.snapshot = {
      ...this.snapshot,
      ...data,
      connected: true,
      tabs: Array.isArray(data.tabs) ? data.tabs : this.snapshot.tabs,
      downloads: Array.isArray(data.downloads) ? data.downloads : this.snapshot.downloads,
      attachedDebugTabs: Array.isArray(data.attachedDebugTabs) ? data.attachedDebugTabs : this.snapshot.attachedDebugTabs,
      consoleLogs: Array.isArray(data.consoleLogs) ? data.consoleLogs : this.snapshot.consoleLogs,
      networkErrors: Array.isArray(data.networkErrors) ? data.networkErrors : this.snapshot.networkErrors,
      lastSeenAt: new Date().toISOString(),
    };
    const out = this.queue.splice(0, this.queue.length);
    return out;
  }

  public completeCommand(commandId: string, result: unknown): boolean {
    const w = this.waiters.get(commandId);
    if (!w) return false;
    clearTimeout(w.timer);
    this.waiters.delete(commandId);
    w.resolve(result);
    return true;
  }

  public sendCommand(action: string, args: Record<string, unknown> = {}, timeoutMs = 6500): Promise<unknown> {
    const status = this.getStatus();
    if (!status.online) {
      return Promise.resolve({
        ok: false,
        error: 'Ages Chrome/Edge Extension is not connected yet. Load D:\\Ages\\extension as an unpacked extension in chrome://extensions or edge://extensions.',
      });
    }
    const id = `ext_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.queue.push({ id, action, args, createdAt: Date.now() });
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(id);
        resolve({ ok: false, error: 'Extension command timed out.' });
      }, timeoutMs);
      this.waiters.set(id, { resolve, timer });
    });
  }
}

export const extensionBridge = new AgesBrowserExtensionBridge();
