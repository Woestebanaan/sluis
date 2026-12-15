import { describe, expect, it } from "vitest";
import { compactAt, contextOfProps, earlierResultChars, mcpToolsBudget, llamaPropsAddress, mayUseTools, MAX_TOKENS_PER_CALL, resultMaxChars, roomForToolsCall, tokensOfChars } from "./model-context";
import { llamaPropsSchema } from "./settings";

describe("how much of the model's context a question may fill", () => {
  it("cuts one result at a tenth of the context, in whole thousands of characters, from 2,000 to 100,000", () => {
    expect(resultMaxChars(64_000)).toBe(19_000);
    expect(resultMaxChars(131_072)).toBe(39_000);
    expect(resultMaxChars(32_768)).toBe(9_000);
    expect(resultMaxChars(4_096)).toBe(2_000);
    expect(resultMaxChars(1_048_576)).toBe(100_000);
  });

  it("keeps room for one more call with tools: what it writes, a result, and what the answer after it writes", () => {
    expect(tokensOfChars(39_000)).toBe(13_000);
    expect(tokensOfChars(1)).toBe(1);
    expect(roomForToolsCall(131_072)).toBe(2 * MAX_TOKENS_PER_CALL + 13_000);
    expect(mayUseTools(131_072 - 21_192, 131_072)).toBe(true);
    expect(mayUseTools(131_072 - 21_191, 131_072)).toBe(false);
    // A small context: the agent's own prompt and tools with a browser's, about 16,000 tokens, leave room for a round or two.
    expect(mayUseTools(16_000, 32_768)).toBe(true);
    expect(mayUseTools(22_000, 32_768)).toBe(false);
    expect(mayUseTools(8_000, 16_384)).toBe(false);
  });

  it("gives back a hundredth of the context of an earlier question's result, and lets the servers' tools take a sixteenth of every question", () => {
    expect([32_768, 64_000, 131_072, 262_144].map(earlierResultChars)).toEqual([1_000, 2_000, 4_000, 7_900]);
    expect(earlierResultChars(4_096)).toBe(500);
    expect(earlierResultChars(1_048_576)).toBe(10_000);
    expect([32_768, 64_000, 131_072].map(mcpToolsBudget)).toEqual([2_048, 4_000, 8_192]);
  });

  it("clears older results one result before a call would find no room for another round", () => {
    expect(compactAt(131_072)).toBe(131_072 - 21_192 - 13_000);
    expect(compactAt(32_768)).toBe(32_768 - (2 * MAX_TOKENS_PER_CALL + 3_000) - 3_000);
    // Where clearing starts, the call after it still has its tools.
    expect(mayUseTools(compactAt(131_072) + tokensOfChars(resultMaxChars(131_072)), 131_072)).toBe(true);
  });

  it("asks llama.cpp's /props beside its OpenAI address, for the model named", () => {
    expect(llamaPropsAddress("http://127.0.0.1:8080/v1", "qwen4-35b-a3b", false)).toBe("http://127.0.0.1:8080/props?model=qwen4-35b-a3b&autoload=false");
    expect(llamaPropsAddress("http://llm.example/v1/", "unsloth/Qwen4-35B-A3B-GGUF:Q6_K_XL", true)).toBe("http://llm.example/props?model=unsloth%2FQwen4-35B-A3B-GGUF%3AQ6_K_XL&autoload=true");
    expect(llamaPropsAddress("http://llm.example", "m", false)).toBe("http://llm.example/props?model=m&autoload=false");
  });

  it("reads a slot's n_ctx from what /props answered, and leaves the levels as they were when it isn't a count", () => {
    expect(contextOfProps({ default_generation_settings: { n_ctx: 131_072, params: { n_predict: -1 } }, total_slots: 1 })).toBe(131_072);
    expect(contextOfProps({ chat_template_caps: { reasoning_effort_levels: ["low"] } })).toBeUndefined();
    expect(contextOfProps({ default_generation_settings: { n_ctx: 0 } })).toBeUndefined();
    expect(contextOfProps({ default_generation_settings: "big" })).toBeUndefined();
    expect(contextOfProps(null)).toBeUndefined();
    const odd = llamaPropsSchema.safeParse({ default_generation_settings: { n_ctx: "lots" }, chat_template_caps: { reasoning_effort_levels: ["low", "high"] } });
    expect(odd.success && odd.data.chat_template_caps?.reasoning_effort_levels).toEqual(["low", "high"]);
  });
});
