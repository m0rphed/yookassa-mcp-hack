import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { generateText, Output } from "ai";
import { z } from "zod";
import { envWithDefault, requiredEnv } from "../config.js";

const IntentSchema = z.object({
  intent: z.enum(["pay_myself", "keep_autopay", "unclear"]),
  summary: z.string(),
});

export type ClassifiedIntent = z.infer<typeof IntentSchema>;

export async function classifyIntent(message: string): Promise<ClassifiedIntent> {
  try {
    const openrouter = createOpenRouter({
      apiKey: requiredEnv("OPENROUTER_API_KEY"),
      extraBody: {
        require_parameters: true,
      },
    });
    const { output } = await generateText({
      model: openrouter(envWithDefault("OPENROUTER_MODEL", "openai/gpt-4o")),
      output: Output.object({ schema: IntentSchema }),
      prompt: `Классифицируй сообщение клиента сервиса подписки после неуспешного автоплатежа.

Правила:
- pay_myself: клиент не хочет автосписания и оплатит сам.
- keep_autopay: клиент просит повторить автоплатёж или оставить автосписание.
- unclear: намерение неоднозначно.

Сообщение:
${message}`,
    });

    if (!output) {
      return { intent: "unclear", summary: "empty model output" };
    }

    return output;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "classification failed";
    return { intent: "unclear", summary: detail };
  }
}
