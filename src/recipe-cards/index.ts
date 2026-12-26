import { execFileSync } from "node:child_process";
import { statePath } from "../meal-planner/integration/state.js";
import { selectApprovedWeek } from "./selection.js";

// Run in a trusted planner checkout. Pin the remote default branch tip so
// local edits, feature branches and stale tracking refs cannot grant approval.
export function loadApprovedWeek(start: string) {
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const tip = git("ls-remote", "--exit-code", "origin", "HEAD").trim();
  const commit = /^([0-9a-f]{40}|[0-9a-f]{64})\s+HEAD$/.exec(tip)?.[1];
  if (!commit) throw Error("Cannot verify planner default branch");
  // Fail closed if the checkout has not fetched the current commit.
  const state = JSON.parse(git("show", commit + ":" + statePath));
  return selectApprovedWeek(state, start);
}
