/** The answer of `work`, or `late` when it takes longer than `ms`. The work itself goes on. */
export function within<T>(ms: number, work: Promise<T>, late: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(late), ms); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
