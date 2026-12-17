/**
 * Who's at the chat model in this process (PLAN.md M29, "It never keeps me waiting"): a question,
 * a press, a writing button or a look back I asked for. The model has one slot, so a look back
 * that starts by itself (look-back.ts) starts only while nobody is, and stops when somebody
 * comes. The duplicate scans are the api's process's, which says so itself (`lookBackDue`).
 */
export class ModelUse {
  private running = 0;
  private readonly givingWay = new Set<() => void>();

  /** Somebody needs the model: whoever gives way stops. Returns what to call when they're done. */
  begin(): () => void {
    this.running += 1;
    for (const giveWay of this.givingWay) giveWay();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.running -= 1;
    };
  }

  get busy(): boolean {
    return this.running > 0;
  }

  /** `giveWay` is called when somebody comes. Returns what to call once there's nothing left to stop. */
  whenNeeded(giveWay: () => void): () => void {
    this.givingWay.add(giveWay);
    return () => void this.givingWay.delete(giveWay);
  }
}
