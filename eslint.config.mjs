import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

/** packages/core takes everything as arguments. dependency-cruiser can't see globals, so this catches them. */
const noAmbientInput = {
  "no-restricted-globals": [
    "error",
    ...["process", "fetch", "setTimeout", "setInterval", "console", "crypto", "localStorage"].map((name) => ({
      name,
      message: "packages/core has no I/O, clock or env. Take this as an argument instead.",
    })),
  ],
  "no-restricted-syntax": [
    "error",
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=0]",
      message: "packages/core has no clock. Take the current time as an argument.",
    },
    {
      selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
      message: "packages/core has no clock. Take the current time as an argument.",
    },
    {
      selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
      message: "packages/core is deterministic. Take ids and random values as arguments.",
    },
  ],
};

export default defineConfig([
  // components/ui is as the shadcn CLI installed it, and routeTree.gen.ts is generated.
  globalIgnores(["reference/**", "**/dist/**", "**/node_modules/**", "apps/desktop/shell/src-tauri/target/**", "apps/web/src/components/ui/**", "apps/web/src/routeTree.gen.ts", "**/test-results/**", "**/playwright-report/**"]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    // `const { secret: _secret, ...rest } = row` is how to leave a field out.
    rules: { "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }] },
  },
  {
    files: ["**/*.{mjs,cjs}"],
    languageOptions: {
      globals: { Buffer: "readonly", console: "readonly", fetch: "readonly", module: "writable", process: "readonly", URL: "readonly" },
    },
  },
  {
    files: ["**/*.cjs"],
    languageOptions: { sourceType: "commonjs" },
  },
  {
    files: ["packages/core/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: noAmbientInput,
  },
]);
