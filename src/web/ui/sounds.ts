import { DEFAULT_SOUND_SETTINGS, SOUND_IDS, type SoundCue, type SoundId, type SoundSettings } from '../../shared/sound-catalog.js';
import { get } from './api.js';
import { onCue } from './realtime.js';
import { switchRow } from './switch-row.js';

/**
 * Sound cues (Cak Ed, 12 Nov 2026): a short sound when an order is completed (staff and the driver) and when a driver reward
 * arrives (the driver). The Owner picks the sound in Pengaturan; the sounds are synthesised here, so there is nothing to download.
 * Browsers only allow audio after a tap, so the audio context is prepared on the first touch of the screen.
 */
export const SOUND_LABELS: Record<SoundId, string> = { lonceng: 'Lonceng', ding: 'Ding', koin: 'Koin', kristal: 'Kristal', pop: 'Pop', fanfare: 'Fanfare', tanpa: 'Tanpa Nada (Hanya Suara Ucapan)' };

type Note = { f: number; at: number; len: number; type?: OscillatorType; gain?: number };
const NOTES: Record<SoundId, Note[]> = {
  lonceng: [{ f: 988, at: 0, len: 0.9, gain: 0.5 }, { f: 1976, at: 0, len: 0.6, gain: 0.18 }, { f: 1319, at: 0.18, len: 1, gain: 0.4 }],
  ding: [{ f: 1568, at: 0, len: 0.7, gain: 0.5 }],
  koin: [{ f: 988, at: 0, len: 0.08, type: 'square', gain: 0.18 }, { f: 1319, at: 0.08, len: 0.55, type: 'square', gain: 0.18 }],
  kristal: [{ f: 1047, at: 0, len: 0.5, gain: 0.35 }, { f: 1319, at: 0.09, len: 0.5, gain: 0.35 }, { f: 1568, at: 0.18, len: 0.5, gain: 0.35 }, { f: 2093, at: 0.27, len: 0.8, gain: 0.35 }],
  pop: [{ f: 520, at: 0, len: 0.09, gain: 0.5 }, { f: 780, at: 0.05, len: 0.09, gain: 0.4 }],
  tanpa: [],
  fanfare: [{ f: 523, at: 0, len: 0.16, type: 'triangle', gain: 0.4 }, { f: 659, at: 0.16, len: 0.16, type: 'triangle', gain: 0.4 }, { f: 784, at: 0.32, len: 0.16, type: 'triangle', gain: 0.4 }, { f: 1047, at: 0.48, len: 0.7, type: 'triangle', gain: 0.45 }],
};

let context: AudioContext | null = null;
function audio(): AudioContext | null {
  if (context) return context;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try { context = new Ctor(); } catch { context = null; }
  return context;
}

/** Plays one sound once. Never throws: a phone that refuses audio simply stays silent. */
export function playSound(id: SoundId): void {
  try {
    const ctx = audio();
    if (!ctx || !(SOUND_IDS as readonly string[]).includes(id)) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const start = ctx.currentTime + 0.02;
    for (const note of NOTES[id]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = note.type ?? 'sine';
      osc.frequency.value = note.f;
      const peak = note.gain ?? 0.3;
      const t0 = start + note.at;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + note.len);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + note.len + 0.05);
    }
  } catch { /* silent */ }
}

/** Camera shutter: two short filtered noise clicks ("klik-klik"). Silent when sounds are muted or the phone refuses audio. */
export function playShutter(): void {
  try {
    if (soundsMuted()) return;
    const ctx = audio();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const start = ctx.currentTime + 0.01;
    for (const [at, len, freq] of [[0, 0.05, 2400], [0.085, 0.09, 1500]] as const) {
      const frames = Math.ceil(ctx.sampleRate * len);
      const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < frames; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / frames) ** 2;
      const source = ctx.createBufferSource(); source.buffer = buffer;
      const filter = ctx.createBiquadFilter(); filter.type = 'bandpass'; filter.frequency.value = freq; filter.Q.value = 0.9;
      const gain = ctx.createGain(); gain.gain.value = 0.9;
      source.connect(filter).connect(gain).connect(ctx.destination);
      source.start(start + at);
    }
  } catch { /* silent */ }
}

let settings: SoundSettings = DEFAULT_SOUND_SETTINGS;
let lastPlayed = 0;
const MUTE_KEY = 'ce-sound-muted';
/** Raised after the mute choice changes, so every control that shows it stays in step. */
export const SOUND_EVENT = 'ce-sound';
export const soundsMuted = (): boolean => { try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; } };
/** Per-device switch (the Admin Ops laptop can go quiet without touching what the Owner set for everyone). */
export function setSoundsMuted(muted: boolean): void {
  try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* private mode: the choice lasts until reload */ }
  if (muted) window.speechSynthesis?.cancel();
  window.dispatchEvent(new Event(SOUND_EVENT));
}

/** "Suara Notifikasi" line of the Admin account menu; on a phone it takes the place of the speaker icon in the top bar (Cak Ed, 22 Des 2026). */
export function soundSwitch(options: { class?: string } = {}): HTMLElement {
  return switchRow({ label: 'Suara Notifikasi', class: options.class, event: SOUND_EVENT, icon: (on) => (on ? 'volume' : 'volume-off'), read: () => !soundsMuted(), write: (on) => setSoundsMuted(!on) });
}

let waiting = 0;
const MAX_WAITING = 3;
/** Reads a line aloud in Indonesian. A few lines queue up; beyond that new ones are dropped so the voice never runs minutes behind the screen. */
export function speak(text: string): void {
  try {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined' || waiting >= MAX_WAITING) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'id-ID';
    const voice = synth.getVoices().find((item) => item.lang.toLowerCase().replace('_', '-').startsWith('id'));
    if (voice) utterance.voice = voice;
    waiting += 1;
    const done = (): void => { waiting = Math.max(0, waiting - 1); };
    utterance.onend = done;
    utterance.onerror = done;
    synth.speak(utterance);
  } catch { waiting = 0; }
}

const refresh = async (): Promise<void> => {
  try { settings = (await get<SoundSettings>('settings/sounds')).data; } catch { /* keep the last known choice */ }
};
const KEY_OF = (topic: string): SoundCue | null => (topic.startsWith('cue_') ? (topic.slice(4) as SoundCue) : null);

/** Plays one cue with the sound the Owner chose (and its spoken line when enabled), for screens that raise the cue themselves, like the driver's order-offer popup (Cak Ed, 16 Nov 2026).
 * Returns false when the cue is off or sounds are muted, so the caller can stay silent too. */
export function playConfiguredCue(cue: SoundCue, spokenText?: string): boolean {
  const setting = settings.cues[cue];
  if (!setting || !setting.enabled || soundsMuted()) return false;
  playSound(setting.sound);
  if (setting.voice && spokenText) speak(spokenText);
  return true;
}
export const loadSoundSettings = refresh;

/** Staff and driver apps: listen for cues from the server and play what the Owner chose for this person's role. Returns the function that stops listening (sign-out). */
export function startSoundCues(roles: readonly string[]): () => void {
  const unlock = (): void => { const ctx = audio(); if (ctx?.state === 'suspended') void ctx.resume(); window.speechSynthesis?.getVoices(); };
  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('keydown', unlock, { passive: true });
  void refresh();
  const release = onCue((topic, extra) => {
    const cue = KEY_OF(topic);
    const setting = cue ? settings.cues[cue] : undefined;
    if (!cue || !setting || !setting.enabled || soundsMuted()) return;
    if (!setting.roles.some((role) => roles.includes(role))) return;
    if (cue === 'driver_progress' && !settings.progress_steps.includes(extra.key as never)) return;
    const spoken = setting.voice && extra.text;
    // A burst of the same nada (several completions in a second) plays once; spoken lines always queue.
    if (!spoken && Date.now() - lastPlayed < 800) return;
    lastPlayed = Date.now();
    playSound(setting.sound);
    if (spoken) speak(extra.text!);
  }, () => { void refresh(); });
  return () => { release(); document.removeEventListener('pointerdown', unlock); document.removeEventListener('keydown', unlock); };
}
