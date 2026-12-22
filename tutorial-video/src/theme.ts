import { continueRender, delayRender, staticFile } from 'remotion';

/** Sama dengan ../brand-kit/brand.json. */
export const color = { primary: '#51159B', deep: '#2A0F4F', glow: '#6326B5', city: '#451285', road: '#3A2560', curb: '#1C0838', lavender: '#CDB8F0', accent: '#F59B46', ink: '#262237', white: '#FFFFFF' };
export const font = 'Plus Jakarta Sans';
export const FPS = 30;

const handle = delayRender('font');
new FontFace(font, `url(${staticFile('font.woff2')})`, { weight: '200 800' }).load().then((face) => { document.fonts.add(face); continueRender(handle); });
