/**
 * The last lines a server wrote to its error output (PLAN.md M32). The SDK hands a server's error
 * output to sluis's own by default, and from there to its log: a server can write a key there,
 * so sluis takes it instead, keeps only its last lines in memory, with every value that came from
 * a secret put back as that secret's name, and shows them only on the server's row when it
 * couldn't start or ended (CLAUDE.md, hard rule 7). Nothing else keeps them.
 */
import { hideSecrets } from "@planner/core";

const LINES = 20;
const LINE_MAX = 400;

export class ErrorLines {
  readonly #lines: string[] = [];
  #partial = "";
  readonly #secrets: ReadonlyMap<string, string>;

  constructor(secrets: ReadonlyMap<string, string>) {
    this.#secrets = secrets;
  }

  /** A piece of what the server wrote, as it came. */
  add(chunk: string): void {
    const parts = (this.#partial + chunk).split(/\r?\n/);
    this.#partial = (parts.pop() ?? "").slice(-LINE_MAX * 4);
    for (const part of parts) this.#keep(part);
  }

  /** The last lines, the one it's still writing too. */
  lines(): string[] {
    const all = this.#partial.trim() === "" ? this.#lines : [...this.#lines, this.#cut(this.#partial)];
    return all.slice(-LINES);
  }

  #keep(line: string): void {
    if (line.trim() === "") return;
    this.#lines.push(this.#cut(line));
    if (this.#lines.length > LINES) this.#lines.shift();
  }

  #cut(line: string): string {
    const hidden = hideSecrets(line, this.#secrets).trimEnd();
    return hidden.length > LINE_MAX ? `${hidden.slice(0, LINE_MAX - 1)}…` : hidden;
  }
}
