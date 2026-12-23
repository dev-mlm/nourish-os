import { readFile } from "node:fs/promises";

async function sendCart() {
  const { MUSE_WEBHOOK_URL: url, MUSE_WEBHOOK_SECRET: secret } = process.env;
  if (!url) return;
  if (!secret?.trim()) throw new Error("MUSE_WEBHOOK_SECRET is required for Muse delivery.");

  const endpoint = URL.parse(url);
  if (endpoint?.protocol !== "https:" || endpoint.username || endpoint.password) {
    throw new Error("MUSE_WEBHOOK_URL must be an HTTPS endpoint without embedded credentials.");
  }

  let body;
  try {
    body = await readFile("data/output/latest_cart.json");
    const cart = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    if (typeof cart?.cartId !== "string" || !cart.cartId.trim()) throw new Error();
  } catch {
    throw new Error("Expected a readable latest_cart.json with a nonempty cartId.");
  }

  // Parser and network errors may contain sensitive values. Report only fixed messages.
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new Error("Muse delivery failed or timed out.");
  });
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw new Error(`Muse delivery failed (HTTP ${response.status}).`);
}

sendCart().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
