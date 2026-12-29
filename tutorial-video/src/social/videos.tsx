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
import { bikeScenes, carScenes, foodScenes, randomScenes, sendScenes, shopScenes, tunaiScenes } from './pesan';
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
  { id: 'pesan-food', scenes: foodScenes },
  { id: 'pesan-shop', scenes: shopScenes },
  { id: 'pesan-bike', scenes: bikeScenes },
  { id: 'pesan-send', scenes: sendScenes },
  { id: 'pesan-car', scenes: carScenes },
  { id: 'pesan-random', scenes: randomScenes },
  { id: 'pesan-tunai', scenes: tunaiScenes },
];
/** Hanya id yang lewat props: adegan berisi komponen, bukan data. */
export const SocialVideo: FC<{ id: SocialId }> = ({ id }) => <Social id={id} scenes={socialVideos.find((video) => video.id === id)!.scenes} />;
