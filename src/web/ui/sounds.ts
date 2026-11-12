import { SOUND_IDS, type SoundCue, type SoundId, type SoundSettings, DEFAULT_SOUND_SETTINGS } from '../../shared/sound-catalog.js';
import { get } from './api.js';
import { onCue } from './realtime.js';

/**
 * Sound cues (Cak Ed, 12 Nov 2026): a short sound when an order is completed (staff and the driver) and when a driver reward
 * arrives (the driver). The Owner picks the sound in Pengaturan; the sounds are synthesised here, so there is nothing to download.
 * Browsers only allow audio after a tap, so the audio context is prepared on the first touch of the screen.
 */
export const SOUND_LABELS: Record<SoundId, string> = { lonceng: 'Lonceng', ding: 'Ding', koin: 'Koin', kristal: 'Kristal', pop: 'Pop', fanfare: 'Fanfare' };

type Note = { f: number; at: number; len: number; type?: OscillatorType; gain?: number };
const NOTES: Record<SoundId, Note[]> = {
  lonceng: [{ f: 988, at: 0, len: 0.9, gain: 0.5 }, { f: 1976, at: 0, len: 0.6, gain: 0.18 }, { f: 1319, at: 0.18, len: 1, gain: 0.4 }],
  ding: [{ f: 1568, at: 0, len: 0.7, gain: 0.5 }],
  koin: [{ f: 988, at: 0, len: 0.08, type: 'square', gain: 0.18 }, { f: 1319, at: 0.08, len: 0.55, type: 'square', gain: 0.18 }],
  kristal: [{ f: 1047, at: 0, len: 0.5, gain: 0.35 }, { f: 1319, at: 0.09, len: 0.5, gain: 0.35 }, { f: 1568, at: 0.18, len: 0.5, gain: 0.35 }, { f: 2093, at: 0.27, len: 0.8, gain: 0.35 }],
  pop: [{ f: 520, at: 0, len: 0.09, gain: 0.5 }, { f: 780, at: 0.05, len: 0.09, gain: 0.4 }],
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

let settings: SoundSettings = DEFAULT_SOUND_SETTINGS;
let lastPlayed = 0;
const refresh = async (): Promise<void> => {
  try { settings = (await get<SoundSettings>('settings/sounds')).data; } catch { /* keep the last known choice */ }
};
const CUE_OF: Record<string, SoundCue> = { cue_order_completed: 'order_completed', cue_driver_reward: 'driver_reward' };

/** Staff and driver apps: listen for cues from the server and play the sound the Owner chose. Returns the function that stops listening (sign-out). */
export function startSoundCues(): () => void {
  const unlock = (): void => { const ctx = audio(); if (ctx?.state === 'suspended') void ctx.resume(); };
  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('keydown', unlock, { passive: true });
  void refresh();
  const release = onCue((topic) => {
    const cue = CUE_OF[topic];
    if (!cue) return;
    const setting = settings[cue];
    // Several cues in the same instant (a batch of rewards, a burst of completions) play one sound, not a pile-up.
    if (!setting.enabled || Date.now() - lastPlayed < 800) return;
    lastPlayed = Date.now();
    playSound(setting.sound);
  }, () => { void refresh(); });
  return () => { release(); document.removeEventListener('pointerdown', unlock); document.removeEventListener('keydown', unlock); };
}
