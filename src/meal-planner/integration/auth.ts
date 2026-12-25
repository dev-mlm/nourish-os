import { z } from "zod";
import { Event } from "../contracts/index.js";
export function authorize(env: NodeJS.ProcessEnv, body: unknown) {
  if (env.GITHUB_EVENT_NAME === "schedule") {
    const branch = env.DEFAULT_BRANCH;
    if (
      !branch ||
      env.GITHUB_ACTIONS !== "true" ||
      env.PLANNER_ENABLED !== "true" ||
      env.PLANNER_AUTO_ENABLED !== "true" ||
      env.GITHUB_REF !== "refs/heads/" + branch
    )
      throw Error("Unauthorized schedule");
    return { branch, action: "tick" as const };
  }
  const event = z
    .object({
      repository: z.object({
        default_branch: z.string().min(1),
        id: z.int().positive(),
      }),
      sender: z.object({ id: z.int().positive(), login: z.string().min(1) }),
      action: z.string().optional(),
      client_payload: z.unknown().optional(),
      inputs: z.unknown().optional(),
    })
    .parse(body);
  const branch = event.repository.default_branch;
  if (
    env.GITHUB_ACTIONS !== "true" ||
    env.PLANNER_ENABLED !== "true" ||
    env.GITHUB_REF !== "refs/heads/" + branch ||
    String(event.repository.id) !== env.GITHUB_REPOSITORY_ID ||
    String(event.sender.id) !== env.GITHUB_ACTOR_ID ||
    env.GITHUB_ACTOR !== event.sender.login ||
    env.GITHUB_TRIGGERING_ACTOR !== env.GITHUB_ACTOR
  )
    throw Error("Unauthorized runner");
  switch (env.GITHUB_EVENT_NAME) {
    case "repository_dispatch": {
      if (
        event.action !== "muse-meal-planner" ||
        env.MUSE_ACTOR_ID !== env.GITHUB_ACTOR_ID
      )
        throw Error("Unauthorized Muse sender");
      const { event: payload } = z
        .strictObject({ event: Event })
        .parse(event.client_payload);
      return {
        branch,
        action: "event" as const,
        payload,
        diagnostics: env.PLANNER_MUSE_DIAGNOSTICS === "true",
      };
    }
    case "workflow_dispatch": {
      const { operation, diagnostics } = z
        .strictObject({
          diagnostics: z.enum(["true", "false"]).optional(),
          operation: z.enum([
            "run-now",
            "dry-run",
            "regenerate",
            "recover",
            "tick",
          ]),
        })
        .parse(event.inputs);
      return { branch, action: operation, diagnostics: diagnostics === "true" };
    }
    default:
      throw Error("Unsupported event");
  }
}
