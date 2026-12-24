import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Runtime } from "../contracts/index.js";

// Run in a disposable, clean checkout. Each checkpoint is a compare-and-swap
// against the branch head. A racing write requires a fresh run from origin.
export function checkout(branch: string): Pick<Runtime, "read" | "publish"> {
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  const ref = "refs/heads/" + branch;
  git("check-ref-format", ref);
  let base = git("rev-parse", "HEAD");
  function current() {
    if (
      git("status", "--porcelain") ||
      git("rev-parse", "HEAD") !== base ||
      git("ls-remote", "--exit-code", "origin", ref).split("\t")[0] !== base
    )
      throw Error("Checkout changed. Retry from current branch.");
  }
  current();
  function safe(path: string) {
    if (!/^data\/[a-zA-Z0-9_/-]+\.json$/.test(path))
      throw Error("Unexpected data path");
    let current = "";
    for (const part of path.split("/")) {
      current = current ? current + "/" + part : part;
      if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error("Unsafe data link");
    }
  }
  return {
    read(path) {
      safe(path);
      return lstatSync(path, { throwIfNoEntry: false })
        ? JSON.parse(readFileSync(path, "utf8"))
        : undefined;
    },
    publish(files) {
      current();
      const paths = Object.keys(files);
      for (const path of paths) {
        safe(path);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(files[path], null, 2) + "\n");
      }
      git("add", "--", ...paths);
      if (!git("diff", "--cached", "--name-only")) return;
      git(
        "-c",
        "user.name=meal-planner",
        "-c",
        "user.email=bot@users.noreply.github.com",
        "commit",
        "-m",
        "chore(planner): checkpoint weekly planning",
        "--only",
        "--",
        ...paths,
      );
      git("push", "origin", "HEAD:" + ref);
      base = git("rev-parse", "HEAD");
    },
  };
}
