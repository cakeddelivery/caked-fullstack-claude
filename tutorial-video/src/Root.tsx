import { Composition } from 'remotion';
import { Tutorial, durationOf } from './Tutorial';
import { FPS } from './theme';
import { onBid } from './videos/on-bid';

export const Root = () => (
  <>
    {[onBid].map((video) => <Composition key={video.id} id={video.id} component={Tutorial} defaultProps={{ video }} durationInFrames={durationOf(video)} fps={FPS} width={1080} height={1920} />)}
  </>
);
