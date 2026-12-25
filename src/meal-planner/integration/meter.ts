import { trace } from "../trace.js";
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  Charge,
  type Model,
  type Request,
  type Runtime,
} from "../contracts/index.js";

// Standard, global pricing per million tokens. Reserve the entire context
// even for short prompts, including schema and platform overhead.
export const modelName = "gpt-5.4-mini";
const inputRate = 0.75,
  outputRate = 4.5,
  maxInput = 400000;
type Completion = { value: unknown; input: number; output: number };
export type Transport = <T>(
  request: Request<T>,
  id: string,
) => Promise<Completion>;
export function openAI(key: string | undefined): Transport {
  if (!key) throw Error("Missing OPENAI_API_KEY");
  const client = new OpenAI({
    apiKey: key,
    baseURL: "https://api.openai.com/v1",
    maxRetries: 0,
    timeout: 180000,
  });
  return async (req, id) => {
    const response = await client.chat.completions.parse(
      {
        model: modelName,
        service_tier: "default",
        store: false,
        max_completion_tokens: req.maxTokens,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: JSON.stringify(req.input) },
        ],
        response_format: zodResponseFormat(req.schema, req.purpose),
      },
      { headers: { "X-Client-Request-Id": id } },
    );
    const choice = response.choices[0];
    if (
      !response.usage ||
      choice?.finish_reason !== "stop" ||
      choice.message.refusal ||
      !choice.message.parsed
    )
      throw Error("Refused or incomplete model result");
    return {
      value: choice.message.parsed,
      input: response.usage.prompt_tokens,
      output: response.usage.completion_tokens,
    };
  };
}
export function meter(
  store: Pick<Runtime, "read" | "publish">,
  start: string,
  cap: number,
  send: Transport,
  model = modelName,
): Model {
  const path = "data/meal-planner/spend/" + z.iso.date().parse(start) + ".json";
  function ledger() {
    return z.array(Charge).parse(store.read(path) ?? []);
  }
  return {
    async call<T>(req: Request<T>) {
      if (model !== modelName || !Number.isFinite(cap))
        throw Error("Unknown price or cap");
      const maxOutput = z.int().min(1).max(32000).parse(req.maxTokens);
      const cost = (i: number, o: number) =>
        (i * inputRate + o * outputRate) / 1e6;
      const entries = ledger();
      const record: Charge = Charge.parse({
        id: randomUUID(),
        purpose: req.purpose,
        model,
        inputRate,
        outputRate,
        maxInput,
        maxOutput,
        input: null,
        output: null,
        status: "reserved",
        usd: cost(maxInput, maxOutput),
      });
      const reservedUsd = entries.reduce(
        (total, c) => total + c.usd,
        record.usd,
      );
      trace({
        stage: "request",
        purpose: req.purpose,
        requestId: record.id,
        maxTokens: maxOutput,
        reservedUsd,
        cap,
      });
      if (reservedUsd > cap) throw Error("Weekly API cap exhausted");
      store.publish({ [path]: [...entries, record] });
      try {
        const result = await send(req, record.id);
        const input = z.int().min(0).max(maxInput).parse(result.input);
        const output = z.int().min(0).max(maxOutput).parse(result.output);
        const value = req.schema.parse(result.value);
        Object.assign(record, {
          status: "complete",
          input,
          output,
          usd: cost(input, output),
        });
        trace({
          stage: "complete",
          requestId: record.id,
          inputTokens: input,
          outputTokens: output,
        });
        return value;
      } catch (error) {
        record.status = "failed";
        throw error;
      } finally {
        const latest = ledger();
        const i = latest.findIndex(
          (c) => c.id === record.id && c.status === "reserved",
        );
        if (i < 0) throw Error("Lost usage reservation");
        latest[i] = record;
        store.publish({ [path]: latest });
      }
    },
  };
}
