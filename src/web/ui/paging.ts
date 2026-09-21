/** Lists load fewer rows on a phone: less scrolling, less data. "Muat berikutnya" fetches the rest. */
export const pageSize = (desktop: number): number => (window.matchMedia('(max-width: 767px)').matches ? Math.min(desktop, 8) : desktop);
