/**
 * Ages Visual Recoil Engine (Strictly Silent — Zero Web Audio / Oscillator / WAV Sounds)
 */

export type HapticEvent =
  | 'tap'
  | 'pop'
  | 'tab'
  | 'toggle'
  | 'open'
  | 'close'
  | 'wake'
  | 'listen_start'
  | 'listen_stop'
  | 'speak_start'
  | 'send'
  | 'receive'
  | 'success'
  | 'done'
  | 'error'
  | 'clear'
  | 'copy'
  | 'draw'
  | 'highlight'
  | 'step'
  | 'drop'
  | 'launch'
  | 'boot';

export type SoundTheme = 'warm' | 'crystal';

let activeTheme: SoundTheme = 'warm';
let muted = true;

const RECOIL_MAP: Record<HapticEvent, 'ages-haptic-tap' | 'ages-haptic-pop' | 'ages-haptic-shake' | undefined> = {
  tap: 'ages-haptic-tap',
  pop: 'ages-haptic-pop',
  tab: 'ages-haptic-tap',
  toggle: 'ages-haptic-pop',
  open: 'ages-haptic-pop',
  close: 'ages-haptic-tap',
  wake: 'ages-haptic-pop',
  listen_start: 'ages-haptic-pop',
  listen_stop: 'ages-haptic-tap',
  speak_start: 'ages-haptic-pop',
  send: 'ages-haptic-tap',
  receive: 'ages-haptic-pop',
  success: 'ages-haptic-pop',
  done: 'ages-haptic-pop',
  error: 'ages-haptic-shake',
  clear: 'ages-haptic-tap',
  copy: 'ages-haptic-tap',
  draw: 'ages-haptic-tap',
  highlight: 'ages-haptic-pop',
  step: 'ages-haptic-tap',
  drop: 'ages-haptic-pop',
  launch: 'ages-haptic-pop',
  boot: 'ages-haptic-pop',
};

export function setSoundTheme(theme: SoundTheme): void {
  activeTheme = theme;
}

export function getSoundTheme(): SoundTheme {
  return activeTheme;
}

export function setHapticsMuted(_nextMuted: boolean): void {
  muted = true;
}

export function isHapticsMuted(): boolean {
  return muted;
}

export function triggerHaptic(event: HapticEvent, targetEl?: HTMLElement | null): void {
  if (typeof window === 'undefined') return;
  const cls = RECOIL_MAP[event];
  if (targetEl && cls) {
    targetEl.classList.remove('ages-haptic-tap', 'ages-haptic-pop', 'ages-haptic-shake');
    void targetEl.offsetWidth;
    targetEl.classList.add(cls);
    window.setTimeout(() => {
      targetEl.classList.remove('ages-haptic-tap', 'ages-haptic-pop', 'ages-haptic-shake');
    }, 320);
  }
}
