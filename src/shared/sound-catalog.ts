/** Sound effects the Owner can pick for in-app cues. The sounds themselves are synthesised in the browser (src/web/ui/sounds.ts), so there are no audio files to host. */
export const SOUND_IDS = ['lonceng', 'ding', 'koin', 'kristal', 'pop', 'fanfare', 'tanpa'] as const;
export type SoundId = (typeof SOUND_IDS)[number];

/** Cak Ed, 12 Nov 2026: every cue has its own switch, its own listeners (roles) and, for the spoken ones, a Indonesian voice line. */
export const SOUND_CUES = ['order_completed', 'driver_reward', 'driver_progress', 'finance_topup', 'finance_claim', 'finance_resign', 'customer_chat', 'dispatch_offer', 'merchant_ready'] as const;
export type SoundCue = (typeof SOUND_CUES)[number];
export const SOUND_ROLES = ['OWNER', 'OPS_ADMIN', 'FINANCE_ADMIN', 'HRD', 'DUTY_PHONE', 'DRIVER'] as const;
export type SoundRole = (typeof SOUND_ROLES)[number];
export const SOUND_ROLE_LABELS: Record<SoundRole, string> = { OWNER: 'Owner', OPS_ADMIN: 'Admin Ops', FINANCE_ADMIN: 'Admin Finance', HRD: 'HRD', DUTY_PHONE: 'HP Cak Ed', DRIVER: 'Driver' };

/** Driver progress steps an Admin Ops laptop can read aloud, with the spoken phrase ("Driver Edy ..."). */
export const PROGRESS_PHRASES = {
  GOING_TO_PICKUP: 'sedang menuju alamat jemput',
  ARRIVED_PICKUP: 'tiba di alamat jemput',
  PICKED_UP: 'sudah mengambil barang',
  GOING_TO_CUSTOMER: 'sedang menuju alamat tujuan',
  ARRIVED_CUSTOMER: 'tiba di alamat tujuan',
  COMPLETED: 'telah menyelesaikan order',
} as const;
export type ProgressStep = keyof typeof PROGRESS_STEPS_LABEL;
export const PROGRESS_STEPS_LABEL = { GOING_TO_PICKUP: 'Menuju Alamat Jemput', ARRIVED_PICKUP: 'Tiba Di Alamat Jemput', PICKED_UP: 'Barang Diambil', GOING_TO_CUSTOMER: 'Menuju Alamat Tujuan', ARRIVED_CUSTOMER: 'Tiba Di Alamat Tujuan', COMPLETED: 'Order Selesai' } as const;
export const PROGRESS_STEPS = Object.keys(PROGRESS_PHRASES) as ProgressStep[];

export type CueSetting = { enabled: boolean; sound: SoundId; /** Read the line aloud (text to speech); a cue without a line only plays its sound. */ voice: boolean; roles: SoundRole[] };
export type SoundSettings = { cues: Record<SoundCue, CueSetting>; progress_steps: ProgressStep[] };

export const CUE_INFO: Record<SoundCue, { title: string; hint: string; spoken: boolean }> = {
  order_completed: { title: 'Order Diselesaikan Driver', hint: 'Nada saat driver menyelesaikan sebuah order.', spoken: false },
  driver_reward: { title: 'Reward Driver Diterima', hint: 'Nada saat reward harian masuk ke saldo driver (penutupan harian), bila aplikasi sedang terbuka.', spoken: false },
  driver_progress: { title: 'Progress Driver Dibacakan', hint: 'Asisten suara untuk monitoring, contoh: "Driver Edy sedang menuju alamat tujuan". Tahap yang dibacakan bisa dipilih.', spoken: true },
  finance_topup: { title: 'Top Up Driver Masuk', hint: 'Contoh: "Ada pengajuan top up baru dari Driver Edy".', spoken: true },
  finance_claim: { title: 'Klaim TF Masuk', hint: 'Contoh: "Ada pengajuan klaim TF baru dari Driver Edy".', spoken: true },
  finance_resign: { title: 'Pengajuan Resign / Refund Saldo', hint: 'Contoh: "Driver Edy mengajukan resign dan refund saldo".', spoken: true },
  customer_chat: { title: 'Pelanggan Mengirim Pesan Ke Driver', hint: 'Contoh: "Kak Edy mengirimkan pesan, segera balas ya".', spoken: true },
  dispatch_offer: { title: 'Order Baru Dari Dispatch Ke Driver', hint: 'Nada dan ucapan saat penawaran order dari dispatch masuk ke driver, diulang selama popup penawaran terbuka. Contoh: "Ada order baru untuk Anda".', spoken: true },
  merchant_ready: { title: 'Merchant Menandai Pesanan Siap Diambil', hint: 'Nada saat merchant menandai pesanan siap diambil, untuk driver yang memegang order itu. Contoh: "Pesanan KFC sudah siap diambil".', spoken: true },
};

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  cues: {
    order_completed: { enabled: true, sound: 'lonceng', voice: false, roles: ['OPS_ADMIN', 'DRIVER'] },
    driver_reward: { enabled: true, sound: 'koin', voice: false, roles: ['DRIVER'] },
    driver_progress: { enabled: true, sound: 'tanpa', voice: true, roles: ['OPS_ADMIN'] },
    finance_topup: { enabled: true, sound: 'ding', voice: true, roles: ['FINANCE_ADMIN', 'DUTY_PHONE'] },
    finance_claim: { enabled: true, sound: 'ding', voice: true, roles: ['FINANCE_ADMIN'] },
    finance_resign: { enabled: true, sound: 'ding', voice: true, roles: ['FINANCE_ADMIN'] },
    customer_chat: { enabled: true, sound: 'pop', voice: true, roles: ['DRIVER'] },
    dispatch_offer: { enabled: true, sound: 'lonceng', voice: true, roles: ['DRIVER'] },
    merchant_ready: { enabled: true, sound: 'ding', voice: true, roles: ['DRIVER'] },
  },
  progress_steps: ['GOING_TO_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'],
};
