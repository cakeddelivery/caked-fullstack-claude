import { describe, expect, it } from 'vitest';
import { matchOutlet } from '../src/shared/outlet-match.js';

const row = (id: string, name: string, address = '', region: string | null = null) => ({ id, name, address, region_name: region });

describe('outlet dari chat dicocokkan dengan daftar outlet', () => {
  const joya = row('1', 'Joya Plastik', 'Jl. Sunan Drajat 10', 'Sidokumpul, Lamongan, Lamongan');
  it('fills only a clear match, ignoring case and punctuation', () => {
    expect(matchOutlet('joya  plastik', '', [joya, row('2', 'Sinar Mandiri')])).toEqual({ kind: 'found', outlet: joya });
    expect(matchOutlet('Joya Plastik', 'Jl. Sunan Drajat', [joya])).toEqual({ kind: 'found', outlet: joya });
  });
  it('asks the person when there are branches, similar names, or another street', () => {
    const a = row('1', 'Alfamart Sunan Giri'); const b = row('2', 'Alfamart Made');
    expect(matchOutlet('Alfamart', '', [a, b])).toEqual({ kind: 'choose', options: [a, b] });
    const plain = row('3', 'Alfamart');
    expect(matchOutlet('Alfamart', '', [plain, b])).toEqual({ kind: 'choose', options: [plain, b] });
    expect(matchOutlet('Alfamart', '', [plain, row('4', 'Alfamart', 'Jl. Lain')]).kind).toBe('choose');
    expect(matchOutlet('Joya Plastik', 'Jl. Papandayan', [joya])).toEqual({ kind: 'choose', options: [joya] });
    expect(matchOutlet('Joya', '', [joya])).toEqual({ kind: 'choose', options: [joya] });
  });
  it('calls an unknown name a new outlet', () => {
    expect(matchOutlet('Toko Depan Kali', '', [joya])).toEqual({ kind: 'new' });
    expect(matchOutlet('Toko Depan Kali', '', [])).toEqual({ kind: 'new' });
  });
});
