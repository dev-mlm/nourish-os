import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { meter, openAI } from "../../../src/meal-planner/integration/meter.ts";
import { fake, week } from "../fixtures/index.mjs";
const request = { purpose: "menu", schema: z.string(), maxTokens: 100 };
test("reserve before IO, stop on ambiguity, reject missing key and unknown prices", async () => {
  const files = {},
    store = fake([], files);
  let calls = 0;
  const send = async () => {
    calls++;
    assert.equal(Object.values(files)[0].at(-1).status, "reserved");
    throw Error("timeout");
  };
  assert.throws(() => openAI(""), /Missing/);
  await assert.rejects(
    meter(store, week.start, 1, send, "unknown").call(request),
    /Unknown/,
  );
  await assert.rejects(meter(store, week.start, 0, send).call(request), /cap/);
  const model = meter(store, week.start, 0.5, send);
  await assert.rejects(model.call(request), /timeout/);
  await assert.rejects(model.call(request), /cap/);
  assert.equal(calls, 1);
  assert.equal(Object.values(files)[0][0].status, "failed");
});
test("overlapping calls count reservations until settled", async () => {
  const files = {},
    store = fake([], files);
  const model = meter(store, week.start, 0.5, async () => ({
    input: 100,
    output: 50,
    value: "ok",
  }));
  const pending = model.call(request);
  await assert.rejects(model.call(request), /cap/);
  assert.equal(await pending, "ok");
  assert.equal(Object.values(files)[0][0].usd, 0.0003);
  assert.equal(await model.call(request), "ok");
});
