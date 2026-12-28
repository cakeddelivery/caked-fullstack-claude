import type { FC } from 'react';
import { Social, type SceneDef } from './engine';
import type { SocialId } from './narration';
import { infoScenes } from './info';
import { notaScenes } from './nota';
import { websiteScenes } from './website';
import { fiturScenes } from './fitur';
import { manfaatScenes } from './manfaat';
import { invoiceScenes } from './invoice';
import { driverScenes, merchantScenes } from './mitra';
import { bantuanScenes, ratingScenes } from './edukasi';

export const socialVideos: { id: SocialId; scenes: SceneDef[] }[] = [
  { id: 'info-invoice', scenes: infoScenes },
  { id: 'info-nota', scenes: notaScenes },
  { id: 'sos-website', scenes: websiteScenes },
  { id: 'sos-fitur', scenes: fiturScenes },
  { id: 'sos-manfaat', scenes: manfaatScenes },
  { id: 'sos-invoice', scenes: invoiceScenes },
  { id: 'sos-merchant', scenes: merchantScenes },
  { id: 'sos-driver', scenes: driverScenes },
  { id: 'edu-rating', scenes: ratingScenes },
  { id: 'edu-bantuan', scenes: bantuanScenes },
];
/** Hanya id yang lewat props: adegan berisi komponen, bukan data. */
export const SocialVideo: FC<{ id: SocialId }> = ({ id }) => <Social id={id} scenes={socialVideos.find((video) => video.id === id)!.scenes} />;
