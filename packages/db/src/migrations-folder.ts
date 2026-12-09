/** Where the migrations are: the desktop app runs them on its data folder when it starts (apps/desktop), and the tests on theirs. */
import { fileURLToPath } from "node:url";

export const MIGRATIONS_FOLDER = fileURLToPath(new URL("../migrations", import.meta.url));
