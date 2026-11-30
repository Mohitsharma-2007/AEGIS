import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Camera,
  CameraOff,
  Loader2,
  LogIn,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  Radio,
  Send,
  Users,
} from 'lucide-react';
import { apiGet, apiPost } from '../../../src/renderer/lib/api.js';

/* ------------------------------------------------------------------ *
 * Aegis Meeting — the Aegis bot's room console. Talks to the local
 * server's /api/meeting/* bridge (chrome profile, extension, guest).
 * ------------------------------------------------------------------ */

type MeetingPhase = 'idle' | 'signing_in' | 'joining' | 'knocking_or_lobby' | 'in_meeting' | 'blocked_or_signin' | 'error';

interface CaptionEntry {
  id: string;
  speaker: string;
  text: string;
  timestamp: string;
}
interface Participant {
  name: string;
  speaking: boolean;
  isSelf: boolean;
}
interface MeetingProfile {
  signedIn: boolean;
  email: string;
  fullName: string;
  pictureUrl?: string;
  extensionOnline: boolean;
}
interface MeetingSession {
  active: boolean;
  phase: MeetingPhase;
  platform: string;
  url: string;
  botName: string;
  detail: string;
  screenshotDataUrl?: string;
  captionsOn: boolean;
  micMuted: boolean;
  cameraOff: boolean;
  avatarState: string;
  participants: Participant[];
  captions: CaptionEntry[];
}
interface MeetingBot {
  botId: string;
  botName: string;
  mode?: string;
  active?: boolean;
}

const PHASE_LABEL: Record<MeetingPhase, string> = {
  idle: 'Idle',
  signing_in: 'Signing in',
  joining: 'Joining',
  knocking_or_lobby: 'In lobby',
  in_meeting: 'In meeting',
  blocked_or_signin: 'Blocked · sign in',
  error: 'Error',
};

function detectPlatform(url: string): string {
  if (/meet\.google\.com/i.test(url)) return 'google-meet';
  if (/zoom\.us/i.test(url)) return 'zoom';
  if (/teams\.microsoft\.com/i.test(url)) return 'teams';
  return 'generic';
}

export const AegisMeeting: React.FC = () => {
  const [session, setSession] = useState<MeetingSession | null>(null);
  const [profile, setProfile] = useState<MeetingProfile | null>(null);
  const [bots, setBots] = useState<MeetingBot[]>([]);
  const [joinUrl, setJoinUrl] = useState('');
  const [botName, setBotName] = useState('Aegis');
  const [mode, setMode] = useState<'chrome_profile' | 'extension' | 'external_guest' | 'cloud_bot'>('external_guest');
  const [chat, setChat] = useState('');
  const [speak, setSpeak] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const pollRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await apiGet<{ session?: MeetingSession; profile?: MeetingProfile; bots?: MeetingBot[] }>('/api/meeting/status');
      if (res.session) setSession(res.session);
      if (res.profile) setProfile(res.profile);
      if (Array.isArray(res.bots)) setBots(res.bots);
    } catch {
      /* server offline — keep last known state */
    }
  }, []);

  useEffect(() => {
    void refresh();
    pollRef.current = window.setInterval(() => void refresh(), 2500);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [refresh]);

  const call = useCallback(
    async (path: string, body?: unknown, okMsg?: string) => {
      setBusy(true);
      try {
        await apiPost(path, body);
        if (okMsg) setNote(okMsg);
        await refresh();
      } catch (err) {
        setNote(err instanceof Error ? err.message : 'Request failed');
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  const join = useCallback(async () => {
    if (!joinUrl.trim()) {
      setNote('Paste a meeting link to join.');
      return;
    }
    await call('/api/meeting/join', { url: joinUrl.trim(), platform: detectPlatform(joinUrl), botName: botName.trim() || 'Aegis', mode }, 'Join requested');
  }, [botName, call, joinUrl, mode]);

  const presentFrame = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const video = document.createElement('video');
      video.srcObject = stream;
      await video.play();
      await new Promise((r) => setTimeout(r, 260));
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 1280;
      canvas.height = video.videoHeight || 720;
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
      stream.getTracks().forEach((t) => t.stop());
      await call('/api/meeting/present-frame', { dataUrl: canvas.toDataURL('image/png'), title: 'Aegis share', startShare: true }, 'Frame shared');
    } catch {
      setNote('Screen share cancelled.');
    }
  }, [call]);

  const active = Boolean(session?.active);
  const phase = session?.phase || 'idle';
  const captions = useMemo(() => (session?.captions || []).slice(-40), [session]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0e0e11] text-[#ededef] select-none">
      <header className="h-11 shrink-0 px-3.5 flex items-center justify-between border-b border-white/[0.07]">
        <div className="flex items-center gap-2.5 min-w-0">
          <CalendarClock className="w-4 h-4 text-[#d96b52] shrink-0" />
          <span className="text-[13px] font-semibold">Aegis Meeting</span>
          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] border ${
            active ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-300' : 'bg-white/[0.05] border-white/[0.1] text-[#9898a1]'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-emerald-400 animate-pulse' : 'bg-[#52525b]'}`} />
            {PHASE_LABEL[phase]}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11.5px] text-[#9898a1] min-w-0">
          {profile?.signedIn ? (
            <span className="truncate max-w-[220px]">{profile.fullName || profile.email || 'Signed in'}</span>
          ) : (
            <span>Profile not signed in</span>
          )}
          {profile?.extensionOnline && (
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <Radio className="w-3 h-3" /> Extension
            </span>
          )}
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* Left: join + profile + bots */}
        <aside className="w-[340px] shrink-0 border-r border-white/[0.07] p-3.5 space-y-4 overflow-y-auto">
          <section className="space-y-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#8c8c96]">Join a room</h2>
            <input
              value={joinUrl}
              onChange={(e) => setJoinUrl(e.target.value)}
              placeholder="Paste Meet / Zoom / Teams link…"
              className="w-full h-9 px-3 rounded-lg bg-[#141418] border border-white/[0.09] text-[12px] text-[#f4f4f6] placeholder:text-[#5c5c66] focus:outline-none focus:border-[#d96b52]/55"
            />
            <div className="flex gap-2">
              <input
                value={botName}
                onChange={(e) => setBotName(e.target.value)}
                placeholder="Bot name"
                className="flex-1 h-9 px-3 rounded-lg bg-[#141418] border border-white/[0.09] text-[12px]"
              />
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as typeof mode)}
                className="h-9 px-2 rounded-lg bg-[#141418] border border-white/[0.09] text-[11.5px] text-[#c4c4ce]"
                title="Join mode"
              >
                <option value="external_guest">Guest</option>
                <option value="chrome_profile">Chrome profile</option>
                <option value="extension">Extension</option>
                <option value="cloud_bot">Cloud bot</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => void join()}
              disabled={busy}
              className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white text-[12px] font-medium disabled:opacity-40"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogIn className="w-3.5 h-3.5" />}
              Send Aegis to meeting
            </button>
          </section>

          <section className="space-y-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#8c8c96]">Browser profile</h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void call('/api/meeting/signin-profile', { pendingJoinUrl: joinUrl.trim() || undefined, botName }, 'Sign-in window opened')}
                className="flex-1 h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11.5px]"
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => void call('/api/meeting/signout-profile', {}, 'Signed out')}
                className="flex-1 h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11.5px]"
              >
                Sign out
              </button>
            </div>
          </section>

          <section className="space-y-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#8c8c96]">
              Active bots {bots.length > 0 && <span className="text-[#64646d]">({bots.length})</span>}
            </h2>
            {bots.length === 0 ? (
              <p className="text-[11.5px] text-[#7c7c85]">No Aegis bots in a room right now.</p>
            ) : (
              <div className="space-y-1.5">
                {bots.map((b) => (
                  <div key={b.botId} className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#131317] border border-white/[0.06]">
                    <div className="min-w-0">
                      <div className="text-[12px] font-medium truncate">{b.botName || b.botId}</div>
                      <div className="text-[10.5px] text-[#7c7c85] font-mono">{b.mode || b.botId}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void call('/api/meeting/leave-bot', { botId: b.botId }, 'Bot left')}
                      className="p-1.5 rounded-md text-[#9898a1] hover:text-[#d96b52] hover:bg-white/[0.06]"
                      title="Leave"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {note && <p className="text-[11px] text-[#d96b52]">{note}</p>}
        </aside>

        {/* Center: room view */}
        <main className="flex-1 min-w-0 flex flex-col">
          <div className="flex-1 min-h-0 bg-[#0a0a0c] flex items-center justify-center overflow-hidden">
            {session?.screenshotDataUrl ? (
              <img src={session.screenshotDataUrl} alt="Meeting view" className="max-w-full max-h-full object-contain" />
            ) : (
              <div className="text-center space-y-2">
                <Users className="w-8 h-8 text-[#3f3f46] mx-auto" />
                <p className="text-[12.5px] text-[#9898a1]">{active ? session?.detail || 'Aegis is in the room.' : 'No active meeting. Send Aegis in from the left.'}</p>
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="h-12 shrink-0 px-3 flex items-center gap-2 border-t border-white/[0.07]">
            <button
              type="button"
              disabled={!active}
              onClick={() => void call('/api/meeting/mic', { muted: !session?.micMuted })}
              className={`h-8 px-3 inline-flex items-center gap-1.5 rounded-lg text-[11.5px] disabled:opacity-40 ${
                session?.micMuted ? 'bg-white/[0.06]' : 'bg-emerald-500/20 text-emerald-200'
              }`}
              title="Toggle Aegis mic"
            >
              {session?.micMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              <span>Mic</span>
            </button>
            <button
              type="button"
              disabled={!active}
              onClick={() => void call('/api/meeting/camera', { off: !session?.cameraOff })}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11.5px] disabled:opacity-40"
              title="Toggle Aegis camera"
            >
              {session?.cameraOff ? <CameraOff className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
              <span>Camera</span>
            </button>
            <button
              type="button"
              disabled={!active}
              onClick={() => void presentFrame()}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-[11.5px] disabled:opacity-40"
              title="Share a screen frame"
            >
              <MonitorUp className="w-3.5 h-3.5" />
              <span>Share frame</span>
            </button>
            <div className="flex-1" />
            {active && (
              <button
                type="button"
                onClick={() => void call('/api/meeting/leave', {}, 'Aegis left the meeting')}
                className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg bg-[#d96b52] hover:bg-[#e47c64] text-white text-[11.5px]"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Leave</span>
              </button>
            )}
          </div>
        </main>

        {/* Right: transcript + chat */}
        <aside className="w-[330px] shrink-0 border-l border-white/[0.07] flex flex-col">
          <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#8c8c96]">Live transcript</h2>
            <span className="text-[10.5px] text-[#64646d]">{captions.length} lines</span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
            {captions.length === 0 ? (
              <p className="text-[11.5px] text-[#7c7c85]">Captions appear here while Aegis listens in the meeting.</p>
            ) : (
              captions.map((c) => (
                <div key={c.id} className="text-[11.5px] leading-relaxed">
                  <span className="text-[#d96b52] font-medium">{c.speaker}</span>
                  <span className="text-[#e4e4e7]"> {c.text}</span>
                </div>
              ))
            )}
          </div>
          <div className="p-3 border-t border-white/[0.07] space-y-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!chat.trim()) return;
                void call('/api/meeting/chat', { message: chat.trim() }, 'Message sent');
                setChat('');
              }}
              className="flex items-center gap-1.5"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#64646d] shrink-0" />
              <input
                value={chat}
                onChange={(e) => setChat(e.target.value)}
                placeholder="Chat in meeting…"
                className="flex-1 h-8 px-2.5 rounded-lg bg-[#141418] border border-white/[0.08] text-[11.5px] focus:outline-none focus:border-[#d96b52]/55"
              />
              <button type="submit" disabled={!chat.trim()} className="p-1.5 rounded-lg bg-[#d96b52] text-white disabled:opacity-35">
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!speak.trim()) return;
                void call('/api/meeting/speak', { text: speak.trim() }, 'Aegis spoke');
                setSpeak('');
              }}
              className="flex items-center gap-1.5"
            >
              <Mic className="w-3.5 h-3.5 text-[#64646d] shrink-0" />
              <input
                value={speak}
                onChange={(e) => setSpeak(e.target.value)}
                placeholder="Say something as Aegis…"
                className="flex-1 h-8 px-2.5 rounded-lg bg-[#141418] border border-white/[0.08] text-[11.5px] focus:outline-none focus:border-[#d96b52]/55"
              />
              <button type="submit" disabled={!speak.trim()} className="p-1.5 rounded-lg bg-white/[0.08] text-[#ededef] disabled:opacity-35">
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </aside>
      </div>
    </div>
  );
};
