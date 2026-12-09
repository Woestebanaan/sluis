/**
 * The last model call of a question answers it. A turn makes at most MAX_ITERATIONS model
 * calls, and the loop stops once that many have run. When the last one asked for tools,
 * their results came back and nobody read them: the chat ended on a step, with no answer.
 * So the last call gets no tools, and a note from the app asks for an answer from what the
 * tools found.
 *
 * The tools are left out rather than kept with tool_choice "none": llama.cpp still shows
 * them to the model then, and the model wrote a tool call out as text instead of answering.
 * Without them the prompt's cached prefix doesn't match, which costs one slower call.
 */
import type { ChatMiddleware } from "@tanstack/ai";

export const LAST_STEP_NOTE =
  "(From the app, not the person: this question has used all its steps, so tools are off now. Answer with what the tools returned: what you found, what you couldn't check, and what the person could ask next. Don't say you'll look further.)";

export function answerOnLastStep(maxIterations: number): ChatMiddleware {
  return {
    name: "answer-on-last-step",
    onConfig: (ctx, config) => {
      if (ctx.phase !== "beforeModel" || ctx.iteration < maxIterations - 1) return;
      // Only for this call: the canonical history the chat keeps doesn't get the note.
      return { tools: [], providerMessages: [...(config.providerMessages ?? config.messages), { role: "user", content: LAST_STEP_NOTE }] };
    },
  };
}
