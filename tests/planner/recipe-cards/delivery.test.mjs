import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { checkDelivery, renderDelivery } from "../../../src/recipe-cards/delivery.ts";
import { transition } from "../../../src/meal-planner/review/index.ts";
import { digest } from "../../../src/meal-planner/contracts/index.ts";
import { approve, review, week, plan } from "../fixtures/index.mjs";
import { plannerRemote } from "./remote.mjs";

const env = {
  GH_TOKEN: "test", GITHUB_API_URL: "https://example.invalid", GITHUB_REPOSITORY: "test/repo",
  DEFAULT_BRANCH: "main", GITHUB_RETENTION_DAYS: "30", WEEK: week.start,
  GITHUB_EVENT_NAME: "repository_dispatch",
};
const repo = { id: 1, private: true, visibility: "private", default_branch: "main" };

const publicRepo = { ...repo, private: false, visibility: "public" };
const publicEnv = { ...env, RECIPE_CARDS_ALLOW_PUBLIC: "true" };

test("public artifacts require explicit consent and the default branch", async () => {
  for (const setting of [undefined, "false", "1"]) {
    await assert.rejects(checkDelivery({ ...env, RECIPE_CARDS_ALLOW_PUBLIC: setting },
      async () => Response.json(publicRepo)), /RECIPE_CARDS_ALLOW_PUBLIC/);
  }
  await assert.rejects(checkDelivery(publicEnv, async () =>
    Response.json({ ...publicRepo, default_branch: "other" })), /default branch/);
  await assert.rejects(checkDelivery(publicEnv, async () =>
    Response.json({ ...repo, private: false })), /visibility/);
});

test("rejects short retention and inaccessible artifacts", async () => {
  await assert.rejects(checkDelivery({ ...env, GITHUB_RETENTION_DAYS: "6" }), /retention/);
  await assert.rejects(checkDelivery(env, async () => new Response("", { status: 403 })), /403/);
});

test("approved replacement, independent retry and cross-run archive verification", async (t) => {
  const { save, commit } = plannerRemote(t);
  const candidate = {
    ...plan, revision: 2, week: { ...week, slots: [week.slots[0]] },
    meals: [{ ...plan.meals[0], recipe: { ...plan.meals[0].recipe, title: "Replacement" } }],
  };
  const identity = { start: week.start, planId: plan.id, revision: 2, digest: digest(candidate) };
  save(transition({ ...review, plan: candidate }, {
    ...approve, revision: 2, digest: identity.digest,
  }, new Date(week.trigger)));
  commit();
  const state = () => readFileSync("data/meal-planner/state.json", "utf8");
  const before = state();
  let artifacts = [];
  let zip;
  let repository = repo;
  const api = async (url) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/test/repo")) return Response.json(repository);
    if (path.endsWith("/actions/artifacts")) return Response.json({ artifacts });
    if (path.endsWith("/runs/42")) return Response.json({
      event: "repository_dispatch", path: ".github/workflows/meal-planner.yml",
      html_url: "https://example.invalid/runs/42",
    });
    if (path.endsWith("/99/zip")) return new Response(zip);
    assert.fail(path);
  };
  await assert.rejects(checkDelivery(env, api), /signal/);
  await assert.rejects(checkDelivery({ ...env, APPROVAL: JSON.stringify(approve) }, api), /signal/);
  const approved = { ...env, APPROVAL: JSON.stringify(identity) };
  assert.ok((await checkDelivery(approved, api)).render);
  repository = publicRepo;
  const auto = { ...publicEnv, APPROVAL: approved.APPROVAL };
  await assert.rejects(checkDelivery({ ...auto, APPROVAL: "" }, api), /signal/);
  const { key, render } = await checkDelivery(auto, api);
  assert.ok(render);
  await assert.rejects(renderDelivery({ ...auto, EXPECTED_KEY: "old" }), /key/);
  const launch = t.mock.method(chromium, "launch", async () => { throw Error("PDF failure"); });
  await assert.rejects(renderDelivery({ ...auto, EXPECTED_KEY: key }), /PDF failure/);
  launch.mock.restore();
  assert.equal(state(), before);
  const manual = { ...publicEnv, GITHUB_EVENT_NAME: "workflow_dispatch", EXPECTED_KEY: key };
  const directory = await renderDelivery(manual);
  const archive = () => execFileSync("zip", ["-q", "-", "manifest.json", "weekly-recipes.pdf",
    week.slots[0].id + ".pdf"], { cwd: directory });
  zip = archive();
  writeFileSync(directory + "/weekly-recipes.pdf", "%PDF-modified");
  const altered = archive();
  rmSync("data/recipe-cards", { recursive: true });
  artifacts = [{
    name: key, id: 99, expires_at: "2099-01-01T00:00:00Z", expired: false,
    workflow_run: { id: 42, head_branch: "main", head_repository_id: 1 },
  }];
  assert.deepEqual(await checkDelivery(auto, api), {
    render: false, key, url: "https://example.invalid/runs/42/artifacts/99",
  });
  assert.equal((await checkDelivery(manual, api)).render, false);
  artifacts[0].expired = true;
  assert.equal((await checkDelivery(auto, api)).render, true);
  artifacts[0].expired = false;
  zip = altered;
  assert.equal((await checkDelivery(auto, api)).render, true);
  zip = Buffer.from("damaged");
  assert.equal((await checkDelivery(auto, api)).render, true);
  assert.equal(state(), before);
});
