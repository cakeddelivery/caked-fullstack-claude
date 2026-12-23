/**
 * Membaca waktu yang diminta pelanggan ("besok jam 5 pagi", "hari kamis jam 6", "06.30 besok", "nanti jam 7 malam") menjadi jam WIB. Jam yang tidak
 * ditulis pagi/sore-nya dipilih yang paling masuk akal dan ditandai `sure: false`; hari tanpa jam tidak pernah diberi jam karangan.
 */
export type ChatWhen = {
  /** "YYYY-MM-DDTHH:mm" WIB, atau null bila jamnya tidak disebut. */
  at: string | null;
  date: string | null;
  now: boolean;
  sure: boolean;
  text: string;
  start: number;
  end: number;
  /** Semua potongan teks yang menyebut waktu ini, urut dari depan. */
  spans: readonly { start: number; end: number }[];
};

const PART = '(?:dini\\s+hari|pagi|pgi|isuk|esuk|subuh|shubuh|siang|siank|awan|sore|sre|malam|malem|mlm|mlem|bengi)';
const MONTHS = ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember'];
const MONTH = '(?:jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|jun(?:i)?|jul(?:i)?|agu?s?t?(?:us)?|ags|sept?(?:ember)?|okt(?:ober)?|nov(?:ember)?|des(?:ember)?)';
const WEEKDAYS: Readonly<Record<string, number>> = { minggu: 0, ahad: 0, senin: 1, senen: 1, selasa: 2, slasa: 2, rabu: 3, rebo: 3, kamis: 4, jumat: 5, jemuah: 5, sabtu: 6, setu: 6 };
const WEEKDAY = '(?:' + Object.keys(WEEKDAYS).join('|') + "|jum'?at)";
const TOMORROW = '(?:besok|bsk|bsok|besuk|besuok|sesuk|mbesok|esok)';
const AFTER_TOMORROW = '(?:(?:' + TOMORROW + '\\s+)?lusa|suk\\s*emben|besok\\s*lagi)';
const LATER = '(?:nanti|nnti|nti|ntar|entar|mengko|engko|hari\\s+ini|hr\\s+ini)';
const NOW_WORD = '(?:sekarang(?:\\s+juga)?|skrang|skrng|skrg|skr|sekrang|saiki|sak\\s*iki|now)';

const DAY = new RegExp('\\b(?:(' + AFTER_TOMORROW + ')|(' + TOMORROW + ')|(' + NOW_WORD + ')|(' + LATER + ')'
  + '|(?:tgl|tanggal|tg)\\.?\\s*(\\d{1,2})(?:\\s*(?:[/-]\\s*(\\d{1,2})|\\s(' + MONTH + ')\\b))?(?:\\s*[/-]?\\s*(20\\d{2}))?'
  + '|(\\d{1,2})\\s*[/-]\\s*(\\d{1,2})(?:\\s*[/-]\\s*(\\d{2,4}))?(?![\\d/])'
  + '|(\\d{1,2})\\s+(' + MONTH + ')\\b(?:\\s+(20\\d{2}))?'
  + '|(?:(hari|hr)\\s+)?(' + WEEKDAY + ')(\\s+depan|\\s+besok|\\s+ini)?)\\b', 'gi');
const CLOCK = new RegExp('\\b(?:jam|jm|pukul|pkl|pk)\\.?\\s*(?:(setengah|stengah|stgh)\\s+(\\d{1,2})|(\\d{1,2})(?:\\s?[.:]\\s?(\\d{2}))?)(?:\\s*-?an\\b)?(?:\\s*(?:-|sampai|sampe|s/d)\\s*(?:jam\\s*)?\\d{1,2}(?:[.:]\\d{2})?)?(?!\\d|[.:]\\d)(?:\\s*(?:wib))?(?:\\s*(' + PART + '))?(?:\\s*wib)?', 'gi');
/** Jam tanpa kata "jam": "06.30", "7 pagi", "setengah 8 malam". Hanya dipakai bila bersebelahan dengan hari atau bagian hari. */
const BARE_CLOCK = new RegExp('(?:\\b(setengah|stengah|stgh)\\s+(\\d{1,2})|(^|[^\\d.,:/a-z-])(\\d{1,2})(?:[.:](\\d{2}))?)(?!\\d|[.,:/]\\d)(?:\\s*wib)?(?:\\s*(' + PART + ')\\b)?', 'gi');
const HOUSE_NUMBER = /\b(?:rt|rw|no|nomor|nomer|blok|blk|gg|gang|lt|lantai|kamar|km|sd|sdn|smp|smpn|sma|sman|smk|smkn|kav|level|lvl)\.?\s*(?:[a-z]\s?)?$/i;
const PART_ALONE = new RegExp('\\b(' + PART + ')\\b', 'gi');
const RELATIVE = /\b(?:(setengah|stengah)|(\d{1,3}))\s*(menit|mnt|jam)(?:an)?\s+(?:lagi|maneh)\b/i;
const GLUE = /^[\s,]*(?:(?:hari|ya|kak|sekitar|kira-?kira|pas|nya|ini|juga|wib|untuk|buat|di)[\s,]*)*$/i;

type Piece = { start: number; end: number };
type Day = Piece & { offset?: number; weekday?: number; next?: boolean; date?: { day: number; month: number | null; year: number | null }; now?: boolean; strong: boolean; vague?: boolean };
type Clock = Piece & { hour: number; minute: number; part: string | null; exact: boolean };

const WIB = 7 * 3_600_000; const DAY_MS = 86_400_000;
const pad = (value: number): string => String(value).padStart(2, '0');
const monthOf = (name: string): number => MONTHS.findIndex((month) => month.startsWith(name.toLowerCase().slice(0, 3)) || (name.toLowerCase().startsWith('ag') && month === 'agustus'));

function days(text: string): Day[] {
  const found: Day[] = [];
  for (const match of text.matchAll(DAY)) {
    const piece = { start: match.index, end: match.index + match[0].length };
    if (match[1]) found.push({ ...piece, offset: 2, strong: true });
    else if (match[2]) found.push({ ...piece, offset: 1, strong: true });
    else if (match[3]) found.push({ ...piece, offset: 0, now: true, strong: true });
    else if (match[4]) found.push({ ...piece, offset: 0, strong: true });
    else if (match[5]) found.push({ ...piece, date: { day: Number(match[5]), month: match[6] ? Number(match[6]) - 1 : match[7] ? monthOf(match[7]) : null, year: match[8] ? Number(match[8]) : null }, strong: true });
    else if (match[9]) {
      const month = Number(match[10]) - 1;
      // "1/4 kg" dan "RT 02/01" bukan tanggal; tanggal tanpa kata "tgl" hanya dihitung bila ada jam di dekatnya.
      found.push({ ...piece, date: { day: Number(match[9]), month, year: match[11] ? (match[11].length === 2 ? 2000 : 0) + Number(match[11]) : null }, strong: false });
    } else if (match[12]) found.push({ ...piece, date: { day: Number(match[12]), month: monthOf(match[13]!), year: match[14] ? Number(match[14]) : null }, strong: true });
    else if (match[16]) {
      const name = match[16].toLowerCase().replace("'", '');
      const next = /depan/i.test(match[17] ?? '');
      found.push({ ...piece, weekday: WEEKDAYS[name]!, next, strong: Boolean(match[15] || match[17]), vague: name === 'minggu' && next && !match[15] });
    }
  }
  return found;
}

function clocks(text: string, day: readonly Day[], label: boolean): Clock[] {
  const found: Clock[] = [];
  const push = (start: number, end: number, hour: number, minute: number, part: string | null, exact: boolean): void => {
    if (hour > 24 || minute > 59 || found.some((clock) => start < clock.end && end > clock.start)) return;
    found.push({ start, end, hour: hour === 24 ? 0 : hour, minute, part, exact });
  };
  for (const match of text.matchAll(CLOCK)) {
    // "sudah 1 jam 5 menit" adalah lama waktu, bukan jam.
    if (/^\s*(?:menit|mnt|detik)\b/i.test(text.slice(match.index + match[0].length))) continue;
    const half = Boolean(match[1]);
    const hour = half ? (Number(match[2]) + 11) % 12 : Number(match[3]);
    const trimmed = match[0].replace(/\s+$/, '');
    push(match.index, match.index + trimmed.length, half && hour === 0 ? 12 : hour, half ? 30 : Number(match[4] ?? 0), match[5] ?? null, !half && (/^0\d/.test(match[3]!) || Number(match[3]) > 12));
  }
  for (const match of text.matchAll(BARE_CLOCK)) {
    const lead = match[3] ?? '';
    const start = match.index + lead.length; const end = match.index + match[0].replace(/\s+$/, '').length;
    const half = Boolean(match[1]);
    const beside = day.some((item) => (item.end <= start && GLUE.test(text.slice(item.end, start))) || (item.start >= end && GLUE.test(text.slice(end, item.start))));
    const inside = day.some((item) => start < item.end && end > item.start);
    const whole = label && !text.slice(0, start).trim();
    // "rt 2 pagi jam 7": angka RT, nomor rumah, atau blok bukan jam.
    if (HOUSE_NUMBER.test(text.slice(0, start))) continue;
    if (inside || !(match[6] || ((match[5] || half) && beside) || (whole && (match[5] || half)))) continue;
    const hour = half ? (Number(match[2]) + 11) % 12 : Number(match[4]);
    push(start, end, half && hour === 0 ? 12 : hour, half ? 30 : Number(match[5] ?? 0), match[6] ?? null, !half && (/^0\d/.test(match[4]!) || Number(match[4]) > 12));
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Jam 24 jam dari jam yang ditulis dan bagian harinya; `plus` = hari berikutnya ("jam 12 malam"). */
function hourOf(clock: Clock): { hour: number; plus: number; sure: boolean } | null {
  const part = clock.part?.toLowerCase().replace(/\s+/g, ' ') ?? null;
  const { hour } = clock;
  if (hour > 12) return { hour, plus: 0, sure: true };
  if (part === null) return clock.exact ? { hour, plus: 0, sure: true } : null;
  if (/^(?:pagi|pgi|isuk|esuk|subuh|shubuh|dini hari)$/.test(part)) return { hour: hour === 12 ? 0 : hour, plus: 0, sure: hour !== 12 };
  if (/^(?:siang|siank|awan)$/.test(part)) return { hour: hour >= 9 ? hour : hour + 12, plus: 0, sure: hour >= 10 || (hour >= 1 && hour <= 4) };
  if (/^(?:sore|sre)$/.test(part)) return { hour: hour === 12 ? 12 : hour + 12, plus: 0, sure: hour >= 2 && hour <= 7 };
  return hour === 12 ? { hour: 0, plus: 1, sure: true } : hour <= 4 ? { hour, plus: 1, sure: false } : { hour: hour + 12, plus: 0, sure: true };
}

export function findWhen(text: string, now: Date, options: { label?: boolean } = {}): ChatWhen | null {
  const local = new Date(now.getTime() + WIB);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const stamp = (time: number): string => { const value = new Date(time); return value.getUTCFullYear() + '-' + pad(value.getUTCMonth() + 1) + '-' + pad(value.getUTCDate()) + 'T' + pad(value.getUTCHours()) + ':' + pad(value.getUTCMinutes()); };

  const relative = RELATIVE.exec(text);
  if (relative) {
    const amount = relative[1] ? 0.5 : Number(relative[2]);
    const minutes = /jam/i.test(relative[3]!) ? amount * 60 : amount;
    if (minutes > 0 && minutes <= 1440) {
      const at = stamp(Math.ceil((local.getTime() + minutes * 60_000) / 300_000) * 300_000);
      const span = { start: relative.index, end: relative.index + relative[0].length };
      return { at, date: at.slice(0, 10), now: false, sure: true, text: relative[0], ...span, spans: [span] };
    }
  }

  const allDays = days(text);
  const allClocks = clocks(text, allDays, options.label ?? false);
  const clock = allClocks[0] ?? null;
  // "minggu pagi jam 8": bagian hari di antaranya bukan jarak.
  const gapTo = (item: Piece): number => {
    if (!clock) return item.start;
    const between = text.slice(Math.min(item.end, clock.end), Math.max(item.start, clock.start));
    return new RegExp('^[\\s,]*(?:' + PART + ')?[\\s,]*$', 'i').test(between) ? 0 : Math.max(0, item.start - clock.end, clock.start - item.end);
  };
  const usable = allDays.filter((item) => item.strong || (clock && gapTo(item) <= 3)).filter((item) => !clock || !(item.start < clock.end && item.end > clock.start));
  // Hari yang menempel pada jam menang atas hari yang disebut di tempat lain.
  const ordered = [...usable].sort((a, b) => gapTo(a) - gapTo(b) || a.start - b.start);
  const day = ordered.find((item) => !item.now) ?? ordered[0] ?? null;
  if (!clock && !day) return null;

  let date: number | null = null; let dateSure = true;
  if (day) {
    if (day.offset !== undefined) date = midnight + day.offset * DAY_MS;
    else if (day.weekday !== undefined) {
      const ahead = (day.weekday - local.getUTCDay() + 7) % 7;
      // Selasa ini, "senin depan" adalah senin terdekat (sudah masuk minggu berikutnya); "kamis depan" kamis minggu berikutnya.
      const thisWeek = ahead <= 6 - ((local.getUTCDay() + 6) % 7);
      date = midnight + ahead * DAY_MS + (day.next && thisWeek ? 7 * DAY_MS : 0);
      dateSure = !day.next || !thisWeek;
      if (day.vague) date = null;
    } else if (day.date) {
      const { day: number, month, year } = day.date;
      const build = (y: number, m: number): number | null => { const value = Date.UTC(y, m, number); const check = new Date(value); return number >= 1 && check.getUTCMonth() === ((m % 12) + 12) % 12 && check.getUTCDate() === number ? value : null; };
      if (month !== null && (month < 0 || month > 11)) return null;
      date = build(year ?? local.getUTCFullYear(), month ?? local.getUTCMonth());
      if (date !== null && year === null && date < midnight) date = month === null ? build(local.getUTCFullYear(), local.getUTCMonth() + 1) : build(local.getUTCFullYear() + 1, month);
      if (date === null) return null;
    }
  }

  const pieces: Piece[] = [...(clock ? [clock] : []), ...usable.filter((item) => item === day || (clock && GLUE.test(text.slice(Math.min(item.end, clock.end), Math.max(item.start, clock.start)))))];
  // Bagian hari di dekatnya ("besok pagi", "besok pagi jam 6") ikut dibaca.
  let part: string | null = clock?.part ?? null;
  for (const match of text.matchAll(PART_ALONE)) {
    const piece = { start: match.index, end: match.index + match[0].length };
    if (pieces.some((item) => piece.start < item.end && piece.end > item.start)) continue;
    const beside = pieces.some((item) => (item.end <= piece.start && GLUE.test(text.slice(item.end, piece.start))) || (item.start >= piece.end && GLUE.test(text.slice(piece.end, item.start))));
    if (!beside) continue;
    part ??= match[1]!; pieces.push(piece);
  }

  let at: string | null = null; let sure = dateSure;
  if (clock && (date !== null || !day)) {
    const read = hourOf({ ...clock, part });
    const time = (hour: number, plus: number): number => (date ?? midnight) + plus * DAY_MS + hour * 3_600_000 + clock.minute * 60_000;
    let value: number;
    if (read) {
      value = time(read.hour, read.plus); sure = sure && read.sure;
    } else {
      sure = false;
      // Tanpa pagi/sore: untuk hari lain pakai jam kerja biasa, untuk hari ini jam terdekat yang belum lewat.
      const morning = clock.hour >= 5 && clock.hour <= 11;
      value = time(clock.hour === 12 || morning ? clock.hour : clock.hour + 12, 0);
      if ((date ?? midnight) === midnight && value <= local.getTime() && clock.hour < 12 && time(clock.hour + 12, 0) > local.getTime()) value = time(clock.hour + 12, 0);
    }
    if (value <= local.getTime()) {
      const today = (date ?? midnight) === midnight && !(day && (day.date || day.weekday !== undefined));
      if (today) { value += DAY_MS; sure = false; } else if (day?.weekday !== undefined && !day.next) value += 7 * DAY_MS; else return null;
    }
    at = stamp(value);
    if (allClocks.some((other) => other !== clock && !GLUE.test(text.slice(clock.end, other.start)))) sure = false;
  }
  if (!clock && !day!.strong) return null;

  pieces.sort((a, b) => a.start - b.start);
  // Potongan yang bersebelahan digabung menjadi satu, supaya "besok jam 5 pagi" keluar utuh.
  const spans: { start: number; end: number }[] = [];
  for (const piece of pieces) {
    const last = spans[spans.length - 1];
    if (last && GLUE.test(text.slice(last.end, piece.start))) last.end = Math.max(last.end, piece.end);
    else spans.push({ start: piece.start, end: piece.end });
  }
  const main = spans.find((span) => clock && span.start <= clock.start && span.end >= clock.end) ?? spans[0]!;
  return {
    at, date: at?.slice(0, 10) ?? (date === null ? null : stamp(date).slice(0, 10)), now: Boolean(!clock && day?.now), sure,
    text: spans.map((span) => text.slice(span.start, span.end)).join(' '), start: main.start, end: main.end, spans,
  };
}
