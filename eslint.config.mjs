import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

/**
 * There are three tools (PLAN.md M34), so a choice between two answers on one tool's name gives
 * the third tool the other tool's answer, and nothing says so. What the tools do differently
 * goes in a table keyed by the tool, or a switch with a case for each, which the compiler checks.
 */
const ON_ONE_TOOLS_NAME = "[test.type='BinaryExpression'][test.operator=/^[!=]==$/][test.right.value=/^(jira|azure-devops|github)$/]";
/** `a === "jira" ? x : y`, and the same choice written as an if with an else. An if without an else is a guard, and stays. */
const eitherOrOnATool = [`ConditionalExpression${ON_ONE_TOOLS_NAME}`, `IfStatement[alternate]${ON_ONE_TOOLS_NAME}`].map((selector) => ({
  selector,
  message: "A tool isn't one of two: this gives a third tool the other one's answer. Use a table keyed by the tool (Record<Source, …>) or a switch with a case for each tool.",
}));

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
    ...eitherOrOnATool,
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
    // Tests may ask about one tool by name. Core's own block below repeats the rule: a later block replaces an earlier one's list.
    files: ["**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/e2e/**", "**/test/**"],
    rules: { "no-restricted-syntax": ["error", ...eitherOrOnATool] },
  },
  {
    files: ["packages/core/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: noAmbientInput,
  },
]);
