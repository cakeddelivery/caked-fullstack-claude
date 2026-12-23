import { describe, expect, it } from 'vitest';
import { createStepUpGate } from '../src/web/ui/step-up-gate.js';

class Refused extends Error {}
class Cancelled extends Error {}

/** A question whose answer the test gives by hand, the way a person types the PIN some time after the popup opened. */
function question() {
  const asked: string[] = [];
  let answer: (verified: boolean) => void = () => undefined;
  return {
    asked,
    ask: (reason: string) => { asked.push(reason); return new Promise<boolean>((resolve) => { answer = resolve; }); },
    answer: (verified: boolean) => { answer(verified); },
  };
}
const newGate = () => createStepUpGate({ refused: (error) => error instanceof Refused, cancelled: () => new Cancelled('dibatalkan') });
/** A request the server refuses until the PIN was entered. */
function guarded(state: { verified: boolean }, result = 'selesai') {
  const sent = { count: 0 };
  return { sent, send: async () => { sent.count += 1; if (!state.verified) throw new Refused('perlu PIN'); return result; } };
}
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('Kapan PIN diminta di layar', () => {
  it('never asks for a request the server accepts', async () => {
    const gate = newGate(); const q = question(); gate.use({ ask: q.ask, verified: async () => false });
    await expect(gate.run(async () => 'data', 'action')).resolves.toBe('data');
    expect(q.asked).toEqual([]);
  });

  it('asks at the refused action, then carries on with that same action', async () => {
    const gate = newGate(); const q = question(); const state = { verified: false }; const request = guarded(state);
    gate.use({ ask: q.ask, verified: async () => false });
    const result = gate.run(request.send, 'action');
    await settle();
    expect(q.asked).toEqual(['action']); expect(request.sent.count).toBe(1);
    state.verified = true; q.answer(true);
    await expect(result).resolves.toBe('selesai');
    expect(request.sent.count).toBe(2); expect(q.asked).toHaveLength(1);
  });

  it('does not run the action when the question is closed without a PIN', async () => {
    const gate = newGate(); const q = question(); const request = guarded({ verified: false });
    gate.use({ ask: q.ask, verified: async () => false });
    const result = gate.run(request.send, 'action');
    await settle(); q.answer(false);
    await expect(result).rejects.toBeInstanceOf(Cancelled);
    expect(request.sent.count).toBe(1);
  });

  it('never asks twice for one action, even when the server keeps refusing', async () => {
    const gate = newGate(); const q = question(); const request = guarded({ verified: false });
    gate.use({ ask: q.ask, verified: async () => false });
    const result = gate.run(request.send, 'action');
    await settle(); q.answer(true);
    await expect(result).rejects.toBeInstanceOf(Refused);
    expect(q.asked).toHaveLength(1); expect(request.sent.count).toBe(2);
  });

  it('shows one question for actions refused at the same time, and carries on with all of them', async () => {
    const gate = newGate(); const q = question(); const state = { verified: false };
    const first = guarded(state, 'satu'); const second = guarded(state, 'dua');
    gate.use({ ask: q.ask, verified: async () => false });
    const results = Promise.all([gate.run(first.send, 'action'), gate.run(second.send, 'action')]);
    await settle();
    expect(q.asked).toHaveLength(1);
    state.verified = true; q.answer(true);
    await expect(results).resolves.toEqual(['satu', 'dua']);
  });

  it('does not ask again for a refusal that was still on its way while the PIN was accepted', async () => {
    const gate = newGate(); const q = question(); const state = { verified: false };
    gate.use({ ask: q.ask, verified: async () => false });
    let refuseLate: () => void = () => undefined;
    let calls = 0;
    const late = gate.run(async () => {
      calls += 1;
      if (calls === 1) { await new Promise<void>((resolve) => { refuseLate = resolve; }); throw new Refused('perlu PIN'); }
      return 'terlambat';
    }, 'action');
    const first = gate.run(guarded(state).send, 'action');
    await settle(); state.verified = true; q.answer(true); await first;
    refuseLate();
    await expect(late).resolves.toBe('terlambat');
    expect(q.asked).toHaveLength(1);
  });

  it('asks again for a later action once the verification has ended', async () => {
    const gate = newGate(); const q = question(); const state = { verified: false }; const request = guarded(state);
    gate.use({ ask: q.ask, verified: async () => false });
    const first = gate.run(request.send, 'action'); await settle(); state.verified = true; q.answer(true); await first;
    state.verified = false;
    const second = gate.run(request.send, 'action'); await settle();
    expect(q.asked).toHaveLength(2);
    state.verified = true; q.answer(true); await second;
  });

  it('passes every other failure on without a question', async () => {
    const gate = newGate(); const q = question(); gate.use({ ask: q.ask, verified: async () => false });
    await expect(gate.run(async () => { throw new Error('saldo kurang'); }, 'action')).rejects.toThrow('saldo kurang');
    expect(q.asked).toEqual([]);
  });

  it('passes the refusal on when nobody is signed in', async () => {
    const gate = newGate(); const q = question(); gate.use({ ask: q.ask, verified: async () => false }); gate.use(null);
    await expect(gate.run(guarded({ verified: false }).send, 'action')).rejects.toBeInstanceOf(Refused);
    expect(q.asked).toEqual([]);
  });

  it('can ask again after a question that could not be shown', async () => {
    const gate = newGate(); const state = { verified: false }; const request = guarded(state); let attempts = 0;
    gate.use({ ask: async () => { attempts += 1; if (attempts === 1) throw new Error('tidak ada sinyal'); state.verified = true; return true; }, verified: async () => false });
    await expect(gate.run(request.send, 'action')).rejects.toThrow('tidak ada sinyal');
    await expect(gate.run(request.send, 'action')).resolves.toBe('selesai');
  });

  // A claim or refund carries a photo: refusing it only after the upload means sending the photo twice.
  describe('for an action that always needs the PIN', () => {
    it('asks before anything is sent', async () => {
      const gate = newGate(); const q = question(); const state = { verified: false }; const request = guarded(state);
      gate.use({ ask: q.ask, verified: async () => state.verified });
      const result = gate.run(request.send, 'action', true); await settle();
      expect(q.asked).toEqual(['action']); expect(request.sent.count).toBe(0);
      state.verified = true; q.answer(true);
      await expect(result).resolves.toBe('selesai'); expect(request.sent.count).toBe(1);
    });
    it('sends right away while the verification still counts', async () => {
      const gate = newGate(); const q = question(); const state = { verified: true }; const request = guarded(state);
      gate.use({ ask: q.ask, verified: async () => true });
      await expect(gate.run(request.send, 'action', true)).resolves.toBe('selesai');
      expect(q.asked).toEqual([]);
    });
    it('sends nothing when the question is closed', async () => {
      const gate = newGate(); const q = question(); const request = guarded({ verified: false });
      gate.use({ ask: q.ask, verified: async () => false });
      const result = gate.run(request.send, 'action', true); await settle(); q.answer(false);
      await expect(result).rejects.toBeInstanceOf(Cancelled); expect(request.sent.count).toBe(0);
    });
    it('still asks when this device wrongly believed the verification counts', async () => {
      const gate = newGate(); const q = question(); const state = { verified: false }; const request = guarded(state);
      gate.use({ ask: q.ask, verified: async () => true });
      const result = gate.run(request.send, 'action', true); await settle();
      expect(q.asked).toHaveLength(1);
      state.verified = true; q.answer(true); await expect(result).resolves.toBe('selesai');
    });
    it('does not ask at every action on a device whose clock runs ahead', async () => {
      const gate = newGate(); const q = question(); const state = { verified: false }; const request = guarded(state);
      gate.use({ ask: q.ask, verified: async () => false });
      const first = gate.run(request.send, 'action', true); await settle(); state.verified = true; q.answer(true); await first;
      await expect(gate.run(request.send, 'action', true)).resolves.toBe('selesai');
      expect(q.asked).toHaveLength(1);
    });
    it('sends the action when this device cannot tell, and lets the server decide', async () => {
      const gate = newGate(); const q = question(); const request = guarded({ verified: true });
      gate.use({ ask: q.ask, verified: async () => { throw new Error('tidak ada sinyal'); } });
      await expect(gate.run(request.send, 'action', true)).resolves.toBe('selesai');
      expect(q.asked).toEqual([]);
    });
  });
});
