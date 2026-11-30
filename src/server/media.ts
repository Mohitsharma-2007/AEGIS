import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MediaPlaybackState } from '../shared/types.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));

interface LyricsCacheEntry {
  syncedLyrics?: Array<{ timeSec: number; text: string }>;
  plainLyrics?: string;
  lyricsProvider?: string;
  thumbnailUrl?: string;
  relatedArt?: Array<{ title: string; artist: string; thumbnailUrl: string }>;
  fetchedAt: number;
}

interface SmtcPayload {
  available?: boolean;
  playing?: boolean;
  status?: string;
  sourceApp?: string;
  title?: string;
  artist?: string;
  album?: string;
  positionSec?: number;
  durationSec?: number;
  thumbnailUrl?: string;
}

const lyricsCache = new Map<string, LyricsCacheEntry>();
const pendingLookups = new Set<string>();
let lastPlayback: MediaPlaybackState | null = null;
let lastPollAt = 0;

function resolveSmtcDaemonScript(): string | null {
  const candidates = [
    join(process.cwd(), 'scripts', 'smtc-daemon.ps1'),
    resolve(THIS_DIR, '..', '..', '..', 'scripts', 'smtc-daemon.ps1'),
    resolve(THIS_DIR, '..', '..', 'scripts', 'smtc-daemon.ps1'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

// Persistent low-latency PowerShell SMTC worker (<20ms controls & polling)
class SmtcDaemonClient {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private ready = false;
  private queue: Array<{ cmd: string; resolve: (line: string) => void; timer: NodeJS.Timeout }> = [];
  private active: { cmd: string; resolve: (line: string) => void; timer: NodeJS.Timeout } | null = null;

  private ensureStarted() {
    if (this.proc && !this.proc.killed) return;
    const script = resolveSmtcDaemonScript();
    if (!script) return;
    this.ready = false;
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    this.proc = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk;
      let nl = this.buffer.indexOf('\n');
      while (nl >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        nl = this.buffer.indexOf('\n');
        if (!line) continue;
        if (!this.ready && line.includes('"ready":true')) {
          this.ready = true;
          this.pump();
          continue;
        }
        if (this.active) {
          const cur = this.active;
          this.active = null;
          clearTimeout(cur.timer);
          cur.resolve(line);
          this.pump();
        }
      }
    });
    child.on('exit', () => {
      this.proc = null;
      this.ready = false;
      if (this.active) {
        clearTimeout(this.active.timer);
        this.active.resolve('{"available":false}');
        this.active = null;
      }
      while (this.queue.length) {
        const item = this.queue.shift()!;
        clearTimeout(item.timer);
        item.resolve('{"available":false}');
      }
    });
  }

  private pump() {
    if (!this.ready || this.active || !this.queue.length || !this.proc?.stdin.writable) return;
    const next = this.queue.shift()!;
    this.active = next;
    try {
      this.proc.stdin.write(`${next.cmd}\n`);
    } catch {
      this.active = null;
      clearTimeout(next.timer);
      next.resolve('{"available":false}');
    }
  }

  send(cmd: string, timeoutMs = 4000): Promise<string> {
    this.ensureStarted();
    if (!this.proc) return Promise.resolve('{"available":false}');
    return new Promise((resolvePromise) => {
      const entry = {
        cmd,
        resolve: resolvePromise,
        timer: setTimeout(() => {
          if (this.active === entry) {
            this.active = null;
            this.pump();
          } else {
            const idx = this.queue.indexOf(entry);
            if (idx >= 0) this.queue.splice(idx, 1);
          }
          resolvePromise('{"available":false}');
        }, timeoutMs),
      };
      this.queue.push(entry);
      this.pump();
    });
  }
}

const smtcDaemon = new SmtcDaemonClient();

export function parseLrc(lrc: string): Array<{ timeSec: number; text: string }> {
  const lines: Array<{ timeSec: number; text: string }> = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const m = raw.match(/^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
    if (!m) continue;
    const min = Number(m[1]);
    const sec = Number(m[2]);
    const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
    const text = m[4].trim();
    if (text) lines.push({ timeSec: Number((min * 60 + sec + frac).toFixed(2)), text });
  }
  return lines;
}

function cleanTrackString(raw: string): string {
  return raw
    .replace(/\s*\((?:feat\.?|ft\.?|with|prod\.?|official|remix|remastered|from\s+).*?\)/gi, '')
    .replace(/\s*\[(?:feat\.?|ft\.?|official|audio|video).*?\]/gi, '')
    .replace(/\s*-\s*(?:Single|EP|Remix|Acoustic|Live|Radio Edit).*$/i, '')
    .trim();
}

function primaryArtist(artist: string): string {
  return artist.split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim() || artist.trim();
}

function normalizeMatchText(raw: string): string {
  return cleanTrackString(raw)
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .trim();
}

function isStrictTitleMatch(candidateTitle: string | undefined, expectedTitle: string): boolean {
  const cand = normalizeMatchText(candidateTitle || '');
  const exp = normalizeMatchText(expectedTitle);
  if (!cand || !exp) return false;
  if (cand === exp) return true;
  // Allow minor subtitle suffix like "main hoon na" vs "main hoon na title song",
  // but REJECT totally different songs from the same movie like "tumse milke dil ka hai jo haal"!
  const expTokens = exp.split(/\s+/).filter((t) => t.length >= 2);
  const candTokens = cand.split(/\s+/).filter((t) => t.length >= 2);
  if (expTokens.length === 0 || candTokens.length === 0) return false;
  const overlap = expTokens.filter((t) => candTokens.includes(t)).length;
  const expCoverage = overlap / expTokens.length;
  const candCoverage = overlap / candTokens.length;
  return expCoverage >= 0.85 && candCoverage >= 0.55;
}

function hydrateLyricsAndArtAsync(title: string, artist: string, album = '', durationSec = 0) {
  const key = `${artist.toLowerCase()}::${title.toLowerCase()}`;
  const cached = lyricsCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < 30 * 60 * 1000) return;
  if (pendingLookups.has(key)) return;
  pendingLookups.add(key);

  const cleanTitle = cleanTrackString(title);
  const mainArtist = primaryArtist(artist);

  void (async () => {
    const entry: LyricsCacheEntry = { fetchedAt: Date.now() };
    const headers = { 'User-Agent': 'AgesDesktop/1.0 (https://github.com/Mohitsharma-2007)' };

    // Provider 1: LRCLIB exact match WITHOUT compilation album_name first (avoids 404 on compilation albums)
    try {
      const exactParams = new URLSearchParams({ track_name: cleanTitle, artist_name: mainArtist });
      if (durationSec > 20) exactParams.set('duration', String(Math.round(durationSec)));
      const res = await fetch(`https://lrclib.net/api/get?${exactParams.toString()}`, {
        headers,
        signal: AbortSignal.timeout(3500),
      });
      if (res.ok) {
        const data = (await res.json()) as { trackName?: string; syncedLyrics?: string; plainLyrics?: string };
        if (isStrictTitleMatch(data.trackName || cleanTitle, cleanTitle)) {
          if (data.syncedLyrics) {
            entry.syncedLyrics = parseLrc(data.syncedLyrics);
            entry.lyricsProvider = 'LRCLIB';
          }
          if (data.plainLyrics) {
            entry.plainLyrics = data.plainLyrics;
            entry.lyricsProvider = entry.lyricsProvider || 'LRCLIB';
          }
        }
      }
      if (!entry.syncedLyrics && !entry.plainLyrics) {
        // Strict search by track_name + artist_name (prevents matching a different song from the same movie!)
        const q = new URLSearchParams({ track_name: cleanTitle, artist_name: mainArtist });
        const searchRes = await fetch(`https://lrclib.net/api/search?${q.toString()}`, {
          headers,
          signal: AbortSignal.timeout(3500),
        });
        if (searchRes.ok) {
          const list = (await searchRes.json()) as Array<{
            trackName?: string;
            artistName?: string;
            duration?: number;
            syncedLyrics?: string;
            plainLyrics?: string;
          }>;
          const strictCandidates = list.filter((item) => isStrictTitleMatch(item.trackName, cleanTitle));
          const scored = strictCandidates.sort((a, b) => {
            const aSynced = a.syncedLyrics ? 10 : 0;
            const bSynced = b.syncedLyrics ? 10 : 0;
            const aDurDiff = durationSec > 20 && a.duration ? Math.abs(a.duration - durationSec) : 0;
            const bDurDiff = durationSec > 20 && b.duration ? Math.abs(b.duration - durationSec) : 0;
            const aArtist = (a.artistName || '').toLowerCase().includes(mainArtist.toLowerCase()) ? 4 : 0;
            const bArtist = (b.artistName || '').toLowerCase().includes(mainArtist.toLowerCase()) ? 4 : 0;
            return bSynced + bArtist - bDurDiff * 0.08 - (aSynced + aArtist - aDurDiff * 0.08);
          });
          const best = scored[0];
          if (best?.syncedLyrics) {
            entry.syncedLyrics = parseLrc(best.syncedLyrics);
            entry.lyricsProvider = 'LRCLIB';
          }
          if (best?.plainLyrics) {
            entry.plainLyrics = best.plainLyrics;
            entry.lyricsProvider = entry.lyricsProvider || 'LRCLIB';
          }
        }
      }
    } catch {}

    // Provider 2: Lyrics.ovh (exact artist + title)
    if (!entry.syncedLyrics && !entry.plainLyrics) {
      try {
        const ovhRes = await fetch(
          `https://api.lyrics.ovh/v1/${encodeURIComponent(mainArtist)}/${encodeURIComponent(cleanTitle)}`,
          { signal: AbortSignal.timeout(4000) },
        );
        if (ovhRes.ok) {
          const data = (await ovhRes.json()) as { lyrics?: string };
          if (data.lyrics?.trim()) {
            entry.plainLyrics = data.lyrics.trim();
            entry.lyricsProvider = 'Lyrics.ovh';
          }
        }
      } catch {}
    }

    // Provider 3: Lyrist (Genius / Musixmatch aggregator)
    if (!entry.syncedLyrics && !entry.plainLyrics) {
      try {
        const lyrRes = await fetch(
          `https://lyrist.vercel.app/api/${encodeURIComponent(cleanTitle)}/${encodeURIComponent(mainArtist)}`,
          { signal: AbortSignal.timeout(4500) },
        );
        if (lyrRes.ok) {
          const data = (await lyrRes.json()) as { title?: string; lyrics?: string; image?: string };
          if (data.lyrics?.trim() && (!data.title || isStrictTitleMatch(data.title, cleanTitle))) {
            entry.plainLyrics = data.lyrics.trim();
            entry.lyricsProvider = 'Lyrist';
          }
          if (data.image && !entry.thumbnailUrl) entry.thumbnailUrl = data.image;
        }
      } catch {}
    }

    // Provider 4: NetEase Cloud Music fallback with strict track-name verification
    if (!entry.syncedLyrics && !entry.plainLyrics) {
      try {
        const neRes = await fetch(
          `https://music.163.com/api/search/get/web?s=${encodeURIComponent(`${cleanTitle} ${mainArtist}`)}&type=1&limit=5`,
          { headers, signal: AbortSignal.timeout(3500) },
        );
        if (neRes.ok) {
          const neJson = (await neRes.json()) as { result?: { songs?: Array<{ id?: number; name?: string }> } };
          const matchedSong = (neJson.result?.songs || []).find((s) => isStrictTitleMatch(s.name, cleanTitle));
          if (matchedSong?.id) {
            const lrcRes = await fetch(`https://music.163.com/api/song/lyric?id=${matchedSong.id}&lv=1`, {
              headers,
              signal: AbortSignal.timeout(3500),
            });
            if (lrcRes.ok) {
              const lrcJson = (await lrcRes.json()) as { lrc?: { lyric?: string } };
              const rawLrc = lrcJson.lrc?.lyric || '';
              const parsed = parseLrc(rawLrc);
              if (parsed.length) {
                entry.syncedLyrics = parsed;
                entry.lyricsProvider = 'NetEase';
              } else if (rawLrc.trim()) {
                entry.plainLyrics = rawLrc.trim();
                entry.lyricsProvider = 'NetEase';
              }
            }
          }
        }
      } catch {}
    }

    // High-res 600x600 album art + 4 DISTINCT related tracks by the same artist (so Cover-Flow NEVER repeats the same thumbnail!)
    try {
      const qTrack = encodeURIComponent(`${mainArtist} ${cleanTitle}`.trim());
      const artRes = await fetch(`https://itunes.apple.com/search?term=${qTrack}&entity=song&limit=6`, {
        signal: AbortSignal.timeout(3500),
      });
      if (artRes.ok) {
        const artData = (await artRes.json()) as {
          results?: Array<{ trackName?: string; artistName?: string; artworkUrl100?: string; collectionId?: number }>;
        };
        const rows = artData.results || [];
        const exactArt = rows.find((r) => isStrictTitleMatch(r.trackName, cleanTitle)) || rows[0];
        if (!entry.thumbnailUrl && exactArt?.artworkUrl100) {
          entry.thumbnailUrl = exactArt.artworkUrl100.replace('100x100bb', '600x600bb');
        }
      }

      if (mainArtist && mainArtist.toLowerCase() !== 'spotify') {
        const qArtist = encodeURIComponent(mainArtist);
        const relRes = await fetch(`https://itunes.apple.com/search?term=${qArtist}&entity=song&limit=18`, {
          signal: AbortSignal.timeout(3500),
        });
        if (relRes.ok) {
          const relData = (await relRes.json()) as {
            results?: Array<{ trackName?: string; artistName?: string; artworkUrl100?: string; collectionId?: number }>;
          };
          const seenUrls = new Set<string>(entry.thumbnailUrl ? [entry.thumbnailUrl] : []);
          const seenCols = new Set<number>();
          const distinct: Array<{ title: string; artist: string; thumbnailUrl: string }> = [];
          for (const r of relData.results || []) {
            if (!r.artworkUrl100 || !r.trackName) continue;
            if (isStrictTitleMatch(r.trackName, cleanTitle)) continue;
            const hiUrl = r.artworkUrl100.replace('100x100bb', '400x400bb');
            if (seenUrls.has(hiUrl)) continue;
            if (r.collectionId && seenCols.has(r.collectionId)) continue;
            seenUrls.add(hiUrl);
            if (r.collectionId) seenCols.add(r.collectionId);
            distinct.push({
              title: r.trackName,
              artist: r.artistName || mainArtist,
              thumbnailUrl: hiUrl,
            });
            if (distinct.length >= 4) break;
          }
          entry.relatedArt = distinct;
        }
      }
    } catch {}

    lyricsCache.set(key, entry);
    if (lastPlayback && lastPlayback.title === title && lastPlayback.artist === artist) {
      lastPlayback = {
        ...lastPlayback,
        thumbnailUrl: lastPlayback.thumbnailUrl || entry.thumbnailUrl,
        relatedArt: entry.relatedArt,
        syncedLyrics: entry.syncedLyrics,
        plainLyrics: entry.plainLyrics,
      };
    }
    pendingLookups.delete(key);
  })();
}

export async function controlLocalMedia(
  action: 'play' | 'pause' | 'play_pause' | 'next' | 'previous' | 'volume_up' | 'volume_down' | 'mute',
  targetApp?: string,
): Promise<{ ok: boolean; action: string }> {
  const cmd = targetApp ? `${action}:${targetApp}` : action;
  const raw = await smtcDaemon.send(cmd, 2500);
  if (action === 'play_pause' && lastPlayback) {
    lastPlayback = { ...lastPlayback, playing: !lastPlayback.playing, updatedAt: new Date().toISOString() };
  }
  try {
    const parsed = JSON.parse(raw) as { ok?: boolean };
    return { ok: Boolean(parsed.ok), action };
  } catch {
    return { ok: true, action };
  }
}

export async function getLocalSpotifyPlayback(force = false): Promise<MediaPlaybackState> {
  const now = Date.now();
  if (!force && lastPlayback && now - lastPollAt < 2000) {
    if (lastPlayback.playing) {
      const delta = (now - new Date(lastPlayback.updatedAt).getTime()) / 1000;
      return {
        ...lastPlayback,
        positionSec: Math.min(lastPlayback.durationSec || 240, lastPlayback.positionSec + Math.max(0, delta)),
      };
    }
    return lastPlayback;
  }

  lastPollAt = now;

  try {
    const raw = await smtcDaemon.send('poll', 3500);
    const parsed = JSON.parse(raw || '{"available":false}') as SmtcPayload;

    if (parsed.available && parsed.title) {
      const title = parsed.title.trim();
      const rawSource = (parsed.sourceApp || '').trim();
      const isInternalAgesAudio =
        /(?:127\.0\.0\.1|localhost|notch\.html|overlay\.html|screen-glow\.html)/i.test(title) ||
        /^(?:exe|electron|ages|aegis)$/i.test(rawSource);
      if (isInternalAgesAudio) {
        const idle: MediaPlaybackState = {
          playing: false,
          sourceApp: 'Idle',
          title: 'No music playing',
          artist: 'Play a song on Spotify or Chrome',
          album: '',
          positionSec: 0,
          durationSec: 0,
          updatedAt: new Date().toISOString(),
        };
        lastPlayback = idle;
        return idle;
      }
      const artist = (parsed.artist || parsed.sourceApp || 'Spotify').trim();
      const album = (parsed.album || '').trim();
      const key = `${artist.toLowerCase()}::${title.toLowerCase()}`;
      const cached = lyricsCache.get(key);
      hydrateLyricsAndArtAsync(title, artist, album, Number(parsed.durationSec || 0));

      const next: MediaPlaybackState = {
        playing: Boolean(parsed.playing),
        sourceApp: parsed.sourceApp || 'Spotify',
        title,
        artist,
        album,
        thumbnailUrl: parsed.thumbnailUrl || cached?.thumbnailUrl,
        relatedArt: cached?.relatedArt,
        positionSec: Number(parsed.positionSec || 0),
        durationSec: Number(parsed.durationSec || 0),
        syncedLyrics: cached?.syncedLyrics,
        plainLyrics: cached?.plainLyrics,
        updatedAt: new Date().toISOString(),
      };
      lastPlayback = next;
      return next;
    }

    const idle: MediaPlaybackState = {
      playing: false,
      sourceApp: 'Idle',
      title: 'No music playing',
      artist: 'Play a song on Spotify or Chrome',
      album: '',
      positionSec: 0,
      durationSec: 0,
      updatedAt: new Date().toISOString(),
    };
    lastPlayback = idle;
    return idle;
  } catch {
    return (
      lastPlayback || {
        playing: false,
        sourceApp: 'Idle',
        title: 'No music playing',
        artist: 'Play a song on Spotify or Chrome',
        album: '',
        positionSec: 0,
        durationSec: 0,
        updatedAt: new Date().toISOString(),
      }
    );
  }
}
