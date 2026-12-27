import { calendarSlot, trace, traceValidation } from "../trace.js";
import { RecipeCatalog } from "../generation/identity.js";
import { diagnostics, repairOutcome } from "./diagnostics.js";
import { z } from "zod";
import {
  digest,
  Plan,
  Review,
  Evidence,
  type Ports,
  type Runtime,
  type Meal,
  type Issue,
  type RepairHistory,
  type Model,
} from "../contracts/index.js";
import { localMidnight } from "../policy/index.js";
import type { StoredPreference } from "../../schema.js";

import { root, statePath, State } from "./state.js";
export { root };

export type Action =
  | "run-now"
  | "tick"
  | "dry-run"
  | "regenerate"
  | "recover"
  | "event";
const errors = (issues: Issue[]) => issues.some((i) => i.severity === "error");

export async function run(
  rt: Runtime,
  p: Ports,
  action: Action,
  raw?: unknown,
) {
  const now = rt.now();
  const config = p.parseConfig(rt.read(root + "config.json"));
  const state = State.parse(
    rt.read(statePath) ?? {
      version: 1,
      reviews: [],
      memory: { feedback: [], favorites: [] },
      completed: [],
    },
  );
  const { reviews } = state;
  // Seed old v1 state from existing reviews. Retain fingerprints even when
  // regeneration replaces a draft or selection discards the other options.
  const book = new RecipeCatalog(state.recipeVersions, state.memory.favorites);
  function remember(review: Review, includeOptions = false) {
    for (const { recipe } of review.plan.meals) book.remember(recipe);
    if (includeOptions)
      for (const option of review.options)
        for (const { recipe } of option.meals) book.remember(recipe);
  }
  for (const r of reviews) remember(r);
  const accepted = reviews.filter((r) => r.published).map((r) => r.plan);
  function view(r: Review) {
    return root + "views/" + r.plan.week.start + ".json";
  }
  function save(r: Review, extra: Record<string, unknown> = {}) {
    Review.parse(r);
    remember(r, event?.type === "veto");
    state.recipeVersions = book.snapshot();
    rt.publish({
      ...extra,
      [statePath]: state,
      [view(r)]: p.buildMuseView(r, rt.now()),
    });
  }
  if (action === "tick") {
    const updates: Record<string, unknown> = {};
    for (const r of reviews) {
      const next = p.buildMuseView(r, now);
      if (digest(rt.read(view(r)) ?? null) !== digest(next))
        updates[view(r)] = next;
    }
    if (Object.keys(updates).length) rt.publish(updates);
  }
  const event = action === "event" ? p.parseEvent(raw) : undefined;
  if (event) {
    const seen = reviews
      .flatMap((r) => r.events)
      .find((e) => e.eventId === event.eventId);
    if (seen) {
      if (digest(seen) !== digest(event)) throw Error("Conflicting event ID");
      return "duplicate";
    }
  }
  const target = event
    ? reviews.find((r) => r.plan.id === event.planId)
    : action === "recover"
      ? reviews.find(
          (r) =>
            r.approval &&
            !r.published &&
            Date.parse(r.expiresAt) > now.getTime(),
        )
      : undefined;
  if (event && !target) throw Error("Unknown plan");
  if (action === "recover" && !target) return "idle";
  if (event?.type === "feedback" && target) {
    const next = p.transition(target, event, now);
    state.memory = p.reduceFeedback(state.memory, event, target.plan);
    Object.assign(target, next);
    save(target);
    return "feedback";
  }
  let week = target?.plan.week ?? p.resolveWeek(config, now);
  // The scheduled catch-up window can overlap shopping day. Manual runs
  // should offer the next reviewable week without reopening expired plans.
  if (
    (action === "run-now" || action === "regenerate" || action === "dry-run") &&
    now >= localMidnight(week.shopping, config.zone)
  ) {
    week = p.resolveWeek(
      config,
      new Date(Date.parse(week.trigger) + 86_400_000),
    );
  }
  const { start } = week;
  const old = target ?? reviews.find((r) => r.plan.week.start === start);
  const expiry = localMidnight(week.shopping, config.zone);
  // A paid attempt, including a crashed run, requires explicit regeneration.
  const attempted = rt.read(root + "spend/" + start + ".json") !== undefined;
  const due =
    !attempted &&
    p.isDue(
      week,
      now,
      reviews.map((r) => r.plan.week.start),
    ) &&
    now < expiry;
  if (action === "dry-run")
    return { week, due, expiresAt: expiry.toISOString() };
  if (action === "tick" && !due) return "idle";
  if (action === "run-now") {
    if (old?.published) return "already published";
    if (old && old.plan.configDigest !== digest(config))
      throw Error("Config changed. Regenerate.");
    if (old?.approval) return "approval recorded, use recover";
    if (old) return "existing review";
    if (attempted) throw Error("Previous paid attempt. Use regenerate.");
  }
  if (old?.published || state.completed.some((c) => c.start === start))
    throw Error("Already published");
  if (now >= expiry) throw Error("Shopping cutoff passed");
  if (target && target.plan.configDigest !== digest(config))
    throw Error("Config changed. Regenerate.");
  const path = "data/meal-plans/" + start + ".json";
  if (rt.read(path) !== undefined) throw Error("Existing plan protected");
  // Resolve from the saved trigger, including for reviews after the catch-up window.
  if (
    target &&
    digest(p.resolveWeek(config, new Date(week.trigger))) !== digest(week)
  )
    throw Error("Schedule changed");
  const context = p.buildContext(config, start, accepted, state.memory);
  const model: Model = {
    call: (req) => rt.model(start, config.apiUSD).call(req),
  };
  const input = {
    config,
    week,
    context,
    model,
    recipeVersions: book.snapshot(),
  };
  const checks = {
    config,
    week,
    context,
    evidence: Evidence.parse(rt.read(root + "evidence.json") ?? []),
    similarityKey: p.similarityKey,
  };
  const validate = (plan: Plan) => {
    const issues = p.validatePlan(plan, checks);
    for (const { recipe, slotId } of plan.meals) {
      if (
        reviews.some((r) =>
          r.plan.meals.some(
            (m) =>
              m.recipe.id === recipe.id &&
              m.recipe.version === recipe.version &&
              digest(m.recipe) !== digest(recipe),
          ),
        )
      )
        issues.push({
          code: "version",
          path: slotId,
          message: "Recipe version already used. Assign a new version.",
          severity: "error",
          scope: "recipes",
          slotIds: [slotId],
        });
    }
    traceValidation(plan, issues);
    return issues;
  };
  function revision(meals: Meal[]) {
    return Plan.parse({
      kind: "nourish-week-v1",
      id: old?.plan.id ?? "week-" + start,
      revision: (old?.plan.revision ?? 0) + 1,
      configDigest: digest(config),
      generatedAt: rt.now().toISOString(),
      week,
      meals,
    });
  }
  if (!target) {
    const menu = await p.generateMenu(input);
    const notes = await p.planComponents(input, menu);
    let plan = revision(await p.generateRecipes(input, menu, notes));
    let issues = validate(plan);
    let history: RepairHistory | undefined;
    for (let i = 0; i < 2 && errors(issues); i++) {
      if (rt.now() >= expiry) throw Error("Shopping cutoff passed");
      console.warn(
        "Planner validation before repair",
        JSON.stringify({
          round: i + 1,
          issues: diagnostics(plan, issues),
        }),
      );
      const previous = plan;
      const before = issues;
      plan = revision(await p.repair(input, plan, issues, history));
      issues = validate(plan);
      const outcome = repairOutcome(before, issues);
      history = { previous, stalled: outcome.stalled };
      const report = {
        round: i + 1,
        ...outcome,
        stalled: outcome.stalled.map(calendarSlot),
      };
      trace({ stage: "repair-outcome", ...report });
      console.info("Planner repair outcome", JSON.stringify(report));
    }
    if (rt.now() >= expiry) throw Error("Shopping cutoff passed");
    if (errors(issues)) {
      const error = Object.assign(
        new Error("Draft invalid after two repair rounds"),
        {
          validationIssues: diagnostics(plan, issues),
        },
      );
      throw error;
    }
    const next = Review.parse({
      plan,
      issues,
      events: old?.events ?? [],
      expiresAt: expiry.toISOString(),
      approval: null,
      veto: null,
      options: [],
      explanation: "",
      published: false,
    });
    if (old) Object.assign(old, next);
    else reviews.push(next);
    save(next);
    return "draft";
  }
  const { plan } = target;
  if (event?.type === "veto") {
    // Record the household decision before making a fallible paid call.
    // An interrupted proposal stays closed to approval until regeneration.
    const previous = Review.parse(target);
    Object.assign(
      target,
      p.transition(previous, event, now, {
        options: [],
        explanation:
          "Checking alternatives. If processing fails, request regeneration.",
      }),
    );
    save(target);
    const result = await p.proposeReplacements(
      input,
      plan,
      event.slotId,
      event.reason,
    );
    const options = result.options.filter(
      (o) => !errors(validate(revision(o.meals))),
    );
    const explanation =
      options.length === result.options.length
        ? result.explanation
        : "Some alternatives failed household checks. Regenerate if none fit.";
    Object.assign(
      target,
      p.transition(previous, event, rt.now(), { options, explanation }),
    );
    save(target);
    return "veto";
  }
  if (event?.type === "select") {
    const choice = target.options.find((o) => o.id === event.candidateId);
    if (!choice) throw Error("Unknown option");
    const replacement = revision(choice.meals);
    const issues = validate(replacement);
    if (errors(issues)) throw Error("Invalid replacement");
    Object.assign(
      target,
      p.transition(target, event, now, { plan: replacement, issues }),
    );
    save(target);
    return "revised";
  }
  if (errors(validate(plan))) throw Error("Plan no longer valid");
  if (event) {
    Object.assign(target, p.transition(target, event, now));
    save(target);
    // The checkpoint has been pushed. Cart work below can still fail.
    if (event.type === "approve") {
      rt.approvalSaved?.({
        start,
        planId: plan.id,
        revision: plan.revision,
        digest: digest(plan),
      });
    }
  }
  function verified(candidate: Plan) {
    const approval = target?.approval;
    return (
      !!approval &&
      !target?.veto &&
      approval.planId === candidate.id &&
      approval.revision === candidate.revision &&
      approval.digest === digest(candidate) &&
      approval.digest === digest(plan) &&
      rt.now() < expiry
    );
  }
  if (
    !verified(plan) ||
    !target.events.some((e) => digest(e) === digest(target.approval)) ||
    target.options.length
  )
    throw Error("Approval required");
  const grocery = p.prepareGroceryInput(plan, verified, p.projectRequirements);
  const prefs = "data/preferences.json";
  const preferences = z
    .array(
      z.custom<StoredPreference>(
        (x) => !!x && typeof x === "object" && "name" in x && "id" in x,
      ),
    )
    .parse(rt.read(prefs) ?? []);
  const { cart, preferences: updated } = await p.buildCart(
    grocery,
    preferences,
    rt.now(),
    model,
  );
  const snapshot =
    "data/output/history/" +
    cart.generatedAt.slice(0, 10) +
    "_" +
    cart.cartId.slice(0, 8) +
    ".json";
  if (!verified(plan) || rt.read(snapshot) !== undefined)
    throw Error("Publication conflict");
  target.published = true;
  state.completed.push({ start, digest: digest(plan), cartId: cart.cartId });
  save(target, {
    [path]: plan,
    [prefs]: updated,
    "data/output/latest_cart.json": cart,
    [snapshot]: cart,
    [root + "pantry/" + start + ".json"]: {
      "Assumed Pantry Staples": grocery.projection.pantry,
    },
  });
  return "published";
}
