import { triggerHaptic, type HapticEvent } from './haptics.js';

export function playMascotEarcon(
  event: 'launch' | 'done' | 'needs-you' | 'question' | 'surprised' | 'open' | 'close' | 'send' | 'receive' | 'boot',
): void {
  const map: Record<string, HapticEvent> = {
    launch: 'launch',
    done: 'done',
    'needs-you': 'step',
    question: 'speak_start',
    surprised: 'wake',
    open: 'listen_start',
    close: 'listen_stop',
    send: 'send',
    receive: 'receive',
    boot: 'boot',
  };
  triggerHaptic(map[event] || 'tap');
}
