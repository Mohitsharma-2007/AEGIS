import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { controlLocalMedia, getLocalSpotifyPlayback } from './media.js';
import { normalizeAegisTranscript } from './speechCleanup.js';
import { type ToolContext } from './tools.js';
import { executeVoiceAgentTurn } from './voiceAgent.js';

const execFileAsync = promisify(execFile);
const THIS_DIR = dirname(fileURLToPath(import.meta.url));

function resolveWakeScript(): string | null {
  const candidates = [
    join(process.cwd(), 'scripts', 'wake-word-daemon.ps1'),
    resolve(THIS_DIR, '..', '..', '..', 'scripts', 'wake-word-daemon.ps1'),
    resolve(THIS_DIR, '..', '..', 'scripts', 'wake-word-daemon.ps1'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

const APP_MAP: Record<string, string> = {
  calculator: 'calc.exe',
  calc: 'calc.exe',
  notepad: 'notepad.exe',
  spotify: 'spotify:',
  chrome: 'chrome',
  'google chrome': 'chrome',
  edge: 'msedge',
  terminal: 'wt.exe',
  powershell: 'powershell.exe',
  explorer: 'explorer.exe',
  'file explorer': 'explorer.exe',
  'vs code': 'code',
  vscode: 'code',
  paint: 'mspaint.exe',
  settings: 'ms-settings:',
  'task manager': 'taskmgr.exe',
};

const DANGEROUS_PS_PATTERN = /\b(Remove-Item|rm\s+-rf|del\s+\/[sf]|Format-Volume|Stop-Computer|Restart-Computer|Clear-Disk|reg\s+delete|shutdown)\b/i;

export interface WakeStreamEvent {
  type: 'wake_partial' | 'wake_command' | 'wake_action' | 'wake_wait' | 'wake_dismiss' | 'wake_glow_on' | 'agent_thinking' | 'desktop_cursor';
  text: string;
  action?: string;
  output?: string;
  uiAction?: string;
  color?: string;
  cursor?: { x: number; y: number; label: string; click?: boolean; durationMs?: number };
  data?: { prompt?: string; mode?: string; [key: string]: unknown };
  timestamp: string;
}

export class WindowsWakeWordDaemon extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private stopping = false;
  private restartTimer: NodeJS.Timeout | null = null;
  public running = false;
  public muted = false;
  public userDisabled = false;
  public waiting = false;
  public activePhase: 'standby' | 'listening' | 'thinking' | 'working' | 'speaking' = 'standby';
  private lastSpokeEndedAt = 0;
  public lastPartial = '';
  public lastHeard = '';
  public lastAction = '';
  public lastOutput = '';
  public lastUiAction = '';
  public lastAt = '';

  constructor(private readonly toolCtx: ToolContext) {
    super();
  }

  public setMuted(next: boolean): void {
    this.muted = next;
  }

  public setPhase(phase: 'standby' | 'listening' | 'thinking' | 'working' | 'speaking'): void {
    if (this.activePhase === 'speaking' && phase !== 'speaking') {
      this.lastSpokeEndedAt = Date.now();
    }
    this.activePhase = phase;
  }

  private emitVoice(evt: WakeStreamEvent) {
    this.emit('voice', evt);
  }

  start(): { running: boolean; error?: string } {
    if (process.platform !== 'win32') {
      return { running: false, error: 'Windows-only wake daemon' };
    }
    this.stopping = false;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.proc && !this.proc.killed) {
      this.running = true;
      return { running: true };
    }
    const script = resolveWakeScript();
    if (!script) {
      return { running: false, error: 'wake-word-daemon.ps1 not found' };
    }
    try {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
      );
      this.proc = child;
      this.running = true;
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        try {
          const dir = join(process.cwd(), 'data');
          mkdirSync(dir, { recursive: true });
          appendFileSync(join(dir, 'wake-daemon.err.log'), chunk);
        } catch {}
      });
      child.stdout.on('data', (chunk: string) => {
        this.buffer += chunk;
        let nl = this.buffer.indexOf('\n');
        while (nl >= 0) {
          const line = this.buffer.slice(0, nl).trim();
          this.buffer = this.buffer.slice(nl + 1);
          nl = this.buffer.indexOf('\n');
          if (!line) continue;
          try {
            const msg = JSON.parse(line) as { event?: string; text?: string; confidence?: number; timestamp?: string };
            // Ignore acoustic echo while Ages is actively recording STT or speaking TTS (except explicit stop/disappear!)
            const isExplicitStop = Boolean(msg.text && /\b(stop|disappear|dismiss|just\s+wait)\b/i.test(msg.text));
            if (this.muted && !isExplicitStop) continue;

            if (msg.event === 'wake_partial' && msg.text) {
              this.lastPartial = msg.text;
              this.emitVoice({
                type: 'wake_partial',
                text: msg.text,
                uiAction: 'wake_glow',
                timestamp: msg.timestamp || new Date().toISOString(),
              });
            } else if (msg.event === 'wake_command' && msg.text) {
              this.lastPartial = '';
              void this.handleSpokenCommand(msg.text);
            }
          } catch {}
        }
      });
      child.on('exit', (code, signal) => {
        this.proc = null;
        this.running = false;
        try {
          const dir = join(process.cwd(), 'data');
          mkdirSync(dir, { recursive: true });
          appendFileSync(join(dir, 'wake-daemon.err.log'), `[${new Date().toISOString()}] wake daemon exited code=${code} signal=${signal}\n`);
        } catch {}
        // Self-heal: if wake word is still enabled, bring the listener back after a short backoff.
        const wakeEnabled = this.toolCtx.db.getSettings().wakeWord?.enabled !== false;
        if (!this.stopping && !this.userDisabled && wakeEnabled && !this.restartTimer) {
          this.restartTimer = setTimeout(() => {
            this.restartTimer = null;
            if (!this.stopping && !this.proc && this.toolCtx.db.getSettings().wakeWord?.enabled !== false) {
              this.start();
            }
          }, 5000);
        }
      });
      return { running: true };
    } catch (err) {
      this.running = false;
      return { running: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  stop(): { running: boolean } {
    try {
      const dir = join(process.cwd(), 'data');
      mkdirSync(dir, { recursive: true });
      appendFileSync(join(dir, 'wake-daemon.err.log'), `[${new Date().toISOString()}] stop() called\n${new Error().stack || ''}\n`);
    } catch {}
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.kill();
      } catch {}
    }
    this.proc = null;
    this.running = false;
    return { running: false };
  }

  status() {
    return {
      running: this.running,
      waiting: this.waiting,
      phase: this.activePhase,
      lastPartial: this.lastPartial,
      lastHeard: this.lastHeard,
      lastAction: this.lastAction,
      lastOutput: this.lastOutput,
      lastUiAction: this.lastUiAction,
      lastAt: this.lastAt,
    };
  }

  private async runSafePowerShell(command: string): Promise<string> {
    if (DANGEROUS_PS_PATTERN.test(command)) {
      return 'Blocked potentially destructive PowerShell command.';
    }
    try {
      const { stdout, stderr } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command],
        { timeout: 10000, windowsHide: true },
      );
      return (stdout || stderr || 'Executed.').trim().slice(0, 400);
    } catch (err) {
      return err instanceof Error ? err.message.slice(0, 240) : 'PowerShell failed.';
    }
  }

  public async handleSpokenCommand(
    rawText: string,
    phaseOverride?: 'standby' | 'listening' | 'thinking' | 'working' | 'speaking',
  ): Promise<{ action: string; output: string; normalizedText?: string; mediaPaused?: boolean }> {
    const normalizedText = normalizeAegisTranscript(rawText);
    const effectivePhase = phaseOverride || this.activePhase;
    const cleaned = normalizedText
      .replace(/^(hey\s+aegis|hey\s+ages|hey\s+edges|hey\s+eges|hey\s+agents|hey\s+agent|ok\s+aegis|okay\s+aegis|ok\s+ages|okay\s+ages|aegis|ages|edges|agents|agent|hey)[,\s]*/i, '')
      .trim();
    const lower = cleaned.toLowerCase().replace(/[.!?]+$/, '').trim();
    // Acoustic speaker echo suppression: ignore non-interrupt wake phrases picked up from speakers while Aegis speaks or within 1.1s tail
    const inEchoTail = effectivePhase === 'speaking' || Date.now() - this.lastSpokeEndedAt < 1100;
    const explicitInterrupt = /^(?:stop|abort|cancel|just\s+wait|wait|hold\s+on|disappear|dismiss)$/i.test(lower);
    if (inEchoTail && !explicitInterrupt) {
      return { action: 'Echo Suppressed', output: '', normalizedText };
    }
    const now = new Date().toISOString();
    this.lastHeard = normalizedText;
    this.lastUiAction = '';
    this.lastAt = now;

    // 0a-1. Explicit Edge Lighting & Studio Video Lighting On/Off commands
    if (/^(?:stop|turn\s+off|disable|hide|close)\s+(?:the\s+)?(?:studio\s+|video\s+)?edge\s+light(?:ing|s)?$/i.test(lower) || /^(?:stop|turn\s+off|disable)\s+(?:studio|video|ambient)\s+light(?:ing|s)?$/i.test(lower)) {
      this.lastAction = 'Stopped Edge Lighting';
      this.lastUiAction = 'dismiss_glow';
      this.lastOutput = 'Edge lighting turned off.';
      this.emitVoice({
        type: 'wake_dismiss',
        text: rawText,
        action: this.lastAction,
        output: this.lastOutput,
        uiAction: 'dismiss_glow',
        timestamp: now,
      });
      return { action: this.lastAction, output: this.lastOutput, normalizedText };
    }
    if (/^(?:activate|start|turn\s+on|enable|sync)\s+(?:the\s+)?(?:studio|video|ambient)(?:\s+edge)?\s+light(?:ing|s)?(?:\s+with\s+video)?$/i.test(lower)) {
      this.lastAction = 'Studio Video Edge Lighting';
      this.lastUiAction = 'activate_glow';
      this.lastOutput = 'Activated real-time video-reactive Studio Edge Lighting.';
      this.emitVoice({
        type: 'wake_glow_on',
        text: rawText,
        action: this.lastAction,
        output: this.lastOutput,
        uiAction: 'activate_glow',
        color: 'studio',
        timestamp: now,
      });
      return { action: this.lastAction, output: this.lastOutput };
    }
    const glowActivateMatch = lower.match(
      /^(?:activate|start|turn\s+on|enable|show)\s+(?:the\s+)?(?:(blue|purple|violet|yellow|green|coral|teal|rose|gold|aurora|studio)\s+)?edge\s+light(?:ing|s)?$/i,
    );
    if (glowActivateMatch) {
      const chosenColor = (glowActivateMatch[1] || 'aurora').toLowerCase();
      this.lastAction = `Edge Lighting (${chosenColor})`;
      this.lastUiAction = 'activate_glow';
      this.lastOutput = `Activated ${chosenColor} edge lighting.`;
      this.emitVoice({
        type: 'wake_glow_on',
        text: rawText,
        action: this.lastAction,
        output: this.lastOutput,
        uiAction: 'activate_glow',
        color: chosenColor,
        timestamp: now,
      });
      return { action: this.lastAction, output: this.lastOutput };
    }

    // 0a. Explicit dismiss / disappear commands -> turn off Edge Lighting & stand down Ages
    if (/^(disappear|dismiss|go\s+away|hide\s+glow|close\s+glow|sleep|goodbye|bye|stop\s+listening|shut\s+up)$/i.test(lower)) {
      this.waiting = false;
      this.lastAction = 'Dismissed';
      this.lastUiAction = 'dismiss_glow';
      this.lastOutput = 'Edge lighting turned off.';
      this.emitVoice({
        type: 'wake_dismiss',
        text: rawText,
        action: this.lastAction,
        output: this.lastOutput,
        uiAction: 'dismiss_glow',
        timestamp: now,
      });
      return { action: this.lastAction, output: this.lastOutput };
    }

    // 0b. "Hey, just wait" / "wait" / "hold on" — immediately pause speech/listening and stand by cleanly
    if (/^(just\s+wait|wait(\s+a\s+(sec|second|moment))?|hold\s+on)$/i.test(lower)) {
      this.waiting = true;
      this.lastAction = 'Waiting · Standing by';
      this.lastUiAction = 'wait_pause';
      this.lastOutput = 'Paused and standing by until you speak again.';
      this.emitVoice({
        type: 'wake_wait',
        text: rawText,
        action: this.lastAction,
        output: this.lastOutput,
        uiAction: 'wait_pause',
        timestamp: now,
      });
      return { action: this.lastAction, output: this.lastOutput };
    }

    this.waiting = false;

    // 0c. Context-priority "stop" / "aegis stop" / "abort" / "cancel" gate:
    // If Aegis phase is listening|thinking|working|speaking OR media is NOT explicitly named,
    // ONLY abort Aegis and return to standby — NEVER pause Spotify/YouTube unless media is explicitly named!
    const isStopLike = /^(?:just\s+)?(?:stop|abort|cancel)(?:\s+(?:the\s+)?(?:music|song|track|spotify|video|youtube))?$/i.test(lower);
    if (isStopLike) {
      const explicitMedia = /\b(music|song|track|spotify|video|youtube)\b/i.test(lower);
      const aegisActive = effectivePhase !== 'standby';
      if (explicitMedia && !aegisActive) {
        this.lastAction = 'Paused Media';
        await controlLocalMedia('pause');
        this.lastOutput = 'Paused media playback.';
        this.emitVoice({
          type: 'wake_action',
          text: normalizedText,
          action: this.lastAction,
          output: this.lastOutput,
          timestamp: new Date().toISOString(),
        });
        return { action: this.lastAction, output: this.lastOutput, normalizedText, mediaPaused: true };
      }
      if (explicitMedia && aegisActive) {
        this.lastAction = 'Paused Media';
        await controlLocalMedia('pause');
        this.lastOutput = 'Paused media playback.';
        this.emitVoice({
          type: 'wake_action',
          text: normalizedText,
          action: this.lastAction,
          output: this.lastOutput,
          timestamp: new Date().toISOString(),
        });
        return { action: this.lastAction, output: this.lastOutput, normalizedText, mediaPaused: true };
      }
      this.activePhase = 'standby';
      this.lastAction = 'Aborted · Standby';
      this.lastUiAction = 'dismiss_glow';
      this.lastOutput = 'Aegis stopped and returned to standby.';
      this.emitVoice({
        type: 'wake_dismiss',
        text: normalizedText,
        action: this.lastAction,
        output: this.lastOutput,
        uiAction: 'dismiss_glow',
        timestamp: new Date().toISOString(),
      });
      return { action: this.lastAction, output: this.lastOutput, normalizedText, mediaPaused: false };
    }

    // 0d. Bare wake phrase ("Hey Ages", "Hey Aegis", "Hey Edges") -> pop up Notch + PERSISTENT 4-corner glow + start listening
    if (!cleaned || /^switch\s+to\s+listen(\s+to\s+me)?$/i.test(lower)) {
      this.lastAction = 'Listening to you';
      this.lastUiAction = 'wake_listen';
      this.lastOutput = 'Notch activated and listening.';
      this.emitVoice({
        type: 'wake_action',
        text: rawText,
        action: this.lastAction,
        output: this.lastOutput,
        uiAction: 'wake_listen',
        timestamp: now,
      });
      return { action: this.lastAction, output: this.lastOutput };
    }

    // Broadcast heard command immediately so UI shows live spoken text right away
    this.emitVoice({
      type: 'wake_command',
      text: rawText,
      uiAction: 'wake_glow',
      timestamp: now,
    });

    // 0e. Native Ages UI triggers (Voice-connected HeyClicky Screen Overlay + Auto 2D/3D + Whiteboard!)
    const wantsOverlayDirect =
      /\b(?:(?:open|show)\s+(?:drawing|overlay|annotate)|use\s+annotation|annotate\s+(?:this|my\s+|the\s+)?screen|explain\s+(?:this|my\s+screen)\s+visually|visual\s+overlay|highlight\s+(?:on\s+)?(?:the\s+)?screen|show\s+(?:me\s+)?(?:how\s+to|where\s+to).*(?:on\s+screen|in\s+this|here)|visualize\s+(?:this|it)\s+in\s*3d|render\s+(?:in\s+)?3d)\b/i.test(
        lower,
      ) ||
      // Scenario parity with Hey Clicky: "see my screen and explain this in 2D/3D",
      // "which button should I click", "how do I export a Word doc to PDF".
      /\b(?:see|look\s+at|check|read|describe|explain|analyze|analyse|understand|what(?:'s| is)\s+on)\s+(?:my\s+|the\s+)?screen\b/i.test(lower) ||
      /\b(?:explain|show|walk\s+me\s+through|break\s+down)\s+(?:this|that|it)\b.*\b(?:2d|3d|visually|on\s+screen|step\s*by\s*step)\b/i.test(lower) ||
      /\b(?:which|what)\s+button\s+(?:should|do|can)\s+i\s+(?:click|press|use)\b/i.test(lower) ||
      /\bhow\s+(?:do\s+i|to|can\s+i)\s+(?:export|convert|save|share|print|download)\b/i.test(lower) ||
      /\b(?:step\s*by\s*step|guide\s+me|walk\s+me\s+through|show\s+me\s+how)\b/i.test(lower) ||
      /(?:मेरी\s+स्क्रीन\s+(?:देखो|चेक\s+करो)|स्क्रीन\s+पे|एनोटेट|एनोटेशन|3d\s*में\s*(?:दिखाओ|विज़ुअलाइज़|रेंडर)|whiteboard\s*खोलो|व्हाइटबोर्ड\s*खोलो)/i.test(
        rawText,
      );
    if (wantsOverlayDirect && !/(whiteboard\s*खोलो|व्हाइटबोर्ड\s*खोलो)/i.test(rawText)) {
      const targetMode = /\b(3d|three\s*d)\b|3d\s*में/i.test(lower)
        ? '3d'
        : /\b(annotate|annotation|highlight|which\s+button|where\s+(?:do\s+i|to)\s+click|step\s*by\s*step|guide\s+me|show\s+me\s+how|export|convert)\b|एनोटेट|एनोटेशन/i.test(lower)
          ? 'annotate'
          : '2d';
      // Strip the "open the drawing/overlay" command itself from the drawing brief, otherwise the
      // visual model receives "open drawing" as its subject instead of what is actually on screen.
      const visualPrompt = rawText
        .replace(/^(?:hey\s+)?(?:ages|aegis|edges|agent)[,\s]*/i, '')
        .replace(/\b(?:open|show|launch)\s+(?:the\s+)?(?:aegis\s+)?(?:drawing|overlay|annotation)\b/gi, ' ')
        .replace(/\b(?:use\s+annotation|visual\s+overlay)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const promptForDrawing =
        visualPrompt.length >= 8
          ? visualPrompt
          : 'Explain this screen region from input to output with a labelled technical diagram and annotations';
      this.lastAction = 'Opening Voice-Connected Screen Overlay';
      this.lastUiAction = 'open_drawing';
      this.lastOutput = 'Capturing your screen and launching live visual annotations.';
      this.emitVoice({
        type: 'wake_action',
        text: rawText,
        action: this.lastAction,
        output: this.lastOutput,
        uiAction: 'open_drawing',
        data: { prompt: promptForDrawing, mode: targetMode },
        timestamp: new Date().toISOString(),
      });
      return { action: this.lastAction, output: this.lastOutput };
    }
    if (/(whiteboard\s*(?:खोलो|kholo)|व्हाइटबोर्ड\s*खोलो|open\s+whiteboard)/i.test(rawText)) {
      this.lastAction = 'Opening Aegis Whiteboard';
      this.lastUiAction = 'open_whiteboard';
      this.lastOutput = 'Opening Aegis Whiteboard.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, uiAction: 'open_whiteboard', timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }
    if (/\b(open|show)\s+app\b/i.test(lower)) {
      this.lastAction = 'Showing Ages Window';
      this.lastUiAction = 'show_app';
      this.lastOutput = 'Restored Ages window.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, uiAction: 'show_app', timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }
    if (/\bshow\s+notch\b/i.test(lower)) {
      this.lastAction = 'Showing Notch';
      this.lastUiAction = 'show_notch';
      this.lastOutput = 'Notch shown.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, uiAction: 'show_notch', timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }
    if (/\bhide\s+notch\b/i.test(lower)) {
      this.lastAction = 'Hiding Notch';
      this.lastUiAction = 'hide_notch';
      this.lastOutput = 'Notch hidden.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, uiAction: 'hide_notch', timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }

    // 1. Explicit non-toggling local media controls:
    // - "pause" targets Spotify if song/music is mentioned, otherwise active media.
    // - "resume" explicitly resumes Spotify (NEVER silently resumes YouTube when user says "song"/"music"!).
    // - "play the song" / "play a song" / "play <song>" falls through to executeVoiceAgentTurn -> playMusicOnSpotify
    //   so it intelligibly plays a song on Spotify instead of resuming a YouTube tab!
    if (/^(?:just\s+)?(?:pause)(?:\s+(?:the\s+)?(?:music|song|track))?$/i.test(lower)) {
      this.lastAction = 'Paused Music';
      const target = /\b(?:music|song|track|spotify)\b/i.test(lower) ? 'Spotify' : undefined;
      await controlLocalMedia('pause', target);
      this.lastOutput = 'Paused the music.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }
    // Only resume Spotify when user explicitly names music/song/track/spotify (NEVER on bare "resume" in Overlay/Live!)
    if (/^(?:just\s+)?(?:resume|unpause)\s+(?:the\s+|my\s+)?(?:music|song|track|spotify)$/i.test(lower)) {
      this.lastAction = 'Resumed Spotify';
      await controlLocalMedia('play', 'Spotify');
      this.lastOutput = 'Resumed your song on Spotify.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }
    if (/\b(next\s+song|next\s+track|skip)\b/i.test(lower)) {
      this.lastAction = 'Next Track';
      await controlLocalMedia('next');
      this.lastOutput = 'Skipped to next track.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }
    if (/\b(previous\s+song|previous\s+track)\b/i.test(lower)) {
      this.lastAction = 'Previous Track';
      await controlLocalMedia('previous');
      this.lastOutput = 'Went to previous track.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }
    if (/\bvolume\s+up\b/i.test(lower)) {
      this.lastAction = 'Volume Up';
      await controlLocalMedia('volume_up');
      this.lastOutput = 'Increased volume.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }
    if (/\bvolume\s+down\b/i.test(lower)) {
      this.lastAction = 'Volume Down';
      await controlLocalMedia('volume_down');
      this.lastOutput = 'Decreased volume.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }
    if (/\bmute\b/i.test(lower)) {
      this.lastAction = 'Toggled Mute';
      await controlLocalMedia('mute');
      this.lastOutput = 'Mute toggled.';
      this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, timestamp: new Date().toISOString() });
      return { action: this.lastAction, output: this.lastOutput };
    }

    // 2. Unified Voice Agent Pipeline (Spotify Launch+Play, Screen Vision, Agent-Desktop, Agent-Browser, Permission Gate)
    const agentRes = await executeVoiceAgentTurn({
      toolCtx: this.toolCtx,
      message: rawText,
      emitPhase: (_phase, detail) => {
        this.emitVoice({
          type: 'agent_thinking',
          text: detail,
          action: detail,
          timestamp: new Date().toISOString(),
        });
      },
      emitCursor: (cursor) => {
        this.emitVoice({
          type: 'desktop_cursor',
          text: cursor.label,
          cursor,
          timestamp: new Date().toISOString(),
        });
      },
    });
    if (agentRes.handled) {
      this.lastAction = agentRes.action || 'Completed';
      this.lastOutput = agentRes.reply;
      this.emitVoice({
        type: 'wake_action',
        text: rawText,
        action: this.lastAction,
        output: this.lastOutput,
        timestamp: new Date().toISOString(),
      });
      return { action: this.lastAction, output: this.lastOutput };
    }

    this.lastAction = `Processed: ${cleaned.slice(0, 48)}`;
    this.lastOutput = 'Command received.';
    this.emitVoice({ type: 'wake_action', text: rawText, action: this.lastAction, output: this.lastOutput, timestamp: new Date().toISOString() });
    return { action: this.lastAction, output: this.lastOutput };
  }
}
