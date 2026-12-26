import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { loadApprovedWeek } from "./index.js";
import { exportWeek, metadata, verified } from "./export.js";

type Meta = ReturnType<typeof metadata>;
const key = (m: Meta) => `recipes-${m.start}-${m.digest}-${m.rendererVersion}`;

function current(env: NodeJS.ProcessEnv) {
  const start = z.iso.date().parse(env.WEEK);
  const meta = metadata(loadApprovedWeek(start));
  if (env.GITHUB_EVENT_NAME === "repository_dispatch") {
    const approval = JSON.parse(env.APPROVAL || "null");
    if (approval?.start !== start || approval.planId !== meta.planId ||
        approval.revision !== meta.revision || approval.digest !== meta.digest)
      throw Error("Approval signal no longer matches the current plan");
  } else if (env.GITHUB_EVENT_NAME !== "workflow_dispatch") {
    throw Error("Unexpected delivery trigger");
  }
  return meta;
}

function validArchive(bytes: ArrayBuffer, meta: Meta) {
  const dir = mkdtempSync(join(tmpdir(), "recipe-check-"));
  try {
    const script = fileURLToPath(new URL("../../scripts/inspect-card-archive.py", import.meta.url));
    const result = spawnSync("python3", [script, dir], { input: Buffer.from(bytes) });
    if (result.error) throw result.error;
    if (result.status === 1) return false;
    if (result.status !== 0) throw Error("Archive inspection failed");
    return verified(dir, meta);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function checkDelivery(env: NodeJS.ProcessEnv, request = fetch) {
  if (!env.GH_TOKEN || !env.GITHUB_REPOSITORY || !env.GITHUB_API_URL ||
      !/^\d+$/.test(env.GITHUB_RETENTION_DAYS ?? "") || Number(env.GITHUB_RETENTION_DAYS) < 7)
    throw Error("Require Actions read access and at least seven days of retention");
  async function api(path: string) {
    const response = await request(`${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}${path}`, {
      headers: { Authorization: `Bearer ${env.GH_TOKEN}` },
    });
    if (!response.ok) throw Error(`Artifact access failed (HTTP ${response.status})`);
    return response;
  }
  const repo = await (await api("")).json();
  if (!env.DEFAULT_BRANCH || repo.default_branch !== env.DEFAULT_BRANCH)
    throw Error("Recipe delivery requires the default branch");
  if (repo.visibility === "public" && repo.private === false) {
    if (env.RECIPE_CARDS_ALLOW_PUBLIC !== "true")
      throw Error("Public recipe downloads require RECIPE_CARDS_ALLOW_PUBLIC=true");
  } else if (repo.visibility !== "private" || repo.private !== true) {
    throw Error("Unsupported or inconsistent repository visibility");
  }
  const meta = current(env);
  const name = key(meta);
  for (let page = 1; ; page++) {
    const { artifacts } = await (await api(
      `/actions/artifacts?name=${name}&per_page=100&page=${page}`,
    )).json();
    for (const item of artifacts) {
      if (item.name !== name || item.expired || !(Date.parse(item.expires_at) > Date.now()) ||
          item.workflow_run?.head_repository_id !== repo.id ||
          item.workflow_run.head_branch !== repo.default_branch) continue;
      const run = await (await api(`/actions/runs/${item.workflow_run.id}`)).json();
      if (!(run.path === ".github/workflows/meal-planner.yml" && run.event === "repository_dispatch") &&
          !(run.path === ".github/workflows/recipe-cards.yml" && run.event === "workflow_dispatch")) continue;
      const archive = await api(`/actions/artifacts/${item.id}/zip`);
      if (validArchive(await archive.arrayBuffer(), meta)) {
        if (key(current(env)) !== name) throw Error("Approval changed during verification");
        return { key: name, render: false, url: `${run.html_url}/artifacts/${item.id}` };
      }
    }
    if (artifacts.length < 100) return { key: name, render: true };
  }
}

export async function renderDelivery(env: NodeJS.ProcessEnv) {
  const meta = current(env);
  if (key(meta) !== env.EXPECTED_KEY) throw Error("Changed recipe export key");
  const { directory } = await exportWeek(meta.start, meta.digest);
  if (key(current(env)) !== env.EXPECTED_KEY || !verified(directory, meta))
    throw Error("Export no longer matches approval");
  return directory;
}
