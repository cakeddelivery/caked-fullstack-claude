import type { Scene, Video } from '../Tutorial';
import voices from './voices.json';

/** Naskah satu video: `say` dibaca narator pada adegan itu; `outro` = kalimat pembuka penutup, tiap poin recap, lalu ajakan bertanya. */
export type Script = Omit<Video, 'voice' | 'scenes'> & { intro: string; scenes: (Scene & { say: string })[]; outro: string[] };

export const toVideo = ({ intro: _intro, outro: _outro, ...script }: Script): Video | null => {
  const voice = (voices as Record<string, Video['voice']>)[script.id];
  return voice ? { ...script, voice } : null;
};
