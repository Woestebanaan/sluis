import { describe, expect, it } from "vitest";
import { loadDesktopEnv } from "./env";

const base = { SLUIS_DATA_DIR: "/tmp/sluis-env-test" };

describe("the desktop's environment", () => {
  it("takes a key the shell made, and has none when sluis is to make its own", () => {
    const key = "0123456789abcdefghijklmnopqrstuv-_";
    expect(loadDesktopEnv({ ...base, SLUIS_KEY: key }).key).toBe(key);
    expect(loadDesktopEnv(base).key).toBeUndefined();
    expect(loadDesktopEnv({ ...base, SLUIS_KEY: "" }).key).toBeUndefined();
  });

  it("stops with standard input only when the shell that starts it says so", () => {
    expect(loadDesktopEnv({ ...base, SLUIS_STOP_WITH_STDIN: "true" }).stopWithStdin).toBe(true);
    expect(loadDesktopEnv(base)).not.toHaveProperty("stopWithStdin");
    expect(loadDesktopEnv({ ...base, SLUIS_STOP_WITH_STDIN: "" })).not.toHaveProperty("stopWithStdin");
  });

  it("takes no tool, token, model or mapping file from the environment: those are the settings'", () => {
    const withMore = loadDesktopEnv({ ...base, MAPPING_CONFIG: "/tmp/mapping.yaml", JIRA_READ_TOKEN: "not-a-token", ADO_ORG: "example", LLM_BASE_URL: "http://localhost:8080/v1" });
    expect(withMore).toEqual(loadDesktopEnv(base));
    expect(withMore).not.toHaveProperty("mappingFile");
    expect(JSON.stringify(withMore)).not.toMatch(/mapping\.yaml|not-a-token/);
  });

  it("refuses a key too short or too odd to be a secret, and says what to do", () => {
    expect(() => loadDesktopEnv({ ...base, SLUIS_KEY: "short" })).toThrow(/SLUIS_KEY must be at least 32 letters, digits, - or _\. Leave it out/);
    expect(() => loadDesktopEnv({ ...base, SLUIS_KEY: `${"a".repeat(40)};path=/` })).toThrow(/SLUIS_KEY must be/);
  });
});
