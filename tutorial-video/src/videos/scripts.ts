import type { Script } from './script';
import { driverVideos } from './driver';
import { orderVideos } from './order';

export const scripts: Script[] = [...orderVideos, ...driverVideos];
