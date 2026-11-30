import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { synthesizeMultilingualSpeech } from './voiceEngine.js';

export interface ExtensionBridgeLike {
  getStatus: () => {
    online: boolean;
    tabs: Array<{ id: number; title: string; url: string; active: boolean }>;
  };
  sendCommand: (action: string, args: Record<string, unknown>, timeoutMs?: number) => Promise<unknown>;
}

export type MeetingPhase =
  | 'idle'
  | 'signing_in'
  | 'joining'
  | 'knocking_or_lobby'
  | 'in_meeting'
  | 'blocked_or_signin'
  | 'error';

export interface MeetingCaptionEntry {
  id: string;
  turnKey: string;
  speaker: string;
  text: string;
  timestamp: string;
  settled: boolean;
}

export interface MeetingParticipant {
  name: string;
  speaking: boolean;
  isSelf: boolean;
}

export interface MeetingProfileStatus {
  signedIn: boolean;
  email: string;
  fullName: string;
  pictureUrl?: string;
  profileDir: string;
  extensionOnline: boolean;
  extensionMeetTabs: Array<{ id: number; title: string; url: string }>;
}

export interface MeetingCloudHubLike {
  getSandboxConnection: () => { endpoint: string; token: string };
  callSandbox: <T = Record<string, unknown>>(
    path: string,
    options?: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number },
  ) => Promise<{ ok: boolean; status: number; data?: T; error?: string }>;
  callSandboxBinary: (
    path: string,
    timeoutMs?: number,
  ) => Promise<{ ok: boolean; status: number; buffer?: Buffer; contentType?: string; error?: string }>;
}

export interface MeetingSessionState {
  active: boolean;
  phase: MeetingPhase;
  platform: string;
  url: string;
  botName: string;
  mode?: 'chrome_profile' | 'extension' | 'external_guest' | 'cloud_bot';
  detail: string;
  screenshotDataUrl?: string;
  captionsOn: boolean;
  micMuted: boolean;
  cameraOff: boolean;
  avatarState: 'idle' | 'listening' | 'hearing' | 'thinking' | 'speaking' | 'working';
  participants: MeetingParticipant[];
  captions: MeetingCaptionEntry[];
  denialRetries: number;
  updatedAt: string;
}

type PwPage = {
  url: () => string;
  isClosed: () => boolean;
  goto: (u: string, o?: unknown) => Promise<void>;
  reload: (o?: unknown) => Promise<void>;
  waitForTimeout: (ms: number) => Promise<void>;
  evaluate: <R = unknown, A = unknown>(fn: (arg: A) => R, arg?: A) => Promise<R>;
  screenshot: (o?: unknown) => Promise<Buffer>;
  on: (event: string, fn: () => void) => void;
};

type PwContext = {
  pages: () => PwPage[];
  newPage: () => Promise<PwPage>;
  addInitScript: (fn: string | ((...args: unknown[]) => void)) => Promise<void>;
  cookies: (urls?: string | string[]) => Promise<Array<{ name: string; domain: string }>>;
  close: () => Promise<void>;
  on: (event: string, fn: () => void) => void;
};

const MEETING_PROFILE_DIR = join(process.cwd(), 'data', 'meeting-profile');

/**
 * Classifies a landed Meet URL safely by hostname + path rather than scanning raw HTML
 * (since Meet's HTML always embeds accounts.google.com links & "Sign in" chrome).
 */
export function classifyMeetingLandingUrl(rawUrl: string): 'sign-in' | 'meet-home' | 'meeting' | 'other' {
  if (!rawUrl) return 'other';
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;
    if (/accounts\.google\.com/i.test(host) || /ServiceLogin|\/signin\b/i.test(path)) {
      return 'sign-in';
    }
    if (host === 'meet.google.com') {
      if (/^\/(?:meet\/)?[a-z]{3}-[a-z]{4}-[a-z]{3}(?:[/?#]|$)/i.test(path)) {
        return 'meeting';
      }
      return 'meet-home';
    }
  } catch {
    // non-URL string
  }
  return 'other';
}

/**
 * Virtual camera + virtual microphone init script injected into Playwright pages before scripts run.
 * Keeps Meet's getUserMedia satisfied with a live animated Aegis canvas stream and a WebAudio mic
 * capable of playing TTS audio straight into the call.
 */
function buildVirtualMediaInitScript(): string {
  return `(() => {
    try {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      if (!window.chrome) window.chrome = { runtime: {} };

      const ua = navigator.userAgent || '';
      const m = /Chrome\\/(\\d+)/.exec(ua);
      const major = m ? m[1] : '134';
      const brands = [
        { brand: 'Not/A)Brand', version: '8' },
        { brand: 'Chromium', version: major },
        { brand: 'Google Chrome', version: major },
      ];
      if (!navigator.userAgentData) {
        Object.defineProperty(navigator, 'userAgentData', {
          get: () => ({
            brands,
            mobile: false,
            platform: 'Windows',
            getHighEntropyValues: async (hints) => {
              const all = {
                architecture: 'x86', bitness: '64', model: '', mobile: false,
                platform: 'Windows', platformVersion: '15.0.0', wow64: false,
                brands, fullVersionList: brands, uaFullVersion: major + '.0.0.0',
              };
              const out = {};
              (hints || []).forEach((k) => { if (k in all) out[k] = all[k]; });
              return out;
            },
          }),
        });
      }
    } catch {}

    if (window.__aegisMeetInjected) return;
    window.__aegisMeetInjected = true;

    const state = {
      botName: 'Aegis Co-Host',
      avatarState: 'listening',
      mode: 'active',
      speaking: false,
      mentionPulseAt: 0,
      caption: '',
      frameCount: 0,
    };

    class VirtualCameraSurface {
      constructor() {
        this.canvas = document.createElement('canvas');
        this.canvas.width = 1280;
        this.canvas.height = 720;
        this.ctx = this.canvas.getContext('2d');
        this.amp = 0;
        this._draw();
        this.stream = this.canvas.captureStream(24);
        this.timer = setInterval(() => this._draw(), 42);
      }

      _draw() {
        const { ctx, canvas } = this;
        if (!ctx) return;
        const w = canvas.width;
        const h = canvas.height;
        state.frameCount++;
        const now = Date.now();
        const t = state.frameCount * 0.04;

        // Claude Meeting charcoal tile backdrop (#29292c) with ultra-subtle radial warmth
        const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.45, 40, w * 0.5, h * 0.5, w * 0.65);
        bgGrad.addColorStop(0, '#2e2d31');
        bgGrad.addColorStop(1, '#232326');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        const mic = window.__aegisVirtualMic;
        const audioAmp = mic ? mic.getAmplitude() : 0;
        this.amp = audioAmp;
        const isSpeakingNow = state.speaking || audioAmp > 0.04;
        const speakOpen = isSpeakingNow ? Math.max(audioAmp, 0.35 + 0.28 * Math.sin(t * 4)) : 0;
        const cx = w / 2;
        const cy = h / 2 - 22;

        // Sketching / Working / Thinking: Claude-style hand-drawn loop squiggle ("Sketching...")
        if (state.avatarState === 'working' || state.avatarState === 'thinking') {
          const swayX = Math.sin(t * 1.4) * 18;
          ctx.save();
          ctx.translate(cx + swayX, cy);
          // Horizon line
          ctx.strokeStyle = '#f5f4f0';
          ctx.lineWidth = 7;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(-72, 22);
          ctx.quadraticCurveTo(0, 26, 72, 20);
          ctx.stroke();
          // Animated coral pencil loop
          ctx.strokeStyle = '#d96b52';
          ctx.lineWidth = 9;
          ctx.beginPath();
          for (let a = 0; a <= Math.PI * 2 + 0.2; a += 0.14) {
            const px = Math.cos(a) * 32 + Math.sin(t * 2 + a * 2) * 4;
            const py = -8 + Math.sin(a * 1.5) * 20;
            if (a === 0) ctx.moveTo(px - 34, py + 12);
            ctx.lineTo(px, py);
          }
          ctx.stroke();
          ctx.restore();
        } else {
          // Sunrise / "Hey team" Coral Semi-Circle + Rays (matches Claude Meet tile ref!)
          const pulse = 1 + (isSpeakingNow ? speakOpen * 0.14 : Math.sin(state.frameCount * 0.05) * 0.03);
          ctx.save();
          ctx.translate(cx, cy + 16);
          ctx.scale(pulse, pulse);

          // Radiating chalk-white sunbeams
          ctx.strokeStyle = '#f5f4f0';
          ctx.lineWidth = 7.5;
          ctx.lineCap = 'round';
          for (let r = 0; r < 7; r++) {
            const ang = -Math.PI + 0.24 + (r / 6) * (Math.PI - 0.48);
            const r1 = 62 + Math.sin(t * 1.8 + r) * 3;
            const r2 = (isSpeakingNow ? 96 + speakOpen * 22 : 90) + Math.sin(t * 1.8 + r) * 4;
            ctx.beginPath();
            ctx.moveTo(Math.cos(ang) * r1, Math.sin(ang) * r1 - 4);
            ctx.lineTo(Math.cos(ang) * r2, Math.sin(ang) * r2 - 4);
            ctx.stroke();
          }

          // Terracotta coral rising sun hemisphere
          ctx.fillStyle = '#d96b52';
          ctx.beginPath();
          ctx.arc(0, 0, 46 + (isSpeakingNow ? speakOpen * 8 : 0), Math.PI, 0, false);
          ctx.closePath();
          ctx.fill();

          // Chalk-white slightly curved horizon stroke
          ctx.strokeStyle = '#f5f4f0';
          ctx.lineWidth = 8.5;
          ctx.beginPath();
          ctx.moveTo(-78, 2);
          ctx.quadraticCurveTo(0, -10 - (isSpeakingNow ? Math.sin(t * 8) * 7 : 0), 78, 3);
          ctx.stroke();
          ctx.restore();
        }

        // Centered clean status text under emblem ("Hey team" / "Sketching..." / "Listening..." / "Speaking...")
        const statusPhrase = state.avatarState === 'working'
          ? 'Sketching...'
          : state.avatarState === 'thinking'
            ? 'Thinking...'
            : isSpeakingNow
              ? 'Speaking...'
              : state.avatarState === 'hearing' || state.avatarState === 'listening'
                ? (state.caption ? state.caption.slice(0, 32) : 'Hey team')
                : 'Hey team';
        ctx.font = '500 34px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ededef';
        ctx.fillText(statusPhrase, cx, cy + 98);

        // Live subtle waveform under status when speaking or listening
        if (isSpeakingNow || state.avatarState === 'listening' || state.avatarState === 'hearing') {
          const barCount = 11;
          const barW = 6;
          const gap = 7;
          const startX = cx - (barCount * barW + (barCount - 1) * gap) / 2;
          const baseY = cy + 144;
          for (let i = 0; i < barCount; i++) {
            const centerBias = 1 - Math.abs(i - 5) / 5;
            const e = isSpeakingNow ? (0.35 + speakOpen * 0.65) : 0.22 + 0.14 * Math.sin(t * 2.2 + i);
            const bh = Math.max(5, (6 + e * 24) * (0.45 + centerBias * 0.55));
            ctx.fillStyle = isSpeakingNow ? '#d96b52' : '#9898a1';
            ctx.globalAlpha = 0.82;
            ctx.beginPath();
            ctx.roundRect(startX + i * (barW + gap), baseY - bh / 2, barW, bh, 3);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
        }

        // Bottom-left frosted Meet-style participant badge
        ctx.font = '500 22px system-ui, -apple-system, sans-serif';
        const pillW = Math.max(150, ctx.measureText(state.botName).width + 58);
        ctx.fillStyle = 'rgba(18, 18, 22, 0.72)';
        ctx.beginPath();
        ctx.roundRect(28, h - 70, pillW, 44, 22);
        ctx.fill();
        ctx.fillStyle = isSpeakingNow ? '#d96b52' : '#4ade80';
        ctx.beginPath();
        ctx.arc(52, h - 48, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.textAlign = 'left';
        ctx.fillStyle = '#ededef';
        ctx.fillText(state.botName, 68, h - 40);
      }

      getTrack() {
        const track = this.stream.getVideoTracks()[0];
        return track ? track.clone() : null;
      }
    }

    class VirtualMic {
      constructor() {
        this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        this.dest = this.audioCtx.createMediaStreamDestination();
        const silence = this.audioCtx.createGain();
        silence.gain.value = 0;
        silence.connect(this.dest);
        const osc = this.audioCtx.createOscillator();
        osc.connect(silence);
        osc.start();

        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 256;
        this.buf = new Uint8Array(this.analyser.fftSize);
        this.smoothed = 0;
        this.currentSrc = null;

        this.audioCtx.addEventListener?.('statechange', () => {
          if (this.audioCtx.state === 'suspended') this.audioCtx.resume().catch(() => {});
        });
      }

      getAmplitude() {
        this.analyser.getByteTimeDomainData(this.buf);
        let sq = 0;
        for (let i = 0; i < this.buf.length; i++) {
          const v = (this.buf[i] - 128) / 128;
          sq += v * v;
        }
        const rms = Math.sqrt(sq / this.buf.length);
        const target = Math.min(1, rms * 5.5);
        this.smoothed += (target - this.smoothed) * (target > this.smoothed ? 0.3 : 0.14);
        return this.smoothed;
      }

      async playBase64(b64) {
        if (this.audioCtx.state === 'suspended') {
          await this.audioCtx.resume().catch(() => {});
        }
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const decoded = await this.audioCtx.decodeAudioData(bytes.buffer.slice(0));
        this.stop();
        const src = this.audioCtx.createBufferSource();
        src.buffer = decoded;
        src.connect(this.dest);
        src.connect(this.analyser);
        this.currentSrc = src;
        state.speaking = true;
        state.avatarState = 'speaking';
        return new Promise((resolve) => {
          src.onended = () => {
            if (this.currentSrc === src) this.currentSrc = null;
            state.speaking = false;
            if (state.avatarState === 'speaking') state.avatarState = 'listening';
            resolve(true);
          };
          src.start(0);
        });
      }

      stop() {
        if (this.currentSrc) {
          try { this.currentSrc.stop(); } catch {}
          this.currentSrc = null;
        }
        state.speaking = false;
      }

      getTrack() {
        const track = this.dest.stream.getAudioTracks()[0];
        return track ? track.clone() : null;
      }
    }

    let cam = null;
    let mic = null;
    let shareCanvas = null;
    let shareCtx = null;
    let shareStream = null;
    const ensureShareSurface = () => {
      if (!shareCanvas) {
        shareCanvas = document.createElement('canvas');
        shareCanvas.width = 1280;
        shareCanvas.height = 720;
        shareCtx = shareCanvas.getContext('2d');
        if (shareCtx) {
          shareCtx.fillStyle = '#0f1014';
          shareCtx.fillRect(0, 0, 1280, 720);
          shareCtx.fillStyle = '#ededef';
          shareCtx.font = '600 32px system-ui, sans-serif';
          shareCtx.textAlign = 'center';
          shareCtx.fillText('Aegis Shared Whiteboard & Artifacts', 640, 350);
        }
        shareStream = shareCanvas.captureStream(12);
      }
      return { shareCanvas, shareCtx, shareStream };
    };
    const ensureMedia = () => {
      if (!cam) cam = new VirtualCameraSurface();
      if (!mic) {
        mic = new VirtualMic();
        window.__aegisVirtualMic = mic;
      }
      return { cam, mic };
    };

    window.__aegisMeetControl = {
      setState(patch) {
        if (patch.botName) state.botName = String(patch.botName);
        if (patch.avatarState) state.avatarState = String(patch.avatarState);
        if (typeof patch.speaking === 'boolean') state.speaking = patch.speaking;
        if (patch.mentionPulse) state.mentionPulseAt = Date.now();
        if (typeof patch.caption === 'string') state.caption = patch.caption;
      },
      async playBase64(b64) {
        const { mic: m } = ensureMedia();
        return m.playBase64(b64);
      },
      stopAudio() {
        mic?.stop();
      },
      drawShareFrame(dataUrl) {
        const { shareCtx: ctx, shareCanvas: cnv } = ensureShareSurface();
        if (!ctx || !cnv || !dataUrl) return;
        const img = new Image();
        img.onload = () => {
          ctx.drawImage(img, 0, 0, cnv.width, cnv.height);
        };
        img.src = dataUrl;
      },
    };

    if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
      const origEnum = navigator.mediaDevices.enumerateDevices?.bind(navigator.mediaDevices);
      navigator.mediaDevices.enumerateDevices = async () => {
        const list = origEnum ? await origEnum().catch(() => []) : [];
        const hasCam = list.some((d) => d.kind === 'videoinput');
        const hasMic = list.some((d) => d.kind === 'audioinput');
        const out = [...list];
        if (!hasCam) {
          out.push({ deviceId: 'aegis-cam-1', kind: 'videoinput', label: 'Aegis Virtual Camera', groupId: 'aegis-media', toJSON: () => ({}) });
        }
        if (!hasMic) {
          out.push({ deviceId: 'aegis-mic-1', kind: 'audioinput', label: 'Aegis Neural Mic', groupId: 'aegis-media', toJSON: () => ({}) });
        }
        return out;
      };
      const origGum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        try {
          const { cam: c, mic: m } = ensureMedia();
          const tracks = [];
          if (constraints?.video) {
            const vt = c.getTrack();
            if (vt) tracks.push(vt);
          }
          if (constraints?.audio) {
            const at = m.getTrack();
            if (at) tracks.push(at);
          }
          if (tracks.length > 0) {
            return new MediaStream(tracks);
          }
        } catch {}
        return origGum(constraints);
      };
      const origGdm = navigator.mediaDevices.getDisplayMedia?.bind(navigator.mediaDevices);
      navigator.mediaDevices.getDisplayMedia = async (constraints) => {
        try {
          const { shareStream: ss } = ensureShareSurface();
          const vt = ss.getVideoTracks()[0];
          if (vt) return new MediaStream([vt.clone()]);
        } catch {}
        if (origGdm) return origGdm(constraints);
        throw new Error('Display capture unavailable');
      };
    }
  })();`;
}

export class AegisMeetingManager {
  private browserCtx: PwContext | null = null;
  private ephemeralBrowser: { close: () => Promise<void> } | null = null;
  private page: PwPage | null = null;
  private extensionTabId: number | null = null;
  private watcherTimer: ReturnType<typeof setInterval> | null = null;
  private signInWatchTimer: ReturnType<typeof setInterval> | null = null;
  private pendingJoin: { url: string; platform: string; botName: string } | null = null;
  private captionSeq = 1;
  private lastShotAt = 0;

  public session: MeetingSessionState = {
    active: false,
    phase: 'idle',
    platform: 'google-meet',
    url: '',
    botName: 'Aegis Co-Host',
    detail: 'Idle — no meeting participant active yet.',
    captionsOn: false,
    micMuted: false,
    cameraOff: false,
    avatarState: 'idle',
    participants: [],
    captions: [],
    denialRetries: 0,
    updatedAt: new Date().toISOString(),
  };

  constructor(
    private readonly extensionBridge: ExtensionBridgeLike,
    private readonly cloudHub?: MeetingCloudHubLike,
  ) {}

  public getExtensionTabId(): number | null {
    return this.extensionTabId;
  }

  /**
   * Inspects the persisted Chromium bot profile (`data/meeting-profile/Default/Preferences`)
   * without leaking tokens/secrets — returning only account email, display name, avatar, and extension state.
   */
  public getProfileStatus(): MeetingProfileStatus {
    const ext = this.extensionBridge.getStatus();
    const meetTabs = ext.tabs
      .filter((t) => /meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|app\.slack\.com|call\.whatsapp\.com/i.test(t.url || ''))
      .map((t) => ({ id: t.id, title: t.title, url: t.url }));

    let signedIn = false;
    let email = '';
    let fullName = '';
    let pictureUrl: string | undefined;

    try {
      const prefPath = join(MEETING_PROFILE_DIR, 'Default', 'Preferences');
      if (existsSync(prefPath)) {
        const parsed = JSON.parse(readFileSync(prefPath, 'utf8')) as {
          account_info?: Array<{ email?: string; full_name?: string; given_name?: string; picture_url?: string }>;
          google?: { services?: { signin?: { LAST_REFRESH_TOKEN_ACCOUNT_ID?: { value?: string } } } };
        };
        const acct = Array.isArray(parsed.account_info) ? parsed.account_info[0] : undefined;
        if (acct?.email) {
          signedIn = true;
          email = acct.email;
          fullName = acct.full_name || acct.given_name || acct.email.split('@')[0];
          pictureUrl = acct.picture_url || undefined;
        }
      }
    } catch {
      // ignore corrupted preferences parse
    }

    return {
      signedIn,
      email,
      fullName,
      pictureUrl,
      profileDir: MEETING_PROFILE_DIR,
      extensionOnline: ext.online,
      extensionMeetTabs: meetTabs,
    };
  }

  private stopTimers() {
    if (this.watcherTimer) {
      clearInterval(this.watcherTimer);
      this.watcherTimer = null;
    }
    if (this.signInWatchTimer) {
      clearInterval(this.signInWatchTimer);
      this.signInWatchTimer = null;
    }
  }

  private clearStaleProfileLock() {
    for (const lockName of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      const lockPath = join(MEETING_PROFILE_DIR, lockName);
      if (existsSync(lockPath)) {
        try {
          unlinkSync(lockPath);
        } catch {
          // ignore if actively held
        }
      }
    }
  }

  private buildChromiumLaunchOptions(headless: boolean) {
    return {
      headless,
      viewport: { width: 1280, height: 800 },
      permissions: ['microphone', 'camera', 'notifications'],
      args: [
        ...(headless ? ['--headless=new'] : []),
        '--disable-blink-features=AutomationControlled',
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-infobars',
      ],
      ignoreDefaultArgs: ['--enable-automation'],
    };
  }

  private async closeBrowserCleanly() {
    this.stopTimers();
    if (this.session.mode === 'cloud_bot' && this.cloudHub) {
      void this.cloudHub
        .callSandbox('/exec', {
          method: 'POST',
          body: {
            command: '[ -f /tmp/aegis_cloud_meet.pid ] && kill $(cat /tmp/aegis_cloud_meet.pid) 2>/dev/null || true; rm -f /tmp/aegis_cloud_meet.pid',
            timeout_sec: 8,
          },
          timeoutMs: 9000,
        })
        .catch(() => {});
    }
    if (this.browserCtx) {
      try {
        await this.browserCtx.close();
      } catch {
        // ignore close error
      }
      this.browserCtx = null;
      this.page = null;
    }
    if (this.ephemeralBrowser) {
      try {
        await this.ephemeralBrowser.close();
      } catch {
        // ignore close error
      }
      this.ephemeralBrowser = null;
    }
  }

  private async ensurePersistentBrowser(botName: string): Promise<{ ctx: PwContext; page: PwPage }> {
    if (this.browserCtx && !this.ephemeralBrowser && this.page && !this.page.isClosed()) {
      await this.page.evaluate((name: string) => {
        const ctrl = (window as unknown as { __aegisMeetControl?: { setState: (p: Record<string, unknown>) => void } }).__aegisMeetControl;
        ctrl?.setState({ botName: name });
      }, botName).catch(() => {});
      return { ctx: this.browserCtx, page: this.page };
    }
    if (this.ephemeralBrowser || this.browserCtx) {
      await this.closeBrowserCleanly();
    }

    const pw = await import('playwright').catch(() => null as unknown as typeof import('playwright'));
    if (!pw?.chromium) {
      throw new Error('Playwright Chromium is not available on this workstation.');
    }

    mkdirSync(MEETING_PROFILE_DIR, { recursive: true });
    this.clearStaleProfileLock();

    const launchOpts = this.buildChromiumLaunchOptions(false);

    const ctx = (await pw.chromium
      .launchPersistentContext(MEETING_PROFILE_DIR, { ...launchOpts, channel: 'chrome' })
      .catch(() => pw.chromium.launchPersistentContext(MEETING_PROFILE_DIR, launchOpts))) as unknown as PwContext;

    await ctx.addInitScript(buildVirtualMediaInitScript());

    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.evaluate((name: string) => {
      const ctrl = (window as unknown as { __aegisMeetControl?: { setState: (p: Record<string, unknown>) => void } }).__aegisMeetControl;
      ctrl?.setState({ botName: name });
    }, botName).catch(() => {});

    // Only transition to idle when the user actually closes the browser window (never prematurely!)
    ctx.on('close', () => {
      this.stopTimers();
      this.browserCtx = null;
      this.page = null;
      if (this.session.mode === 'chrome_profile' && this.session.phase !== 'idle') {
        this.session = {
          ...this.session,
          active: false,
          phase: 'idle',
          detail: 'Bot Chrome window was closed.',
          updatedAt: new Date().toISOString(),
        };
      }
    });

    this.browserCtx = ctx;
    this.page = page;
    return { ctx, page };
  }

  /**
   * Launches a zero-cookie, unauthenticated guest browser context (like Otter/Fireflies/Claude External Bot)
   * that navigates directly to the Meet URL, fills "Your name", and clicks "Ask to join".
   */
  private async ensureExternalGuestBrowser(botName: string, headless = true): Promise<{ ctx: PwContext; page: PwPage }> {
    await this.closeBrowserCleanly();

    const pw = await import('playwright').catch(() => null as unknown as typeof import('playwright'));
    if (!pw?.chromium) {
      throw new Error('Playwright Chromium is not available on this workstation.');
    }

    const launchOpts = this.buildChromiumLaunchOptions(headless);
    const browser = await pw.chromium
      .launch({ ...launchOpts, channel: 'chrome' })
      .catch(() => pw.chromium.launch(launchOpts));

    const ctx = (await browser.newContext({
      viewport: { width: 1280, height: 800 },
      permissions: ['microphone', 'camera', 'notifications'],
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    })) as unknown as PwContext;

    await ctx.addInitScript(buildVirtualMediaInitScript());
    const page = await ctx.newPage();
    await page.evaluate((name: string) => {
      const ctrl = (window as unknown as { __aegisMeetControl?: { setState: (p: Record<string, unknown>) => void } }).__aegisMeetControl;
      ctrl?.setState({ botName: name });
    }, botName).catch(() => {});

    ctx.on('close', () => {
      this.stopTimers();
      this.browserCtx = null;
      this.page = null;
      this.ephemeralBrowser = null;
      if (this.session.mode === 'external_guest' && this.session.phase !== 'idle') {
        this.session = {
          ...this.session,
          active: false,
          phase: 'idle',
          detail: 'External guest bot session ended.',
          updatedAt: new Date().toISOString(),
        };
      }
    });

    this.ephemeralBrowser = browser;
    this.browserCtx = ctx;
    this.page = page;
    return { ctx, page };
  }

  public async signOutProfile(): Promise<{ ok: boolean; profile: MeetingProfileStatus }> {
    await this.closeBrowserCleanly();
    this.extensionTabId = null;
    try {
      const defaultDir = join(MEETING_PROFILE_DIR, 'Default');
      if (existsSync(defaultDir)) {
        rmSync(defaultDir, { recursive: true, force: true });
      }
    } catch {
      // fallback: remove entire profile if locked earlier
    }
    this.session = {
      ...this.session,
      active: false,
      phase: 'idle',
      detail: 'Cleared Chrome Bot Profile sign-in. Ready for fresh login or Guest mode.',
      updatedAt: new Date().toISOString(),
    };
    return { ok: true, profile: this.getProfileStatus() };
  }

  public async launchSignInProfile(pendingJoinUrl?: string, botName = 'Aegis Co-Host'): Promise<{ ok: boolean; error?: string; profileDir: string; session: MeetingSessionState; profile: MeetingProfileStatus }> {
    this.extensionTabId = null;
    this.stopTimers();
    if (pendingJoinUrl?.trim()) {
      this.pendingJoin = {
        url: pendingJoinUrl.trim(),
        platform: 'google-meet',
        botName,
      };
    }

    try {
      const { page } = await this.ensurePersistentBrowser(botName);
      const profileNow = this.getProfileStatus();
      const continueTarget = pendingJoinUrl?.trim() || 'https://meet.google.com/';
      const signInUrl = profileNow.signedIn
        ? `https://accounts.google.com/AccountChooser?continue=${encodeURIComponent(continueTarget)}`
        : `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(continueTarget)}`;
      await page.goto(signInUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
      this.session = {
        ...this.session,
        active: false,
        phase: 'signing_in',
        platform: 'google-meet',
        url: continueTarget,
        botName,
        mode: 'chrome_profile',
        detail: profileNow.signedIn
          ? `Profile already signed in as ${profileNow.fullName || profileNow.email}. Switch or confirm account in Chrome.`
          : 'Chrome sign-in window opened. Sign into Google once — Aegis will detect login automatically.',
        updatedAt: new Date().toISOString(),
      };

      // Watch for sign-in completion automatically
      this.signInWatchTimer = setInterval(async () => {
        if (!this.page || this.page.isClosed()) {
          this.stopTimers();
          return;
        }
        const curUrl = this.page.url();
        const landing = classifyMeetingLandingUrl(curUrl);
        const prof = this.getProfileStatus();
        if (landing === 'meeting' || (landing === 'meet-home' && prof.signedIn)) {
          if (this.signInWatchTimer) {
            clearInterval(this.signInWatchTimer);
            this.signInWatchTimer = null;
          }
          if (this.pendingJoin) {
            const pending = this.pendingJoin;
            this.pendingJoin = null;
            await this.runPreJoinAndEnterLoop(this.page, pending.url, pending.platform, pending.botName);
          } else {
            this.session = {
              ...this.session,
              active: false,
              phase: 'idle',
              url: curUrl,
              detail: `Signed in as ${prof.fullName || prof.email || 'Google Account'}. Ready to join calls.`,
              updatedAt: new Date().toISOString(),
            };
          }
        }
      }, 1500);

      return {
        ok: true,
        profileDir: MEETING_PROFILE_DIR,
        session: this.session,
        profile: profileNow,
      };
    } catch (err) {
      return {
        ok: false,
        error: (err as Error)?.message || String(err),
        profileDir: MEETING_PROFILE_DIR,
        session: this.session,
        profile: this.getProfileStatus(),
      };
    }
  }

  public async attachViaExtension(url: string, platform: string, botName: string) {
    const ext = this.extensionBridge.getStatus();
    if (!ext.online) {
      return {
        ok: false as const,
        error: 'Ages Chrome/Edge Extension is not connected. Load D:\\Ages\\extension in chrome://extensions or click Sign In Bot Profile.',
      };
    }
    const targetDomain = (() => {
      try {
        return new URL(url).hostname.replace(/^www\./, '');
      } catch {
        return '';
      }
    })();
    const tab =
      ext.tabs.find((t) => targetDomain && (t.url || '').includes(targetDomain)) ||
      ext.tabs.find((t) => /meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|app\.slack\.com|call\.whatsapp\.com/i.test(t.url || '')) ||
      ext.tabs.find((t) => t.active) ||
      ext.tabs[0];

    if (!tab?.id) {
      return { ok: false as const, error: 'No active meeting tab found in Chrome Extension.' };
    }

    this.extensionTabId = tab.id;
    await this.extensionBridge.sendCommand('switch_tab', { tabId: tab.id });
    await this.extensionBridge.sendCommand('debug_attach', { tabId: tab.id });

    const evalRes = (await this.extensionBridge.sendCommand('debug_eval', {
      tabId: tab.id,
      expression: `(() => {
        const isVis = (el) => el && el.offsetParent !== null && el.getBoundingClientRect().width > 0;
        const txt = (document.body?.innerText || '').slice(0, 4500);
        const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVis);
        const joinBtn = btns.find((b) => /^(ask to join|join now|join anyway|switch here|join meeting|join call)$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim()));
        if (joinBtn) joinBtn.click();
        return { title: document.title, href: location.href, clickedJoin: Boolean(joinBtn), bodySample: txt.slice(0, 1400) };
      })()`,
    })) as { ok?: boolean; result?: { title?: string; href?: string; clickedJoin?: boolean; bodySample?: string } };

    const shotRes = (await this.extensionBridge.sendCommand('debug_screenshot', { tabId: tab.id })) as { ok?: boolean; dataUrl?: string };
    const sample = String(evalRes?.result?.bodySample || '');
    const href = evalRes?.result?.href || tab.url || url;
    const urlKind = classifyMeetingLandingUrl(href);

    let phase: MeetingPhase = 'in_meeting';
    let detail = `Attached to Chrome tab "${evalRes?.result?.title || tab.title}" (${href}).`;

    if (urlKind === 'sign-in' || /confirm you.?re not a bot|you can.?t join this video call/i.test(sample)) {
      phase = 'blocked_or_signin';
      detail = 'Google Meet prompts for sign-in or human verification in that Chrome tab.';
    } else if (/asking to join|asking to be let in|waiting for host|let you in|please wait until/i.test(sample)) {
      phase = 'knocking_or_lobby';
      detail = `${botName} is waiting in the lobby on your Chrome tab.`;
    } else if (evalRes?.result?.clickedJoin) {
      detail = `Clicked Join inside signed-in Chrome tab "${tab.title}" as ${botName}.`;
    }

    this.session = {
      ...this.session,
      active: phase !== 'blocked_or_signin',
      phase,
      platform,
      url: href,
      botName,
      mode: 'extension',
      detail,
      screenshotDataUrl: shotRes?.dataUrl || undefined,
      avatarState: phase === 'in_meeting' ? 'listening' : 'idle',
      updatedAt: new Date().toISOString(),
    };

    // Start polling extension tab captions if attached
    this.startExtensionWatcher();
    return { ok: true as const, session: this.session };
  }

  private startExtensionWatcher() {
    this.stopTimers();
    this.watcherTimer = setInterval(async () => {
      if (!this.extensionTabId || this.session.mode !== 'extension' || !this.session.active) {
        this.stopTimers();
        return;
      }
      try {
        const res = (await this.extensionBridge.sendCommand('debug_eval', {
          tabId: this.extensionTabId,
          expression: `(() => {
            const region = document.querySelector('div[role="region"][aria-label="Captions"]');
            const turns = [];
            if (region) {
              for (const child of Array.from(region.children).filter((c) => c.querySelector('img')).slice(-8)) {
                const sp = child.querySelector('span')?.textContent?.trim() || 'Participant';
                let tx = (child.textContent || '').replace(/\\s+/g, ' ').trim();
                if (tx.startsWith(sp)) tx = tx.slice(sp.length).trim();
                if (tx) turns.push({ speaker: sp, text: tx });
              }
            }
            const bodyLower = (document.body?.innerText || '').toLowerCase();
            const inCall = Boolean(document.querySelector('button[aria-label*="Leave call" i], [data-tooltip="Leave call"]')) &&
              Boolean(document.querySelector('button[aria-label^="People" i], button[aria-label^="Chat with everyone" i]'));
            const waiting = /asking to be let in|wait until|lets you in/i.test(bodyLower);
            return { turns, inCall, waiting };
          })()`,
        })) as { result?: { turns?: Array<{ speaker: string; text: string }>; inCall?: boolean; waiting?: boolean } };

        if (res?.result) {
          if (res.result.inCall && this.session.phase !== 'in_meeting') {
            this.session.phase = 'in_meeting';
            this.session.detail = `${this.session.botName} is live in the Chrome tab call.`;
          } else if (res.result.waiting && this.session.phase !== 'knocking_or_lobby') {
            this.session.phase = 'knocking_or_lobby';
          }
          if (Array.isArray(res.result.turns)) {
            this.mergeScrapedCaptions(res.result.turns);
          }
          this.session.updatedAt = new Date().toISOString();
        }
      } catch {
        // tolerate transient debugger disconnect
      }
    }, 2000);
  }

  public async joinMeeting(params: {
    url: string;
    platform?: string;
    botName?: string;
    mode?: 'auto' | 'chrome_profile' | 'extension' | 'external_guest' | 'cloud_bot';
    headless?: boolean;
  }) {
    const url = String(params.url || '').trim();
    const platform = String(params.platform || 'google-meet');
    const botName = String(params.botName || 'Aegis Co-Host');
    const requestedMode = params.mode || 'auto';
    const profileNow = this.getProfileStatus();
    const mode =
      requestedMode === 'auto'
        ? profileNow.signedIn
          ? 'chrome_profile'
          : 'external_guest'
        : requestedMode;

    if (!url && mode !== 'extension') {
      return { ok: false, error: 'Provide a valid meeting link or code first.', session: this.session };
    }

    if (mode === 'extension') {
      const extRes = await this.attachViaExtension(url, platform, botName);
      return extRes.ok ? extRes : { ok: false, error: extRes.error, session: this.session };
    }

    if (mode === 'cloud_bot') {
      return this.joinCloudBot(url, platform, botName);
    }

    this.extensionTabId = null;
    this.stopTimers();

    this.session = {
      ...this.session,
      active: true,
      phase: 'joining',
      platform,
      url,
      botName,
      mode: mode === 'external_guest' ? 'external_guest' : 'chrome_profile',
      detail:
        mode === 'external_guest'
          ? `Joining ${url} as external guest bot "${botName}" (no Google sign-in)…`
          : `Joining ${url} as ${botName} in persistent Chrome…`,
      captionsOn: false,
      denialRetries: 0,
      participants: [],
      captions: [],
      avatarState: 'listening',
      updatedAt: new Date().toISOString(),
    };

    try {
      if (mode === 'external_guest') {
        const headless = params.headless ?? true;
        const { page } = await this.ensureExternalGuestBrowser(botName, headless);
        await this.runPreJoinAndEnterLoop(page, url, platform, botName);
        if (this.session.phase === 'blocked_or_signin' && headless) {
          this.session.detail = 'Headless guest was gated — retrying with clean visible guest window…';
          const retry = await this.ensureExternalGuestBrowser(botName, false);
          await this.runPreJoinAndEnterLoop(retry.page, url, platform, botName);
        }
      } else {
        const { page } = await this.ensurePersistentBrowser(botName);
        await this.runPreJoinAndEnterLoop(page, url, platform, botName);
      }
      this.startBrowserWatcher();
      return { ok: true, session: this.session, profile: this.getProfileStatus() };
    } catch (err) {
      if (requestedMode === 'auto' && this.extensionBridge.getStatus().online) {
        const extFallback = await this.attachViaExtension(url, platform, botName);
        if (extFallback.ok) return extFallback;
      }
      this.session = {
        ...this.session,
        active: false,
        phase: 'error',
        platform,
        url,
        botName,
        detail: `Failed to join meeting: ${(err as Error)?.message || String(err)}`,
        updatedAt: new Date().toISOString(),
      };
      return { ok: false, session: this.session, profile: this.getProfileStatus() };
    }
  }

  /**
   * Dispatches an unauthenticated external bot on the user's Cloud VM (sandbox.horridhenry.dev DISPLAY=:99)
   * using Playwright Chromium + Xvfb, just like hosted Otter/Fireflies/Claude Meeting bots.
   */
  private async joinCloudBot(url: string, platform: string, botName: string) {
    if (!this.cloudHub) {
      return { ok: false, error: 'Cloud Sandbox integration is not attached.', session: this.session };
    }
    const conn = this.cloudHub.getSandboxConnection();
    if (!conn.endpoint) {
      return {
        ok: false,
        error: 'Cloud VM endpoint is not configured. Configure sandbox URL in Settings or Aegis Bot first.',
        session: this.session,
      };
    }

    await this.closeBrowserCleanly();
    this.extensionTabId = null;
    this.session = {
      ...this.session,
      active: true,
      phase: 'joining',
      platform,
      url,
      botName,
      mode: 'cloud_bot',
      detail: `Dispatching Cloud VM external bot (${conn.endpoint}) as "${botName}"…`,
      captionsOn: false,
      denialRetries: 0,
      participants: [],
      captions: [],
      avatarState: 'listening',
      updatedAt: new Date().toISOString(),
    };

    const initScript = buildVirtualMediaInitScript();
    const runnerPy = `import json, os, time, pathlib, glob
from playwright.sync_api import sync_playwright

URL = ${JSON.stringify(url)}
BOT_NAME = ${JSON.stringify(botName)}
INIT_JS = ${JSON.stringify(initScript)}
STATUS_FILE = '/tmp/aegis_cloud_meet_status.json'
SHOT_FILE = '/tmp/aegis_cloud_meet_shot.jpg'
PID_FILE = '/tmp/aegis_cloud_meet.pid'
pathlib.Path(PID_FILE).write_text(str(os.getpid()))

def write_status(phase, detail, captions_on=False, turns=None, participants=None):
    data = {
        'phase': phase, 'detail': detail, 'captionsOn': captions_on,
        'turns': turns or [], 'participants': participants or [],
        'updatedAt': time.time()
    }
    pathlib.Path(STATUS_FILE).write_text(json.dumps(data))

write_status('joining', f'Launching Cloud VM browser for {URL}...')
exec_candidates = glob.glob('/opt/aegis/browsers/chromium-*/chrome-linux*/chrome') + ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
exe = next((p for p in exec_candidates if os.path.exists(p)), None)

with sync_playwright() as p:
    launch_kw = {
        'headless': False,
        'args': ['--disable-blink-features=AutomationControlled', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
    }
    if exe:
        launch_kw['executable_path'] = exe
    browser = p.chromium.launch(**launch_kw)
    ctx = browser.new_context(viewport={'width': 1280, 'height': 800}, permissions=['microphone', 'camera', 'notifications'])
    ctx.add_init_script(INIT_JS)
    page = ctx.new_page()
    page.evaluate(f"window.__aegisMeetControl && window.__aegisMeetControl.setState({{botName: {json.dumps(BOT_NAME)}}})")
    page.goto(URL, wait_until='domcontentloaded', timeout=30000)
    for _ in range(8):
        time.sleep(1.5)
        res = page.evaluate("""(name) => {
            const vis = el => el && el.offsetParent !== null && el.getBoundingClientRect().width > 0;
            const body = (document.body?.innerText || '').toLowerCase();
            const inCall = Boolean(document.querySelector('button[aria-label*="Leave call" i]')) && Boolean(document.querySelector('button[aria-label^="People" i], button[aria-label^="Chat with everyone" i]'));
            const waiting = /asking to be let in|wait until|lets you in/.test(body);
            if (inCall && !waiting) return 'in_meeting';
            if (waiting) return 'knocking_or_lobby';
            const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(vis);
            for (const b of btns) { if (/^(got it|dismiss|not now|continue on this browser)$/i.test((b.innerText||'').trim())) b.click(); }
            const inp = ['input[placeholder="Your name" i]', 'input[aria-label="Your name" i]', 'input[autocomplete="name"]'].map(s => document.querySelector(s)).find(vis);
            if (inp && inp.value.trim() !== name) {
                inp.focus();
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, name);
                inp.dispatchEvent(new Event('input', {bubbles: true}));
            }
            const jb = btns.find(b => /^(ask to join|join now|join anyway|join meeting)$/i.test((b.innerText || b.getAttribute('aria-label') || '').trim()));
            if (jb && !jb.hasAttribute('disabled')) { jb.click(); return 'clicked_join'; }
            if (/you can.?t join this video call|confirm you.?re not a bot/i.test(body)) return 'blocked_or_signin';
            return 'joining';
        }""", BOT_NAME)
        page.screenshot(path=SHOT_FILE, type='jpeg', quality=62)
        if res in ('in_meeting', 'knocking_or_lobby', 'blocked_or_signin'):
            write_status(res, f'Cloud bot state: {res}')
            break
    while True:
        time.sleep(2.2)
        st = page.evaluate("""() => {
            const body = (document.body?.innerText || '').toLowerCase();
            const inCall = Boolean(document.querySelector('button[aria-label*="Leave call" i]')) && Boolean(document.querySelector('button[aria-label^="People" i], button[aria-label^="Chat with everyone" i]'));
            const waiting = /asking to be let in|wait until|lets you in/.test(body);
            const removed = /you left the meeting|removed from the meeting|meeting has ended/.test(body);
            const reg = document.querySelector('div[role="region"][aria-label="Captions"]');
            const turns = [];
            if (reg) {
                for (const c of Array.from(reg.children).filter(x => x.querySelector('img')).slice(-8)) {
                    const sp = c.querySelector('span')?.textContent?.trim() || 'Participant';
                    let tx = (c.textContent || '').replace(/\\s+/g, ' ').trim();
                    if (tx.startsWith(sp)) tx = tx.slice(sp.length).trim();
                    if (tx) turns.push({speaker: sp, text: tx});
                }
            }
            return { phase: removed ? 'idle' : (inCall && !waiting ? 'in_meeting' : (waiting ? 'knocking_or_lobby' : 'joining')), turns };
        }""")
        page.screenshot(path=SHOT_FILE, type='jpeg', quality=60)
        write_status(st['phase'], f"Cloud VM Bot ({BOT_NAME}): {st['phase']}", turns=st['turns'])
        if st['phase'] == 'idle':
            break
    browser.close()
`;

    const encodedScript = Buffer.from(runnerPy, 'utf8').toString('base64');
    const cmd = `[ -f /tmp/aegis_cloud_meet.pid ] && kill $(cat /tmp/aegis_cloud_meet.pid) 2>/dev/null || true; echo ${encodedScript} | base64 -d > /tmp/aegis_cloud_meet_bot.py && DISPLAY=:99 nohup python3 /tmp/aegis_cloud_meet_bot.py > /tmp/aegis_cloud_meet.log 2>&1 < /dev/null & sleep 1; cat /tmp/aegis_cloud_meet.pid`;
    const execRes = await this.cloudHub.callSandbox('/exec', {
      method: 'POST',
      body: { command: cmd, timeout_sec: 15 },
      timeoutMs: 18_000,
    });
    if (!execRes.ok) {
      this.session = {
        ...this.session,
        active: false,
        phase: 'error',
        detail: `Cloud VM bot launch failed: ${execRes.error || 'Sandbox unreachable'}`,
        updatedAt: new Date().toISOString(),
      };
      return { ok: false, error: this.session.detail, session: this.session };
    }
    this.startCloudBotWatcher();
    return { ok: true, session: this.session, profile: this.getProfileStatus() };
  }

  private startCloudBotWatcher() {
    this.stopTimers();
    let busy = false;
    this.watcherTimer = setInterval(async () => {
      if (busy || !this.cloudHub || this.session.mode !== 'cloud_bot' || !this.session.active) return;
      busy = true;
      try {
        const res = await this.cloudHub.callSandbox<{ stdout?: string }>('/exec', {
          method: 'POST',
          body: {
            command:
              'cat /tmp/aegis_cloud_meet_status.json 2>/dev/null || echo "{}"; echo "___SHOT___"; [ -f /tmp/aegis_cloud_meet_shot.jpg ] && base64 -w 0 /tmp/aegis_cloud_meet_shot.jpg || true',
            timeout_sec: 8,
          },
          timeoutMs: 10_000,
        });
        const stdout = String(res.data?.stdout || '');
        const [jsonPart, shotPart] = stdout.split('___SHOT___');
        if (jsonPart?.trim().startsWith('{')) {
          const parsed = JSON.parse(jsonPart.trim()) as {
            phase?: MeetingPhase;
            detail?: string;
            turns?: Array<{ speaker: string; text: string }>;
          };
          if (parsed.phase) this.session.phase = parsed.phase;
          if (parsed.detail) this.session.detail = parsed.detail;
          if (Array.isArray(parsed.turns) && parsed.turns.length) {
            this.mergeScrapedCaptions(parsed.turns);
          }
          if (parsed.phase === 'idle') {
            this.session.active = false;
            this.stopTimers();
          }
        }
        const shotB64 = (shotPart || '').trim();
        if (shotB64.length > 100) {
          this.session.screenshotDataUrl = `data:image/jpeg;base64,${shotB64}`;
        }
        this.session.updatedAt = new Date().toISOString();
      } catch {
        // tolerate transient sandbox polling failure
      } finally {
        busy = false;
      }
    }, 2400);
  }

  private async runPreJoinAndEnterLoop(page: PwPage, url: string, platform: string, botName: string) {
    if (!page.url().includes(url.replace(/^https?:\/\//i, '').split('?')[0])) {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 28000 }).catch(() => {});
    }

    // Give client-side SPA (Google Meet / Zoom / Teams) up to ~9s to render controls cleanly,
    // dismissing onboarding/media dialogs & filling guest name when visible.
    for (let step = 0; step < 6; step++) {
      await page.waitForTimeout(1400);
      if (page.isClosed()) return;

      const curUrl = page.url();
      const landing = classifyMeetingLandingUrl(curUrl);
      if (landing === 'sign-in') {
        this.pendingJoin = { url, platform, botName };
        this.session = {
          ...this.session,
          active: false,
          phase: 'blocked_or_signin',
          url: curUrl,
          detail: 'Meeting requires Google sign-in. Complete login in the open Chrome window — Aegis will auto-join right after!',
          updatedAt: new Date().toISOString(),
        };
        return;
      }

      const preJoin = await page.evaluate((name: string) => {
        const isVis = (el: Element | null): el is HTMLElement => {
          if (!el || !(el instanceof HTMLElement)) return false;
          if (el.offsetParent === null && el !== document.documentElement) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        };

        const bodyText = document.body?.innerText || '';
        const bodyLower = bodyText.toLowerCase();

        // Check if already in call or waiting
        const inCallToolbar = Boolean(document.querySelector('button[aria-label^="People" i], [role="button"][aria-label^="People" i], button[aria-label^="Chat with everyone" i], [role="button"][aria-label^="Chat with everyone" i]'));
        const leaveBtn = Boolean(document.querySelector('button[aria-label*="Leave call" i], [data-tooltip="Leave call"], button[aria-label*="Leave meeting" i]'));
        const waiting = /asking to be let in|wait until someone|please wait until|lets you in|you'll join the call when/i.test(bodyLower);
        if (inCallToolbar && leaveBtn && !waiting) {
          return { status: 'in_meeting', snippet: bodyText.slice(0, 400) };
        }
        if (waiting) {
          return { status: 'lobby', snippet: bodyText.slice(0, 400) };
        }

        // Dismiss blocking info modals ("Got it", "Dismiss", "Allow", "Continue without microphone and camera")
        const allBtns = Array.from(document.querySelectorAll('button, [role="button"], a')).filter(isVis);
        for (const b of allBtns) {
          const t = (b.innerText || b.getAttribute('aria-label') || '').trim();
          if (/^(got it|dismiss|not now|no thanks|don.?t show again|continue on this browser|join from your browser)$/i.test(t)) {
            b.click();
          }
        }

        // Fill guest name input using React-compatible descriptor setter
        const nameSelectors = [
          'input[placeholder="Your name" i]',
          'input[aria-label="Your name" i]',
          'input[placeholder*="your name" i]',
          'input[autocomplete="name"]',
          '#input-for-name',
        ];
        const nameEl = nameSelectors.map((s) => document.querySelector(s)).find((el): el is HTMLInputElement => el instanceof HTMLInputElement && isVis(el));
        if (nameEl && nameEl.value.trim() !== name) {
          nameEl.focus();
          const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          if (nativeSetter) nativeSetter.call(nameEl, name);
          else nameEl.value = name;
          nameEl.dispatchEvent(new Event('input', { bubbles: true }));
          nameEl.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // Handle AI recording disclosure dialog ("being recorded" -> "Join now")
        for (const dlg of Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).filter(isVis)) {
          const dt = (dlg.innerText || '').toLowerCase();
          if (/being recorded|recorded and transcribed|taking notes/i.test(dt)) {
            const okBtn = Array.from(dlg.querySelectorAll('button')).find((b) => /join now|ok|continue/i.test(b.innerText || '') && isVis(b));
            if (okBtn) {
              okBtn.click();
              return { status: 'clicked_consent', snippet: dt.slice(0, 300) };
            }
          }
        }

        // Find primary visible join button (exact match first, avoiding decoys like "Other ways to join")
        const decoyRe = /other ways to join|join by phone|join and use|joining info/i;
        const priorityPatterns = [
          /^ask to join$/i,
          /^join now$/i,
          /^join anyway$/i,
          /^switch here$/i,
          /^join meeting$/i,
          /^join$/i,
          /ask to join|join now|switch here|join meeting/i,
        ];
        for (const pat of priorityPatterns) {
          const match = allBtns.find((b) => {
            const lbl = (b.innerText || '').trim();
            const aria = (b.getAttribute('aria-label') || '').trim();
            const comb = lbl || aria;
            if (!comb || decoyRe.test(comb)) return false;
            return pat.test(lbl) || pat.test(aria);
          });
          if (match && !match.hasAttribute('disabled')) {
            match.click();
            return { status: 'clicked_join', buttonText: (match.innerText || match.getAttribute('aria-label') || '').trim(), snippet: bodyText.slice(0, 400) };
          }
        }

        // Explicit denials
        if (/you can.?t join this video call/i.test(bodyLower)) {
          return { status: 'denial_cant_join', snippet: bodyText.slice(0, 400) };
        }
        if (/confirm you.?re not a bot/i.test(bodyLower)) {
          return { status: 'bot_check', snippet: bodyText.slice(0, 400) };
        }
        if (/you have been removed|the meeting has ended|call ended/i.test(bodyLower)) {
          return { status: 'removed', snippet: bodyText.slice(0, 400) };
        }

        return { status: 'waiting_ui', snippet: bodyText.slice(0, 400) };
      }, botName);

      if (preJoin.status === 'in_meeting') {
        this.session = {
          ...this.session,
          active: true,
          phase: 'in_meeting',
          url: curUrl,
          detail: `${botName} is live in the meeting room (${curUrl}).`,
          updatedAt: new Date().toISOString(),
        };
        break;
      }

      if (preJoin.status === 'lobby') {
        this.session = {
          ...this.session,
          active: true,
          phase: 'knocking_or_lobby',
          url: curUrl,
          detail: `${botName} is waiting in the lobby / asking host to admit into the call.`,
          updatedAt: new Date().toISOString(),
        };
        break;
      }

      if (preJoin.status === 'denial_cant_join') {
        if (this.session.denialRetries < 3) {
          this.session.denialRetries += 1;
          this.session.detail = `Google Meet showed temporary denial — retrying (${this.session.denialRetries}/3)…`;
          await page.waitForTimeout(1500 * this.session.denialRetries);
          await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
          continue;
        }
        this.session = {
          ...this.session,
          active: false,
          phase: 'blocked_or_signin',
          url: curUrl,
          detail: 'Google Meet refused unauthenticated/blocked entry ("You can\'t join this video call"). Click Sign In Bot Profile or Attach Chrome Tab.',
          updatedAt: new Date().toISOString(),
        };
        break;
      }

      if (preJoin.status === 'bot_check') {
        this.session = {
          ...this.session,
          active: false,
          phase: 'blocked_or_signin',
          url: curUrl,
          detail: 'Human check / Google sign-in required in the Chrome window. Complete verification there or use Sign In Bot Profile.',
          updatedAt: new Date().toISOString(),
        };
        break;
      }

      if (preJoin.status === 'clicked_join' || preJoin.status === 'clicked_consent') {
        await page.waitForTimeout(1800);
      }
    }

    const shotBuf = await page.screenshot({ type: 'jpeg', quality: 65 }).catch(() => null);
    if (shotBuf) {
      this.session.screenshotDataUrl = `data:image/jpeg;base64,${shotBuf.toString('base64')}`;
      this.lastShotAt = Date.now();
    }
  }

  /**
   * Keeps the live session updated every 1.4s: transitions lobby -> in_meeting,
   * auto-enables Live Captions, dismisses idle prompts ("Are you still there?"),
   * scrapes captions & participants, and refreshes thumbnail preview.
   */
  private startBrowserWatcher() {
    this.stopTimers();
    this.watcherTimer = setInterval(async () => {
      if (!this.page || this.page.isClosed()) {
        this.stopTimers();
        if (this.session.mode === 'chrome_profile' && this.session.phase !== 'idle') {
          this.session = {
            ...this.session,
            active: false,
            phase: 'idle',
            detail: 'Meeting browser window was closed.',
            updatedAt: new Date().toISOString(),
          };
        }
        return;
      }

      try {
        const curUrl = this.page.url();
        const urlKind = classifyMeetingLandingUrl(curUrl);
        if (urlKind === 'sign-in') {
          if (this.session.phase !== 'blocked_or_signin') {
            this.session.active = false;
            this.session.phase = 'blocked_or_signin';
            this.session.detail = 'Complete Google Sign-In in the opened Chrome window to resume joining.';
            this.session.updatedAt = new Date().toISOString();
          }
          return;
        }

        const tick = await this.page.evaluate((arg: { captionsOn: boolean }) => {
          const isVis = (el: Element | null): el is HTMLElement => {
            if (!el || !(el instanceof HTMLElement)) return false;
            if (el.offsetParent === null && el !== document.documentElement) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
          };

          const bodyText = document.body?.innerText || '';
          const bodyLower = bodyText.toLowerCase();

          // Dismiss "Are you still there?" -> click Stay in the call, and clear Got it / Call ends toast
          for (const dlg of Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]')).filter(isVis)) {
            const dt = (dlg.innerText || '').toLowerCase();
            if (/are you still there/i.test(dt)) {
              const stay = Array.from(dlg.querySelectorAll('button, [role="button"]')).filter(isVis).find((b) => /^stay/i.test((b.innerText || '').trim()));
              if (stay) stay.click();
            } else if (/gemini is available/i.test(dt)) {
              const noShow = Array.from(dlg.querySelectorAll('button, [role="button"]')).filter(isVis).find((b) => /don.?t show again/i.test((b.innerText || '').replace(/\u2019/g, "'")));
              if (noShow) noShow.click();
            } else if (/call ends in/i.test(dt)) {
              const dism = Array.from(dlg.querySelectorAll('button, [role="button"]')).filter(isVis).find((b) => /^(dismiss|close|ok)$/i.test((b.innerText || '').trim()));
              if (dism) dism.click();
            } else if (/being recorded|recorded and transcribed/i.test(dt)) {
              const okB = Array.from(dlg.querySelectorAll('button')).filter(isVis).find((b) => /join now|ok/i.test(b.innerText || ''));
              if (okB) okB.click();
            }
          }

          // Clear stray "Got it"
          for (const b of Array.from(document.querySelectorAll('button, [role="button"]')).filter(isVis)) {
            if (/^got it$/i.test((b.innerText || '').trim())) {
              b.click();
              break;
            }
          }

          const inCallToolbar = Boolean(
            document.querySelector('button[aria-label^="People" i], [role="button"][aria-label^="People" i], button[aria-label^="Chat with everyone" i], [role="button"][aria-label^="Chat with everyone" i], button[aria-label*="Participants" i]'),
          );
          const leaveBtn = Boolean(
            document.querySelector('button[aria-label*="Leave call" i], [data-tooltip="Leave call"], button[aria-label*="Leave meeting" i]'),
          );
          const waiting = /asking to be let in|wait until someone|please wait until|lets you in|you'll join the call when/i.test(bodyLower);
          const removedOrLeft = /you left the meeting|you have been removed from the meeting|the meeting has ended/i.test(bodyLower);

          // Auto-enable captions once admitted into Meet
          let ccNow = arg.captionsOn;
          if (inCallToolbar && !waiting) {
            const toolbarCc = Array.from(document.querySelectorAll('button[aria-haspopup="dialog"][aria-pressed]')).find((b) => {
              const ic = (b.querySelector('i')?.textContent || '').trim();
              return ['translate_cc', 'closed_caption', 'closed_caption_off'].includes(ic) || /captions/i.test(b.getAttribute('aria-label') || '');
            });
            if (toolbarCc) {
              ccNow = toolbarCc.getAttribute('aria-pressed') === 'true';
              if (!ccNow) {
                (toolbarCc as HTMLElement).click();
                setTimeout(() => {
                  const dlg = document.querySelector('[role="dialog"] button:not([aria-haspopup])');
                  if (dlg instanceof HTMLElement) dlg.click();
                  setTimeout(() => {
                    if (toolbarCc.getAttribute('aria-expanded') === 'true') (toolbarCc as HTMLElement).click();
                  }, 180);
                }, 140);
              }
            } else {
              const ccOffBtn = document.querySelector('button[aria-label="Turn on captions" i], [role="button"][aria-label="Turn on captions" i]');
              const ccOnBtn = document.querySelector('button[aria-label="Turn off captions" i], [role="button"][aria-label="Turn off captions" i]');
              if (ccOnBtn) {
                ccNow = true;
              } else if (ccOffBtn instanceof HTMLElement && isVis(ccOffBtn)) {
                ccOffBtn.click();
                ccNow = true;
              }
            }
          }

          // Scrape visible caption turns (Google Meet + fallback Zoom/Teams)
          const turns: Array<{ speaker: string; text: string }> = [];
          const region = document.querySelector('div[role="region"][aria-label="Captions"]');
          if (region) {
            for (const child of Array.from(region.children).filter((c) => c.querySelector('img')).slice(-10)) {
              const sp = child.querySelector('span')?.textContent?.trim() || 'Participant';
              let tx = (child.textContent || '').replace(/\s+/g, ' ').trim();
              if (tx.startsWith(sp)) tx = tx.slice(sp.length).trim();
              if (tx && sp !== 'You') turns.push({ speaker: sp, text: tx });
            }
          }

          // Scrape participant list items
          const participants: Array<{ name: string; speaking: boolean; isSelf: boolean }> = [];
          for (const li of Array.from(document.querySelectorAll('div[role="listitem"][aria-label]'))) {
            const pname = (li.getAttribute('aria-label') || '').trim();
            if (!pname) continue;
            const isSelf = (li.textContent || '').includes('(You)');
            if (!participants.some((p) => p.name === pname)) {
              participants.push({ name: pname, speaking: false, isSelf });
            }
          }

          // Read mic & cam state
          const micBtn = document.querySelector('button[data-is-muted][aria-label*="microphone" i]');
          const micMuted = micBtn ? micBtn.getAttribute('data-is-muted') === 'true' : false;
          const camOff = Boolean(document.querySelector('button[aria-label="Turn on camera" i]'));

          return {
            inCall: inCallToolbar && leaveBtn && !waiting,
            waiting,
            removedOrLeft,
            ccNow,
            micMuted,
            camOff,
            turns,
            participants,
          };
        }, { captionsOn: this.session.captionsOn });

        if (tick.removedOrLeft) {
          await this.leaveMeeting('Call ended or participant removed from meeting.');
          return;
        }

        if (tick.inCall) {
          this.session.active = true;
          this.session.phase = 'in_meeting';
          this.session.detail = `${this.session.botName} is live in the meeting room (${curUrl}).`;
        } else if (tick.waiting) {
          this.session.active = true;
          this.session.phase = 'knocking_or_lobby';
          this.session.detail = `${this.session.botName} is waiting in the lobby for host admission.`;
        }

        this.session.captionsOn = tick.ccNow;
        this.session.micMuted = tick.micMuted;
        this.session.cameraOff = tick.camOff;
        if (tick.participants.length > 0) {
          this.session.participants = tick.participants;
        }
        if (tick.turns.length > 0) {
          this.mergeScrapedCaptions(tick.turns);
        }

        // Periodic live thumbnail every ~3.5s
        if (Date.now() - this.lastShotAt > 3500) {
          const shotBuf = await this.page.screenshot({ type: 'jpeg', quality: 60 }).catch(() => null);
          if (shotBuf) {
            this.session.screenshotDataUrl = `data:image/jpeg;base64,${shotBuf.toString('base64')}`;
            this.lastShotAt = Date.now();
          }
        }
        this.session.updatedAt = new Date().toISOString();
      } catch {
        // page navigating or reloading transiently; keep watcher alive!
      }
    }, 1400);
  }

  private mergeScrapedCaptions(turns: Array<{ speaker: string; text: string }>) {
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    for (const turn of turns) {
      const cleanText = turn.text.trim();
      if (!cleanText) continue;
      const last = this.session.captions[this.session.captions.length - 1];
      if (last && last.speaker === turn.speaker && !last.settled && cleanText.startsWith(last.text.slice(0, Math.min(18, last.text.length)))) {
        last.text = cleanText;
        last.timestamp = nowTime;
      } else {
        if (last) last.settled = true;
        const alreadyExact = this.session.captions.slice(-4).some((c) => c.speaker === turn.speaker && c.text === cleanText);
        if (!alreadyExact) {
          this.session.captions.push({
            id: `cap-live-${Date.now()}-${this.captionSeq++}`,
            turnKey: `${turn.speaker}:${this.captionSeq}`,
            speaker: turn.speaker,
            text: cleanText,
            timestamp: nowTime,
            settled: false,
          });
          if (this.session.captions.length > 80) {
            this.session.captions = this.session.captions.slice(-80);
          }
        }
      }
    }
  }

  public async sendChatMessage(message: string): Promise<{ ok: boolean; sent: boolean; error?: string }> {
    const clean = message.trim();
    if (!clean) return { ok: false, sent: false, error: 'Empty message' };

    if (this.extensionTabId) {
      const res = (await this.extensionBridge.sendCommand('debug_eval', {
        tabId: this.extensionTabId,
        expression: `(() => {
          const btn = document.querySelector('button[aria-label^="Chat with everyone" i], button[aria-label*="chat" i]');
          if (btn) btn.click();
          const box = document.querySelector('textarea[maxlength="4000"], [contenteditable="true"][role="textbox"][aria-multiline="true"], textarea[aria-label*="message" i], input[aria-label*="message" i]');
          if (!box) return { sent: false };
          if (box.isContentEditable) {
            box.focus();
            box.textContent = ${JSON.stringify(clean)};
            box.dispatchEvent(new InputEvent('input', { bubbles: true }));
          } else {
            box.value = ${JSON.stringify(clean)};
            box.dispatchEvent(new Event('input', { bubbles: true }));
          }
          const sendBtn = document.querySelector('button[aria-label*="Send" i]');
          if (sendBtn && !sendBtn.disabled) sendBtn.click();
          return { sent: true };
        })()`,
      })) as { ok?: boolean; result?: { sent?: boolean } };
      return { ok: Boolean(res?.result?.sent), sent: Boolean(res?.result?.sent) };
    }

    if (!this.page || this.page.isClosed()) {
      return { ok: false, sent: false, error: 'Bot is not currently attached to a live meeting page.' };
    }

    const res = await this.page.evaluate((msg: string) => {
      const isVis = (el: Element | null): el is HTMLElement => Boolean(el instanceof HTMLElement && el.getClientRects().length > 0);
      const chatBtn = document.querySelector('button[aria-label^="Chat with everyone" i], button[aria-label*="chat" i]');
      if (chatBtn instanceof HTMLElement && chatBtn.getAttribute('aria-expanded') !== 'true') {
        chatBtn.click();
      }
      const box = Array.from(
        document.querySelectorAll('textarea[maxlength="4000"], [contenteditable="true"][role="textbox"][aria-multiline="true"], textarea[aria-label*="message" i], input[aria-label*="message" i]'),
      ).find(isVis);
      if (!box) return { sent: false };
      box.focus();
      if (box.isContentEditable) {
        box.textContent = msg;
        box.dispatchEvent(new InputEvent('input', { bubbles: true }));
      } else if (box instanceof HTMLTextAreaElement || box instanceof HTMLInputElement) {
        box.value = msg;
        box.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const sendBtn = Array.from(document.querySelectorAll('button[aria-label*="Send" i], [role="button"][aria-label*="Send" i]')).find(isVis);
      if (sendBtn && !sendBtn.hasAttribute('disabled')) {
        sendBtn.click();
      } else {
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
      }
      return { sent: true };
    }, clean);

    return { ok: res.sent, sent: res.sent, error: res.sent ? undefined : 'Meeting chat input not visible yet.' };
  }

  public async speakInMeeting(params: { text: string; language?: string; voiceId?: string }): Promise<{ ok: boolean; playedInCall: boolean; engine?: string; error?: string }> {
    const clean = params.text.trim();
    if (!clean) return { ok: false, playedInCall: false, error: 'Text required' };
    const tts = await synthesizeMultilingualSpeech({
      text: clean,
      language: params.language || 'en-IN',
      voiceId: params.voiceId,
    });
    if (!tts.ok || !tts.audio) {
      return { ok: false, playedInCall: false, error: tts.error || 'TTS synthesis failed' };
    }
    const b64 = Buffer.from(tts.audio).toString('base64');

    if (this.page && !this.page.isClosed()) {
      const played = await this.page
        .evaluate(async (audioB64: string) => {
          const ctrl = (window as unknown as { __aegisMeetControl?: { playBase64: (s: string) => Promise<boolean> } }).__aegisMeetControl;
          if (!ctrl) return false;
          return ctrl.playBase64(audioB64);
        }, b64)
        .catch(() => false);
      return { ok: true, playedInCall: Boolean(played), engine: tts.engine };
    }

    return { ok: true, playedInCall: false, engine: tts.engine };
  }

  public async setAvatarState(patch: {
    avatarState?: MeetingSessionState['avatarState'];
    speaking?: boolean;
    mentionPulse?: boolean;
    caption?: string;
  }) {
    if (patch.avatarState) this.session.avatarState = patch.avatarState;
    if (this.page && !this.page.isClosed()) {
      await this.page
        .evaluate((p) => {
          const ctrl = (window as unknown as { __aegisMeetControl?: { setState: (x: Record<string, unknown>) => void } }).__aegisMeetControl;
          ctrl?.setState(p);
        }, patch as Record<string, unknown>)
        .catch(() => {});
    }
    return { ok: true, avatarState: this.session.avatarState };
  }

  public async presentFrame(params: { dataUrl: string; title?: string; startShare?: boolean }) {
    const cleanUrl = String(params.dataUrl || '').trim();
    if (!cleanUrl) return { ok: false, presented: false, error: 'Missing dataUrl frame.' };

    this.session.avatarState = 'working';
    let shareTriggered = false;
    if (this.page && !this.page.isClosed()) {
      const res = await this.page
        .evaluate((arg: { dataUrl: string; title?: string; startShare?: boolean }) => {
          const ctrl = (window as unknown as {
            __aegisMeetControl?: {
              drawShareFrame: (u: string) => void;
              setState: (x: Record<string, unknown>) => void;
            };
          }).__aegisMeetControl;
          ctrl?.drawShareFrame(arg.dataUrl);
          ctrl?.setState({
            avatarState: 'working',
            caption: arg.title ? `Sketching: ${arg.title}` : 'Sketching...',
          });

          let clickedPresent = false;
          if (arg.startShare) {
            const presentBtn = document.querySelector(
              'button[aria-label*="Present now" i], button[aria-label*="Share screen" i], [role="button"][aria-label*="Present now" i]',
            );
            const alreadySharing = document.querySelector('button[aria-label*="Stop presenting" i], button[aria-label*="Stop sharing" i]');
            if (!alreadySharing && presentBtn instanceof HTMLElement) {
              presentBtn.click();
              clickedPresent = true;
              setTimeout(() => {
                const tabChoice = Array.from(document.querySelectorAll('[role="menuitem"], li, button')).find((el) =>
                  /entire screen|your entire screen|a tab|chrome tab|this tab/i.test((el.textContent || '').trim()),
                );
                if (tabChoice instanceof HTMLElement) tabChoice.click();
              }, 260);
            }
          }
          return { clickedPresent };
        }, params)
        .catch(() => ({ clickedPresent: false }));
      shareTriggered = Boolean(res.clickedPresent);
    }
    return { ok: true, presented: true, shareTriggered };
  }

  public async toggleCallControl(kind: 'mic' | 'camera', desiredMutedOrOff?: boolean): Promise<{ ok: boolean; micMuted: boolean; cameraOff: boolean }> {
    if (this.page && !this.page.isClosed()) {
      const res = await this.page
        .evaluate((arg: { kind: 'mic' | 'camera'; desired?: boolean }) => {
          if (arg.kind === 'mic') {
            const btn = document.querySelector('button[data-is-muted][aria-label*="microphone" i]');
            if (btn instanceof HTMLElement) {
              const cur = btn.getAttribute('data-is-muted') === 'true';
              if (arg.desired === undefined || cur !== arg.desired) btn.click();
            }
          } else {
            const offBtn = document.querySelector('button[aria-label="Turn on camera" i]');
            const onBtn = document.querySelector('button[aria-label="Turn off camera" i]');
            const curOff = Boolean(offBtn);
            const target = offBtn || onBtn;
            if (target instanceof HTMLElement && (arg.desired === undefined || curOff !== arg.desired)) {
              target.click();
            }
          }
          const micAfter = document.querySelector('button[data-is-muted][aria-label*="microphone" i]')?.getAttribute('data-is-muted') === 'true';
          const camAfter = Boolean(document.querySelector('button[aria-label="Turn on camera" i]'));
          return { micMuted: micAfter, cameraOff: camAfter };
        }, { kind, desired: desiredMutedOrOff })
        .catch(() => ({ micMuted: this.session.micMuted, cameraOff: this.session.cameraOff }));

      this.session.micMuted = res.micMuted;
      this.session.cameraOff = res.cameraOff;
    } else if (kind === 'mic') {
      this.session.micMuted = desiredMutedOrOff ?? !this.session.micMuted;
    } else {
      this.session.cameraOff = desiredMutedOrOff ?? !this.session.cameraOff;
    }
    return { ok: true, micMuted: this.session.micMuted, cameraOff: this.session.cameraOff };
  }

  public async leaveMeeting(reason = 'Left meeting participant session.') {
    this.stopTimers();
    this.pendingJoin = null;
    if (this.page && !this.page.isClosed()) {
      // Click Meet/Zoom Leave button first so we don't leave a ghost participant tile
      await this.page
        .evaluate(() => {
          const btn = document.querySelector('button[aria-label*="Leave call" i], [data-tooltip="Leave call"], button[aria-label*="Leave meeting" i]');
          if (btn instanceof HTMLElement) btn.click();
        })
        .catch(() => {});
      await this.page.waitForTimeout(450).catch(() => {});
    }
    await this.closeBrowserCleanly();
    this.extensionTabId = null;
    this.session = {
      ...this.session,
      active: false,
      phase: 'idle',
      detail: reason,
      avatarState: 'idle',
      updatedAt: new Date().toISOString(),
    };
    return { ok: true, session: this.session };
  }
}
