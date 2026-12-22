export type GuideTab = 'panduan' | 'faq' | 'video';
/** Tab Panduan Dan FAQ dari alamat (?tab=faq atau ?tab=video); selain itu Panduan. Dipisah agar shell tidak memuat isi panduan. */
export const guideTab = (value: string | null): GuideTab => (value === 'faq' || value === 'video' ? value : 'panduan');
