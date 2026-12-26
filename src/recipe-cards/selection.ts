import { digest } from "../meal-planner/contracts/index.js";
import { State } from "../meal-planner/integration/state.js";

// Internal projection of persisted planner state. Only the planner accepts
// decisions and checks the cutoff using its own clock, never the event time.
export function selectApprovedWeek(raw: unknown, start: string) {
  const { reviews, completed } = State.parse(raw);
  const matches = reviews.filter((r) => r.plan.week.start === start);
  if (matches.length !== 1) throw Error("Expected one review for this week");
  const review = matches[0];
  const { plan, approval, events, published } = review;
  const hash = digest(plan);
  const decision = events.findLast((e) => e.type !== "feedback");
  if (
    !approval ||
    review.veto ||
    review.options.length ||
    review.issues.some((issue) => issue.severity === "error") ||
    approval.planId !== plan.id ||
    approval.revision !== plan.revision ||
    approval.digest !== hash ||
    !decision ||
    digest(decision) !== digest(approval) ||
    events.filter((e) => e.eventId === approval.eventId).length !== 1
  )
    throw Error("Current Muse approval required");

  const records = completed.filter((c) => c.start === start);
  if (published ? records.length !== 1 || records[0].digest !== hash : records.length)
    throw Error("Inconsistent planner publication");

  const remaining = new Map(plan.meals.map((m) => [m.slotId, m.recipe]));
  if (remaining.size !== plan.meals.length) throw Error("Duplicate meal slot");
  const cards = plan.week.slots.map((slot) => {
    const recipe = remaining.get(slot.id);
    if (!recipe) throw Error("Missing meal or duplicate schedule slot");
    remaining.delete(slot.id);
    return { slot, recipe };
  });
  if (remaining.size) throw Error("Unscheduled meal");
  return { start, planId: plan.id, revision: plan.revision, digest: hash, cards };
}
