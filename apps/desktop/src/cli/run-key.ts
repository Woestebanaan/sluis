/**
 * The key the measuring scripts carry (PLAN.md milestone 25): sluis answers only what has this
 * run's key (../key.ts), and a script can't read the one sluis makes for itself. So for a
 * measurement sluis is started with a key of my choosing, and the script is given the same one.
 */
import { checkedKey } from "../key";

export function runKey(env: Record<string, string | undefined> = process.env): string {
  if (!env.SLUIS_KEY) {
    console.error("Set SLUIS_KEY to the key sluis was started with. Start it with one of your own for this:\n  SLUIS_KEY=$(openssl rand -hex 32) pnpm desktop\nand give this script the same value.");
    process.exit(1);
  }
  return checkedKey(env.SLUIS_KEY);
}
