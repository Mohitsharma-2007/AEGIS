import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runCloudVisionOrJson } from './providers.js';

export interface DictionaryEntry {
  word: string;
  replacement: string;
  count: number;
  updatedAt: string;
}

const DICT_PATH = join(process.cwd(), 'data', 'voice-dictionary.json');

const DEFAULT_DICT: DictionaryEntry[] = [
  { word: 'ruppess', replacement: 'rupees', count: 1, updatedAt: new Date().toISOString() },
  { word: 'rupes', replacement: 'rupees', count: 1, updatedAt: new Date().toISOString() },
];

const AEGIS_ALIAS_RE = /\b(?:ejis|ejiz|e-jis|ajis|agis|egis|ages|edges)\b|एजेस|एजिस|एजस|इजेस/gi;
const CLICKY_ALIAS_RE = /\b(?:hey\s+click[iey]*|a\s+clicky|heck\s*ki)\b|हे\s*क्रिकी|हे\s*क्लिकी|हैक\s*की/gi;
const AEGIS_LEADING_AIS_RE =
  /^\s*a\s+is\s+(?:to\s+)?(?=(?:stop|abort|cancel|open|close|play|pause|resume|search|show|hide|minimize|maximize|explain|draw|annotate|check|find|run|start|tell|read|send|write|scroll|click|type|mute|unmute|switch|list|go|wait|dismiss|disappear|turn|activate|disable|enable|set|create|delete|help|see|look|watch|skip|next|previous|volume|flush|tile|spawn|add)\b)/i;

/**
 * Post-STT normalizer mapping common phonetic variants of "Aegis" and leading "A is (to) <verb>" -> "Aegis".
 */
export function normalizeAegisTranscript(input: string): string {
  if (!input) return '';
  let out = input.replace(AEGIS_ALIAS_RE, 'Aegis');
  out = out.replace(CLICKY_ALIAS_RE, 'Hey Clicky');
  out = out.replace(AEGIS_LEADING_AIS_RE, 'Aegis ');
  return out.replace(/\s{2,}/g, ' ').trim();
}

function loadDictionaryFile(): DictionaryEntry[] {
  try {
    if (!existsSync(DICT_PATH)) {
      mkdirSync(dirname(DICT_PATH), { recursive: true });
      writeFileSync(DICT_PATH, JSON.stringify(DEFAULT_DICT, null, 2), 'utf8');
      return [...DEFAULT_DICT];
    }
    const parsed = JSON.parse(readFileSync(DICT_PATH, 'utf8'));
    return Array.isArray(parsed) ? parsed : [...DEFAULT_DICT];
  } catch {
    return [...DEFAULT_DICT];
  }
}

function saveDictionaryFile(entries: DictionaryEntry[]): void {
  try {
    mkdirSync(dirname(DICT_PATH), { recursive: true });
    writeFileSync(DICT_PATH, JSON.stringify(entries.slice(0, 300), null, 2), 'utf8');
  } catch {}
}

export function listDictionary(): DictionaryEntry[] {
  return loadDictionaryFile().sort((a, b) => b.count - a.count);
}

export function upsertDictionaryWord(word: string, replacement: string): DictionaryEntry[] {
  const cleanWord = word.trim().toLowerCase();
  const cleanRep = replacement.trim();
  if (!cleanWord || !cleanRep) return loadDictionaryFile();
  const list = loadDictionaryFile();
  const existing = list.find((e) => e.word.toLowerCase() === cleanWord);
  if (existing) {
    existing.replacement = cleanRep;
    existing.count += 1;
    existing.updatedAt = new Date().toISOString();
  } else {
    list.push({ word: cleanWord, replacement: cleanRep, count: 1, updatedAt: new Date().toISOString() });
  }
  saveDictionaryFile(list);
  return list;
}

export function deleteDictionaryWord(word: string): DictionaryEntry[] {
  const cleanWord = word.trim().toLowerCase();
  const next = loadDictionaryFile().filter((e) => e.word.toLowerCase() !== cleanWord);
  saveDictionaryFile(next);
  return next;
}

const DIGIT_WORDS: Record<string, string> = {
  zero: '0',
  oh: '0',
  one: '1',
  two: '2',
  to: '2',
  too: '2',
  three: '3',
  four: '4',
  for: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  '0': '0',
  '1': '1',
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  '6': '6',
  '7': '7',
  '8': '8',
  '9': '9',
};

/**
 * Converts spoken repeat-digit patterns:
 * - "double two double five" -> "2255"
 * - "double 5" -> "55"
 * - "triple zero" -> "000"
 * - "single nine" -> "9"
 */
export function normalizeSpokenNumbers(input: string): string {
  let out = input;

  // Replace "double <digit>", "triple <digit>", "quadruple <digit>"
  out = out.replace(
    /\b(single|double|triple|quadruple)\s+(zero|oh|one|two|three|four|five|six|seven|eight|nine|[0-9])\b/gi,
    (_m, multRaw: string, digitRaw: string) => {
      const mult = multRaw.toLowerCase();
      const d = DIGIT_WORDS[digitRaw.toLowerCase()] ?? digitRaw;
      const count = mult === 'single' ? 1 : mult === 'double' ? 2 : mult === 'triple' ? 3 : 4;
      return d.repeat(count);
    },
  );

  // Merge adjacent digit clusters produced by chained "double two double five" -> "2255"
  out = out.replace(/\b(\d{2,4})\s+(\d{2,4})\b/g, '$1$2');
  // Run once more for 3+ chained groups like "double 2 double 5 double 9"
  out = out.replace(/\b(\d{2,6})\s+(\d{2,4})\b/g, '$1$2');

  return out;
}

/**
 * Removes hesitation/filler words ("um", "umm", "uh", "uhh", "aahh", "ah", "er", "erm", "hmm").
 */
export function stripFillerWords(input: string): string {
  return input
    .replace(/\b(u+m+|u+h+|a+h+|e+r+m*|h+m+m*)\b[,.!?]*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Deterministic spoken self-correction resolver:
 * Examples:
 * - "I want 100 rupees no no 500 rupees" -> "I want 500 rupees"
 * - "send 200 wait no 500" -> "send 500"
 * - "open chrome no no spotify" -> "open spotify"
 * - "schedule at 5 pm I mean 7 pm" -> "schedule at 7 pm"
 */
export function applySelfCorrections(input: string): { text: string; corrected: boolean } {
  let out = input;
  let corrected = false;

  // Case 1: Number + optional unit self-correction: "100 rupees no no 500 rupees" -> "500 rupees"
  const numUnitRe =
    /(\b\d+(?:[.,]\d+)?(?:\s*(?:rupees?|rs\.?|inr|dollars?|usd|euros?|pm|am|minutes?|mins?|hours?|hrs?|days?|percent|%|kg|km|gb|mb))?)\s*,?\s*\b(?:no\s+no|no\s+wait|wait\s+no|sorry\s+no|actually\s+no|not\s+that|i\s+mean|actually)\b\s*,?\s*(\d+(?:[.,]\d+)?(?:\s*(?:rupees?|rs\.?|inr|dollars?|usd|euros?|pm|am|minutes?|mins?|hours?|hrs?|days?|percent|%|kg|km|gb|mb))?)/gi;
  out = out.replace(numUnitRe, (_m, _oldVal, newVal: string) => {
    corrected = true;
    return newVal.trim();
  });

  // Case 2: Word/phrase self-correction: "open chrome no no spotify" -> "open spotify"
  const phraseRe =
    /(\b[a-z0-9]+(?:\s+[a-z0-9]+)?)\s*,?\s*\b(?:no\s+no|wait\s+no|no\s+wait|i\s+mean|sorry)\b\s*,?\s*([a-z0-9]+(?:\s+[a-z0-9]+)?)/gi;
  out = out.replace(phraseRe, (_m, _oldPhrase, newPhrase: string) => {
    corrected = true;
    return newPhrase.trim();
  });

  return { text: out.replace(/\s{2,}/g, ' ').trim(), corrected };
}

/**
 * Applies saved Personal Dictionary replacements and auto-tracks frequently repeated custom words.
 */
export function applyPersonalDictionary(input: string): { text: string; applied: string[] } {
  const dict = loadDictionaryFile();
  let out = input;
  const applied: string[] = [];

  for (const entry of dict) {
    if (entry.word.toLowerCase() === 'aegis' && entry.replacement.toLowerCase() === 'ages') continue;
    const escaped = entry.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'gi');
    if (re.test(out)) {
      out = out.replace(re, entry.replacement);
      entry.count += 1;
      entry.updatedAt = new Date().toISOString();
      applied.push(`${entry.word}→${entry.replacement}`);
    }
  }

  if (applied.length > 0) {
    saveDictionaryFile(dict);
  }
  return { text: out, applied };
}

function basicFormatSentence(input: string): string {
  let s = input.replace(/\s+([,.!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  if (!s) return '';
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (!/[.!?]$/.test(s) && s.split(/\s+/).length >= 3) {
    s += '.';
  }
  return s;
}

/**
 * Full real-time speech cleanup pipeline:
 * 1) Remove fillers ("um", "uh", "aahh")
 * 2) Smart numbers ("double two double five" -> "2255")
 * 3) Self-corrections ("100 rupees no no 500 rupees" -> "500 rupees")
 * 4) Personal dictionary replacements
 * 5) Optional fast Mercury 3 grammar & formatting polish (for multi-word utterances)
 */
export async function cleanAndFormatTranscript(
  rawText: string,
  opts?: { useLlmGrammar?: boolean },
): Promise<{
  rawText: string;
  text: string;
  appliedDictionary: string[];
  selfCorrected: boolean;
}> {
  let step = stripFillerWords(rawText);
  step = normalizeSpokenNumbers(step);
  const sc = applySelfCorrections(step);
  step = sc.text;
  const dictRes = applyPersonalDictionary(step);
  step = normalizeAegisTranscript(dictRes.text);

  // Fast Mercury 3 grammar + self-correction polish for longer sentences (skipped in tests or very short commands)
  const wordCount = step.split(/\s+/).filter(Boolean).length;
  if (opts?.useLlmGrammar !== false && wordCount >= 5) {
    try {
      const llm = await runCloudVisionOrJson({
        systemPrompt: `You are a real-time speech-to-text autocorrect & grammar engine.
Rules:
1. Remove any remaining filler words (um, uh, aahh, like).
2. Resolve any spoken self-corrections (e.g. "I want 100 rupees no no 500 rupees" -> "I want 500 rupees.").
3. Format numbers cleanly (e.g. "double two double five" -> "2255").
4. Fix grammar, spelling, capitalization, and punctuation while keeping the user's exact meaning and tone.
5. Return ONLY JSON: { "text": "cleaned sentence", "corrections": [{"from": "wrong", "to": "right"}] }`,
        userPrompt: step,
        jsonMode: true,
      });
      if (llm.live && llm.text) {
        const parsed = JSON.parse(llm.text) as { text?: string; corrections?: Array<{ from?: string; to?: string }> };
        if (parsed.text && parsed.text.trim()) {
          step = parsed.text.trim();
          if (Array.isArray(parsed.corrections)) {
            for (const c of parsed.corrections.slice(0, 4)) {
              if (c.from && c.to && c.from.toLowerCase() !== c.to.toLowerCase() && c.from.length >= 3 && !c.from.includes(' ')) {
                upsertDictionaryWord(c.from, c.to);
              }
            }
          }
          return {
            rawText,
            text: step,
            appliedDictionary: dictRes.applied,
            selfCorrected: sc.corrected,
          };
        }
      }
    } catch {}
  }

  return {
    rawText,
    text: basicFormatSentence(step),
    appliedDictionary: dictRes.applied,
    selfCorrected: sc.corrected,
  };
}
