/** What the PIN is for: 'account' changes how the person signs in (email, password, Google, PIN) and needs a PIN from the last minutes. */
export type StepUpReason = 'action' | 'account';
export type StepUpSource = {
  /** Shows the PIN question; true once the server accepted it, false when it was closed. */
  ask: (reason: StepUpReason) => Promise<boolean>;
  /** Whether the verification still counts, as far as this device knows. Only the server decides. */
  verified: () => Promise<boolean>;
};

/**
 * When the PIN is asked (Cak Ed, 22 Des 2026): at the action the server refuses, and once it is entered that same action carries on by itself.
 * One question at a time, at most one per action, and no question for a request that needs none. Free of the DOM so these rules can be tested.
 */
export function createStepUpGate(options: { refused: (error: unknown) => boolean; cancelled: () => Error }) {
  let source: StepUpSource | null = null;
  let asking: Promise<boolean> | null = null;
  /** PINs accepted since sign-in on this page. It tells a refusal that crossed with an accepted PIN from one that needs a new question. */
  let accepted = 0;

  async function ask(from: StepUpSource, reason: StepUpReason): Promise<void> {
    asking ??= from.ask(reason).then((verified) => { if (verified) accepted += 1; return verified; }).finally(() => { asking = null; });
    if (!(await asking)) throw options.cancelled();
  }

  return {
    use(next: StepUpSource | null): void { source = next; accepted = 0; },
    /** `ahead` is for an action that always needs the PIN and carries a photo: asking first saves sending the photo twice. */
    async run<T>(send: () => Promise<T>, reason: StepUpReason, ahead = false): Promise<T> {
      let asked = false;
      if (ahead && source && accepted === 0 && !(await source.verified().catch(() => true))) { asked = true; await ask(source, reason); }
      for (;;) {
        const before = accepted;
        try { return await send(); } catch (error) {
          if (!source || asked || !options.refused(error)) throw error;
          if (accepted === before) { asked = true; await ask(source, reason); }
        }
      }
    },
  };
}
