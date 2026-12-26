import { createHash } from "node:crypto";
import {
  lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { digest } from "../meal-planner/contracts/index.js";
import { fontCss } from "./fonts.js";
import { loadApprovedWeek } from "./index.js";
import { renderApprovedWeek } from "./pdf.js";

const require = createRequire(import.meta.url);
const source = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const templateVersion = digest(["template.ts", "formatter.ts", "styles.css"].map(source));
const core = dirname(require.resolve("playwright-core/package.json"));
const rendererVersion = digest({
  templateVersion,
  renderer: source("pdf.ts"),
  fonts: digest(fontCss),
  playwright: require("playwright/package.json").version,
  browsers: readFileSync(join(core, "browsers.json"), "utf8"),
  pdfLib: require("pdf-lib/package.json").version,
});

type Snapshot = ReturnType<typeof loadApprovedWeek>;

export function metadata({ start, planId, revision, digest, cards }: Snapshot) {
  const slots = cards.map(({ slot }) => slot.id);
  // The planner ID schema excludes path separators. Also reject collisions
  // on case-insensitive filesystems and the reserved combined filename.
  const names = ["weekly-recipes", ...slots].map((id) => id.toLowerCase());
  if (new Set(names).size !== names.length) throw Error("Conflicting PDF filenames");
  return { start, planId, revision, digest, templateVersion, rendererVersion, slots };
}

type Metadata = ReturnType<typeof metadata>;
const checksum = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

export function verified(dir: string, meta: Metadata) {
  if (!stat(dir)?.isDirectory()) return false;
  const files = ["weekly-recipes.pdf", ...meta.slots.map((id) => id + ".pdf")];
  if (readdirSync(dir).length !== files.length + 1) return false;
  const manifest = join(dir, "manifest.json");
  if (!stat(manifest)?.isFile()) return false;
  const checksums: Record<string, string> = {};
  for (const name of files) {
    const path = join(dir, name);
    if (!stat(path)?.isFile()) return false;
    const bytes = readFileSync(path);
    if (bytes.toString("ascii", 0, 5) !== "%PDF-") return false;
    checksums[name] = checksum(bytes);
  }
  try {
    return digest(JSON.parse(readFileSync(manifest, "utf8"))) === digest({ ...meta, checksums });
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

function ensureDirectory(path: string) {
  if (!stat(path)) mkdirSync(path, { recursive: true });
  if (!stat(path)?.isDirectory()) throw Error("Unsafe export directory");
}

// SQLite's OS lock is released even on abrupt process termination. Poll
// asynchronously so another export in this process can finish its browser work.
async function lock(db: DatabaseSync) {
  db.exec("PRAGMA busy_timeout = 0");
  for (;;) {
    try {
      db.exec("BEGIN IMMEDIATE");
      return;
    } catch (error) {
      if ((error as { errcode?: number }).errcode !== 5) throw error;
      await delay(150);
    }
  }
}

export async function exportWeek(start: string, expectedDigest?: string) {
  if (!z.iso.date().safeParse(start).success) throw Error("Expected week YYYY-MM-DD");
  const meta = metadata(loadApprovedWeek(start));
  if (expectedDigest !== undefined && meta.digest !== expectedDigest)
    throw Error("Approval changed before export");
  const week = join("data", "recipe-cards", start);
  for (const path of ["data", "data/recipe-cards", week]) ensureDirectory(path);
  const lockPath = join(week, ".export.sqlite");
  if (stat(lockPath)?.isSymbolicLink()) throw Error("Unsafe lock path");
  const db = new DatabaseSync(lockPath);
  const stage = join(week, ".staging");
  const directory = join(week, meta.digest, rendererVersion);
  function recheck() {
    if (loadApprovedWeek(start).digest !== meta.digest)
      throw Error("Approved plan changed during export");
  }
  try {
    await lock(db);
    try {
      rmSync(stage, { recursive: true, force: true });
      ensureDirectory(dirname(directory));
      if (verified(directory, meta)) {
        recheck();
        return { directory, reused: true };
      }
      const batch = await renderApprovedWeek(start);
      if (batch.digest !== meta.digest) throw Error("Approved plan changed before rendering");
      mkdirSync(stage);
      const checksums: Record<string, string> = {};
      function write(name: string, bytes: Uint8Array) {
        writeFileSync(join(stage, name), bytes, { flag: "wx" });
        checksums[name] = checksum(bytes);
      }
      write("weekly-recipes.pdf", batch.weekly);
      for (const card of batch.individuals) write(card.slotId + ".pdf", card.bytes);
      writeFileSync(join(stage, "manifest.json"), JSON.stringify({ ...meta, checksums }, null, 2) + "\n");
      if (!verified(stage, meta)) throw Error("Incomplete staged export");
      recheck();
      // Only an invalid set at this exact key can be replaced. All other
      // revisions and renderer versions stay available throughout the retry.
      if (stat(directory)) rmSync(directory, { recursive: true, force: true });
      renameSync(stage, directory);
      return { directory, reused: false };
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  } finally {
    db.close();
  }
}
