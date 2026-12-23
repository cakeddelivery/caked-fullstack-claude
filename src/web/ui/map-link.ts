import { h } from './dom.js';

/** A position as a link to Google Maps, for Admin. */
export const mapLink = (latitude: number, longitude: number): HTMLElement =>
  h('a', { class: 'ce-map-link', href: 'https://www.google.com/maps/search/?api=1&query=' + latitude + ',' + longitude, target: '_blank', rel: 'noopener noreferrer' }, latitude.toFixed(5) + ', ' + longitude.toFixed(5));
