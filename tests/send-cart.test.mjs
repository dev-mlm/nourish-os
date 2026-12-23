import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const url = "https://muse.invalid/cart?token=private-url";
const secret = "private-key";
const cart = '{ "cartId": "private-cart", "item": "café" }\n';

function run(t, { endpoint = url, token = secret, content = cart, mode = "204" } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "send-cart-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "data/output"), { recursive: true });
  if (content !== null) writeFileSync(join(cwd, "data/output/latest_cart.json"), content);
  const mock = `
    const timeout = AbortSignal.timeout;
    AbortSignal.timeout = ms => {
      if (ms <= 0 || ms > 60000) throw new Error("Invalid timeout");
      return timeout(1);
    };
    globalThis.fetch = async (url, { method, headers, redirect, signal, body }) => {
      console.log(JSON.stringify([String(url), method, headers, redirect, body.toString("base64")]));
      if (process.env.MODE === "timeout") {
        await new Promise(resolve => setTimeout(resolve, 15));
        signal.throwIfAborted();
        return new Response();
      }
      if (process.env.MODE === "network") throw new Error("private-key private-url");
      const status = Number(process.env.MODE);
      return new Response(status === 204 ? null : "private-response", { status });
    };
    await import("${new URL("../scripts/send-cart.mjs", import.meta.url).href}");
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", mock], {
    cwd, encoding: "utf8", timeout: 5000,
    env: { MUSE_WEBHOOK_URL: endpoint, MUSE_WEBHOOK_SECRET: token, MODE: mode },
  });
  assert.ifError(result.error);
  assert.doesNotMatch(result.stderr, /private-|muse\.invalid/);
  const calls = result.stdout.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  return { status: result.status, calls, error: result.stderr };
}

test("posts exact cart bytes once over HTTPS with Bearer authentication", t => {
  const result = run(t);
  assert.equal(result.status, 0, result.error);
  assert.deepEqual(result.calls, [[url, "POST", {
    "Content-Type": "application/json", Authorization: `Bearer ${secret}`,
  }, "error", Buffer.from(cart).toString("base64")]]);
});

test("no URL skips even without a cart or secret", t => {
  assert.deepEqual(run(t, { endpoint: "", token: "", content: null }), { status: 0, calls: [], error: "" });
});

test("invalid configuration or cart prevents sending", t => {
  for (const options of [
    { token: "" }, { endpoint: "http://muse.invalid" }, { endpoint: "private-url" },
    { content: null }, { content: "private-cart" }, { content: "{}" }, { content: '{"cartId":" "}' },
  ]) {
    const result = run(t, options);
    assert.equal(result.status, 1);
    assert.deepEqual(result.calls, []);
    assert.match(result.error, /MUSE_WEBHOOK_|latest_cart/);
  }
});

test("redirect, HTTP, network and timeout failures are redacted and never retried", t => {
  for (const mode of ["302", "401", "500", "network", "timeout"]) {
    const result = run(t, { mode });
    assert.equal(result.status, 1);
    assert.equal(result.calls.length, 1);
    assert.match(result.error, /Muse delivery failed/);
  }
});
