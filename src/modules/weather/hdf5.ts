import { inflateSync } from 'node:zlib';

/**
 * Reads one chunked, zlib-compressed dataset of 16-bit whole numbers out of an HDF5 (netCDF-4) file. It covers only what the
 * satellite rain files use, so the server needs no extra package: superblock 2 or 3, version 2 object headers, the version 1 chunk
 * index, and the shuffle and deflate filters. Any other layout throws, and the caller treats the file as unreadable.
 * Format: https://support.hdfgroup.org/documentation/hdf5/latest/_f_m_t3.html
 */
export type ChunkedGrid = {
  shape: [rows: number, columns: number];
  chunk: [rows: number, columns: number];
  /** Compressed bytes per chunk, keyed `row,column` in chunk units. A chunk the file does not hold is absent. */
  chunks: Map<string, Buffer>;
};

const SIGNATURE = Buffer.from([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]);
const MESSAGE = { DATASPACE: 0x01, DATATYPE: 0x03, LINK: 0x06, LAYOUT: 0x08, FILTERS: 0x0b, CONTINUATION: 0x10 } as const;
const DEFLATE = 1;
const SHUFFLE = 2;

function unreadable(what: string): never { throw new Error('Berkas HDF5 tidak terbaca: ' + what + '.'); }
/** Addresses and lengths are 8 bytes; anything past 2^53 is the "undefined" marker or a broken file. */
function offset(file: Buffer, at: number): number {
  const value = file.readBigUInt64LE(at);
  return value > BigInt(Number.MAX_SAFE_INTEGER) ? unreadable('alamat kosong') : Number(value);
}
const sized = (file: Buffer, at: number, bytes: number): number => (bytes === 8 ? offset(file, at) : file.readUIntLE(at, bytes));

type Message = { type: number; data: Buffer };
/** All messages of a version 2 object header, including those moved to continuation blocks. */
function messagesAt(file: Buffer, address: number): Message[] {
  if (file.toString('latin1', address, address + 4) !== 'OHDR' || file[address + 4] !== 2) unreadable('kepala objek');
  const flags = file[address + 5]!;
  let at = address + 6 + (flags & 0x20 ? 16 : 0) + (flags & 0x10 ? 4 : 0);
  const sizeBytes = 1 << (flags & 0x03);
  const size = sized(file, at, sizeBytes);
  at += sizeBytes;
  const headBytes = flags & 0x04 ? 6 : 4;
  const out: Message[] = [];
  const blocks: [start: number, end: number][] = [[at, at + size]];
  while (blocks.length) {
    const [start, end] = blocks.shift()!;
    for (let cursor = start; cursor + headBytes <= end;) {
      const type = file[cursor]!;
      const length = file.readUInt16LE(cursor + 1);
      const data = file.subarray(cursor + headBytes, cursor + headBytes + length);
      cursor += headBytes + length;
      if (type !== MESSAGE.CONTINUATION) { out.push({ type, data }); continue; }
      const block = offset(data, 0);
      if (file.toString('latin1', block, block + 4) !== 'OCHK') unreadable('sambungan kepala objek');
      // The block starts with its signature and ends with a 4-byte checksum.
      blocks.push([block + 4, block + offset(data, 8) - 4]);
    }
  }
  return out;
}

/** Name and address of a hard link message; null for the soft links these files do not use. */
function linkOf(data: Buffer): { name: string; address: number } | null {
  const flags = data[1]!;
  let at = 2;
  if (flags & 0x08) { if (data[at] !== 0) return null; at += 1; }
  if (flags & 0x04) at += 8;
  if (flags & 0x10) at += 1;
  const lengthBytes = 1 << (flags & 0x03);
  const length = sized(data, at, lengthBytes);
  at += lengthBytes;
  return { name: data.toString('utf8', at, at + length), address: offset(data, at + length) };
}

/** The version 1 B-tree that says where each chunk is. */
function chunkIndex(file: Buffer, address: number, visit: (row: number, column: number, at: number, size: number, skipped: number) => void): void {
  if (file.toString('latin1', address, address + 4) !== 'TREE' || file[address + 4] !== 1) unreadable('indeks potongan');
  const level = file[address + 5]!;
  const entries = file.readUInt16LE(address + 6);
  // A key is the size, the filter mask and three offsets (row, column, byte within the value); a child address follows each key.
  const keyBytes = 8 + 3 * 8;
  for (let index = 0; index < entries; index++) {
    const key = address + 24 + index * (keyBytes + 8);
    const child = offset(file, key + keyBytes);
    if (level > 0) chunkIndex(file, child, visit);
    else visit(offset(file, key + 8), offset(file, key + 16), child, file.readUInt32LE(key), file.readUInt32LE(key + 4));
  }
}

/** `wanted` picks the chunks to keep by their first and last row and column, so a large file does not stay in memory for one small area. */
export function readChunkedGrid(file: Buffer, name: string, wanted: (firstRow: number, lastRow: number, firstColumn: number, lastColumn: number) => boolean = () => true): ChunkedGrid {
  if (file.length < 48 || !file.subarray(0, 8).equals(SIGNATURE) || (file[8] !== 2 && file[8] !== 3) || file[9] !== 8 || file[10] !== 8) unreadable('bukan format yang didukung');
  const link = messagesAt(file, offset(file, 36)).filter((message) => message.type === MESSAGE.LINK).map((message) => linkOf(message.data)).find((item) => item?.name === name);
  if (!link) unreadable('data ' + name + ' tidak ada');
  const messages = messagesAt(file, link.address);
  const one = (type: number, what: string): Buffer => messages.find((message) => message.type === type)?.data ?? unreadable(what + ' tidak ada');

  const space = one(MESSAGE.DATASPACE, 'ukuran');
  if (space[0] !== 2 || space[1] !== 2) unreadable('ukuran bukan dua dimensi');
  const shape: [number, number] = [offset(space, 4), offset(space, 12)];

  const type = one(MESSAGE.DATATYPE, 'jenis data');
  // Class 0 is a whole number; bit 0 of the flags is the byte order (0 = little endian), bit 3 the sign.
  if ((type[0]! & 0x0f) !== 0 || (type[1]! & 0x01) !== 0 || (type[1]! & 0x08) === 0 || type.readUInt32LE(4) !== 2) unreadable('jenis data bukan bilangan bulat 16 bit');

  const filters = one(MESSAGE.FILTERS, 'penyaring');
  if (filters[0] !== 2 || filters[1] !== 2 || filters.readUInt16LE(2) !== SHUFFLE) unreadable('urutan penyaring');
  // Each filter: id, flags, number of values, then the values (4 bytes each); predefined filters carry no name.
  if (filters.readUInt16LE(8 + 4 * filters.readUInt16LE(6)) !== DEFLATE) unreadable('kompresi bukan deflate');

  const layout = one(MESSAGE.LAYOUT, 'tata letak');
  if (layout[0] !== 3 || layout[1] !== 2 || layout[2] !== 3) unreadable('tata letak bukan potongan');
  const chunk: [number, number] = [layout.readUInt32LE(11), layout.readUInt32LE(15)];
  if (!chunk[0] || !chunk[1]) unreadable('ukuran potongan');

  const chunks = new Map<string, Buffer>();
  chunkIndex(file, offset(layout, 3), (row, column, at, size, skipped) => {
    if (!wanted(row, row + chunk[0] - 1, column, column + chunk[1] - 1)) return;
    const key = row / chunk[0] + ',' + column / chunk[1];
    if (skipped !== 0 || at + size > file.length) unreadable('potongan ' + key);
    // A copy, so the whole file can be released.
    chunks.set(key, Buffer.from(file.subarray(at, at + size)));
  });
  return { shape, chunk, chunks };
}

/** The values of one chunk, row by row. */
export function chunkValues(grid: ChunkedGrid, row: number, column: number): Int16Array | null {
  const packed = grid.chunks.get(row + ',' + column);
  if (!packed) return null;
  const count = grid.chunk[0] * grid.chunk[1];
  // The shuffle filter stores all low bytes first and then all high bytes.
  const bytes = inflateSync(packed, { maxOutputLength: count * 2 });
  if (bytes.length !== count * 2) unreadable('isi potongan ' + row + ',' + column);
  const values = new Int16Array(count);
  for (let index = 0; index < count; index++) values[index] = bytes[index]! | (bytes[index + count]! << 8);
  return values;
}
