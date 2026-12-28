/**
 * One thing at a time (PLAN.md M27, M29: the stores of settings.jsonc, variables.jsonc,
 * memories.jsonc and the skills folder): what's handed to a queue runs after everything handed
 * to it before has ended, well or not, so a reading never runs through a write, nor one change
 * through another. Pure: it only puts promises in order.
 */
export function turns(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };
}
