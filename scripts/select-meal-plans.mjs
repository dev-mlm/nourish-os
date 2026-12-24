import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";

const directory = "data/meal-plans/";

function git(...args) {
  return execFileSync("git", args, { maxBuffer: 16 * 1024 * 1024 });
}

function changedPaths({ before, after }) {
  for (const id of [before, after]) {
    if (typeof id !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(id)) {
      throw new Error("Invalid push commit ID");
    }
  }
  if (/^0+$/.test(after)) return [];
  const tip = after + "^{commit}";
  // A new branch adds every file. Disabling rename detection makes a move
  // appear as a deletion and an addition, including moves across directories.
  const output = /^0+$/.test(before)
    ? git("ls-tree", "-rz", "--name-only", tip, "--", directory)
    : git("diff", "--no-renames", "--name-only", "-z", "--diff-filter=AM",
        before + "^{commit}", tip, "--", directory);

  const names = new TextDecoder("utf-8", { fatal: true }).decode(output);
  return [...new Set(names.split("\0").filter(Boolean))];
}

function eligible(file) {
  if (typeof file !== "string" || !file.startsWith(directory) ||
      file.trim() !== file || /\p{Cc}/u.test(file)) {
    throw new Error("Unsafe meal plan path");
  }

  const components = file.split("/");
  if (components.some(part => !part || part === "." || part === "..")) {
    throw new Error("Invalid meal plan path component");
  }
  if (file.endsWith(".gitkeep")) return false;

  let current = "";
  for (const part of components) {
    current = current ? current + "/" + part : part;
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return false;
    if (stat.isSymbolicLink()) throw new Error("Symbolic links are not allowed");
    if (current === file) {
      if (!stat.isFile()) return false;
      // Structured plans are published with their cart by the approval job.
      // This also excludes history on a new branch and truncated planner files.
      const text = readFileSync(file, "utf8");
      if (/nourish-week-v|["']configDigest["']\s*:/.test(text)) return false;
      return true;
    }
    if (!stat.isDirectory()) return false;
  }
}

function select(eventName, event) {
  if (eventName === "push") return changedPaths(event).filter(eligible);
  if (eventName === "workflow_dispatch") {
    const file = event.inputs?.meal_plan;
    if (!eligible(file)) throw new Error("Missing or ineligible manual meal plan");
    return [file];
  }
  throw new Error("Unsupported GitHub event");
}

try {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const files = select(process.env.GITHUB_EVENT_NAME, event);
  if (files.length) process.stdout.write(files.join("\n") + "\n");
} catch (error) {
  console.error("Meal plan selection failed:", error.message);
  process.exitCode = 1;
}
