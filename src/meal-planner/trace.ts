import { AsyncLocalStorage } from "node:async_hooks";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Issue, Plan, Purpose } from "./contracts/index.js";

type Event =
  | {
      stage: "grocery";
      reason: "split" | "quantity-error";
      ingredient: string;
      units: string[];
      preferredUnit: string;
      packageUnit?: string;
    }
  | { stage: "menu-conflict"; conflicts: { slot: string; reason: string }[] }
  | {
      stage: "repair-batch";
      round: number;
      batch: number;
      slots: {
        slot: string;
        action: string;
        rules: string[];
        fields: string[];
      }[];
    }
  | {
      stage: "repair-outcome";
      round: number;
      persistent: number;
      cleared: number;
      introduced: number;
      stalled: string[];
    }
  | { stage: "attempt"; purpose: Purpose; batch: number; attempt: number }
  | { stage: "allocation"; reason: string; slot: string }
  | {
      stage: "mismatch";
      unknownFavoriteSlots?: string[];
      missing?: string[];
      duplicate?: string[];
      unexpected?: number;
      received?: number;
    }
  | {
      stage: "request";
      purpose: Purpose;
      maxTokens: number;
      requestId: string;
      reservedUsd: number;
      cap: number;
    }
  | {
      stage: "complete";
      requestId: string;
      inputTokens: number;
      outputTokens: number;
    }
  | {
      stage: "validation";
      errors: { code: string; scope: string; slots: number[] }[];
      meals: {
        group: number;
        version: number;
        lines: number;
        components: number;
      }[];
    };

const active = new AsyncLocalStorage<Event[]>();
export function trace(event: Event) {
  active.getStore()?.push(event);
}

// Only generated calendar IDs may be exported. Unexpected model IDs are opaque.
export function calendarSlot(id: string) {
  return /^\d{4}-\d\d-\d\d-(breakfast|lunch|dinner|snack-\d+)$/.test(id)
    ? id
    : "unknown";
}

export function traceValidation(plan: Plan, issues: Issue[]) {
  if (!active.getStore()) return;
  const groups = new Map<string, number>();
  trace({
    stage: "validation",
    meals: plan.meals.map(({ recipe }) => {
      if (!groups.has(recipe.id)) groups.set(recipe.id, groups.size);
      return {
        group: groups.get(recipe.id)!,
        version: recipe.version,
        lines: recipe.lines.length,
        components: recipe.components.length,
      };
    }),
    // Codes and scopes come from local validation. Never copy issue messages.
    errors: issues
      .filter((i) => i.severity === "error")
      .map(({ code, scope, slotIds }) => ({
        code,
        scope,
        slots: slotIds.map((id) =>
          plan.meals.findIndex((m) => m.slotId === id),
        ),
      })),
  });
}

const known = new Set([
  "Config changed. Regenerate.",
  "Previous paid attempt. Use regenerate.",
  "Missing OPENAI_API_KEY",
  "Weekly API cap exhausted",
  "Existing plan protected",
  "Shopping cutoff passed",
  "Draft invalid after two repair rounds",
  "Menu repeats a recent meal or dinner",
  "Invalid ingredient allocation",
  "Incomplete, duplicate or unexpected slot response",
  "Conflicting recipe version",
  "Refused or incomplete model result",
  "Checkout changed. Retry from current branch.",
  "Lost usage reservation",
  "Unknown price or cap",
  "Unknown favorite",
  "Duplicate replacement",
  "Configuration requires correction",
  "Approval required",
  "Publication conflict",
  "Invalid retail amount",
  "Incomplete package size",
  "Incompatible retail units",
  "Retail amount out of range",
  "Ambiguous preference alias",
  "Conflicting pantry and purchase classifications",
  "Missing or changed approved input",
]);
export function safeReason(error: unknown) {
  if (!(error instanceof Error)) return;
  if (
    known.has(error.message) ||
    /^Invalid or incomplete (menu|components|recipes|options|repair) response$/.test(
      error.message,
    )
  )
    return error.message;
}

function failure(error: unknown) {
  const status =
    error instanceof Error && "status" in error ? error.status : undefined;
  return {
    reason:
      safeReason(error) ??
      (error instanceof z.ZodError
        ? "Schema validation failed"
        : "Unclassified failure"),
    httpStatus: typeof status === "number" ? status : undefined,
    schema:
      error instanceof z.ZodError
        ? error.issues.map((i) => ({
            code: i.code,
            indices: i.path.filter((p) => typeof p === "number"),
          }))
        : undefined,
    // Keep only source locations, never exception text, absolute paths or arguments.
    locations:
      error instanceof Error
        ? Array.from(
            (error.stack ?? "").matchAll(
              /\/src\/meal-planner\/([a-z/-]+\.ts:\d+:\d+)/g,
            ),
            (m) => m[1],
          ).slice(0, 8)
        : [],
  };
}

export async function withDiagnostics<T>(
  directory: string | undefined,
  operation: string,
  execute: () => Promise<T>,
) {
  if (!directory) return execute();
  const events: Event[] = [];
  try {
    return await active.run(events, execute);
  } catch (error) {
    try {
      const report = { version: 1, operation, events, failure: failure(error) };
      writeFileSync(
        join(directory, "planner-diagnostics.json"),
        JSON.stringify(report, null, 2) + "\n",
        { flag: "wx", mode: 0o600 },
      );
    } catch {
      console.warn("Unable to write planner diagnostics.");
    }
    throw error;
  }
}
