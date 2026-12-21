import { Composition } from 'remotion';
import { Tutorial, durationOf } from './Tutorial';
import { FPS } from './theme';
import { onBid } from './videos/on-bid';
import { toVideo } from './videos/script';
import { scripts } from './videos/scripts';

/** Video tanpa rekaman narasi belum ditampilkan. */
const videos = [onBid, ...scripts.map(toVideo).filter((video) => video !== null)];

export const Root = () => (
  <>
    {videos.map((video) => <Composition key={video.id} id={video.id} component={Tutorial} defaultProps={{ video }} durationInFrames={durationOf(video)} fps={FPS} width={1080} height={1920} />)}
  </>
);
