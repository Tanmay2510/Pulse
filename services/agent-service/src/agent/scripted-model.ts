import { BaseChatModel, type BaseChatModelParams } from "@langchain/core/language_models/chat_models";
import { AIMessage, type BaseMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";

/**
 * A pretend chat model for tests: it returns the replies you give it, one per call, in order
 * (including tool calls). Built on LangChain's BaseChatModel, so the agent can't tell it apart
 * from the real one: no download, no waiting, and the same answer every time.
 */
export class ScriptedChatModel extends BaseChatModel {
  private readonly replies: AIMessage[];
  /** Every list of messages the model was given (tests look at what the agent asked). */
  readonly calls: BaseMessage[][] = [];

  constructor(replies: Array<AIMessage | string>, params: BaseChatModelParams = {}) {
    super(params);
    this.replies = replies.map((r) => (typeof r === "string" ? new AIMessage(r) : r));
  }

  _llmType(): string {
    return "scripted";
  }

  /** Tools are "bound" by the agent; a script doesn't need them. */
  override bindTools(): this {
    return this;
  }

  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    this.calls.push(messages);
    const reply = this.replies.shift();
    if (!reply) throw new Error("ScriptedChatModel ran out of replies");
    // Pretend usage, so token budgets can be tested.
    const message = new AIMessage({
      content: reply.content,
      tool_calls: reply.tool_calls ?? [],
      usage_metadata: reply.usage_metadata ?? { input_tokens: 100, output_tokens: 50, total_tokens: 150 },
    });
    return { generations: [{ text: typeof message.content === "string" ? message.content : "", message }] };
  }
}
