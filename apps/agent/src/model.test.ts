import { toolParameters } from "@planner/tools";
import { describe, expect, it } from "vitest";
import { withOwnToolSchemas } from "./model";

/** A fetch that keeps what it was sent: the body as JSON, or as it is when it isn't. */
function recording() {
  const bodies: unknown[] = [];
  const inner: typeof fetch = async (_input, init) => {
    let body: unknown = init?.body;
    try {
      body = JSON.parse(String(init?.body));
    } catch {
      // Kept as sent.
    }
    bodies.push(body);
    return new Response("{}");
  };
  return { bodies, inner };
}

/** A tool as the OpenAI adapter writes it: strict, every field required, the optional ones "or null". */
const strict = (name: string) => ({
  type: "function",
  function: { name, description: "As the adapter wrote it.", strict: true, parameters: { type: "object", properties: { text: { type: ["string", "null"] } }, required: ["text"], additionalProperties: false } },
});

describe("the tools as the chat model gets them", () => {
  it("carry their own schemas: a field that can be left out isn't required", async () => {
    const { bodies, inner } = recording();
    await withOwnToolSchemas(inner)("http://llm/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "m", messages: [], tools: [strict("search_work_items"), strict("get_work_item")] }) });
    const [sent] = bodies as { model: string; tools: { function: { name: string; description: string; strict: boolean; parameters: { required?: string[]; properties: Record<string, { type?: unknown }> } } }[] }[];
    expect(sent?.model).toBe("m");
    const [search, item] = sent!.tools;
    expect(search?.function).toMatchObject({ name: "search_work_items", description: "As the adapter wrote it.", strict: false });
    expect(search?.function.parameters).toEqual(toolParameters().search_work_items);
    expect(search?.function.parameters.required ?? []).toEqual([]);
    expect(search?.function.parameters.properties.text?.type).toBe("string");
    expect(item?.function.parameters.required).toEqual(["id"]);
  });

  it("leaves a tool that isn't the agent's, and a request without tools, as they were", async () => {
    const { bodies, inner } = recording();
    const send = withOwnToolSchemas(inner);
    const other = { model: "m", tools: [strict("somebody_elses")] };
    const plain = { model: "m", messages: [{ role: "user", content: "A title, please." }] };
    await send("http://llm/v1/chat/completions", { method: "POST", body: JSON.stringify(other) });
    await send("http://llm/v1/chat/completions", { method: "POST", body: JSON.stringify(plain) });
    await send("http://llm/v1/chat/completions", { method: "POST", body: "not json" });
    await send("http://llm/v1/models");
    expect(bodies).toEqual([other, plain, "not json", undefined]);
  });
});
