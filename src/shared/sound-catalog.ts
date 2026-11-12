/** Sound effects the Owner can pick for in-app cues. The sounds themselves are synthesised in the browser (src/web/ui/sounds.ts), so there are no audio files to host. */
export const SOUND_IDS = ['lonceng', 'ding', 'koin', 'kristal', 'pop', 'fanfare'] as const;
export type SoundId = (typeof SOUND_IDS)[number];
export const SOUND_CUES = ['order_completed', 'driver_reward'] as const;
export type SoundCue = (typeof SOUND_CUES)[number];
export type CueSetting = { enabled: boolean; sound: SoundId };
export type SoundSettings = Record<SoundCue, CueSetting>;

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  order_completed: { enabled: true, sound: 'lonceng' },
  driver_reward: { enabled: true, sound: 'koin' },
};
