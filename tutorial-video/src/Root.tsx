import { Composition } from 'remotion';
import { Tutorial, durationOf } from './Tutorial';
import { AdminDesktop, AdminPhone } from './Admin';
import { Merchant } from './Merchant';
import { FPS } from './theme';
import { adminVideos } from './videos/admin';
import { merchantVideos } from './videos/merchant';
import { onBid } from './videos/on-bid';
import { toVideo } from './videos/script';
import { scripts } from './videos/scripts';

/** Video tanpa rekaman narasi belum ditampilkan. */
const videos = [onBid, ...scripts.map(toVideo).filter((video) => video !== null)];

export const Root = () => (
  <>
    {videos.map((video) => <Composition key={video.id} id={video.id} component={Tutorial} defaultProps={{ video }} durationInFrames={durationOf(video)} fps={FPS} width={1080} height={1920} />)}
    {adminVideos('desktop').map((video) => <Composition key={video.id} id={video.id} component={AdminDesktop} defaultProps={{ video }} durationInFrames={durationOf(video)} fps={FPS} width={1920} height={1080} />)}
    {adminVideos('hp').map((video) => <Composition key={video.id} id={video.id} component={AdminPhone} defaultProps={{ video }} durationInFrames={durationOf(video)} fps={FPS} width={1080} height={1920} />)}
    {merchantVideos().map((video) => <Composition key={video.id} id={video.id} component={Merchant} defaultProps={{ video }} durationInFrames={durationOf(video)} fps={FPS} width={1080} height={1920} />)}
  </>
);
