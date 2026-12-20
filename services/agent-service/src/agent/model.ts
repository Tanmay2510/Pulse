import { ChatOllama } from "@langchain/ollama";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

/**
 * The agent's "brain": a small open model running on this computer through Ollama (free).
 * This is the ONLY place that knows which model we use; the graph just gets "a chat model".
 * Tests pass in a ScriptedChatModel instead.
 */
export function createChatModel(options: { baseUrl: string; model: string }): BaseChatModel {
  return new ChatOllama({
    baseUrl: options.baseUrl,
    model: options.model,
    temperature: 0.2, // mostly factual: little randomness
    numCtx: 8192, // room for the tool results (small models default to a short memory)
    keepAlive: "10m", // keep it loaded between steps, so it isn't reloaded each time
  });
}
