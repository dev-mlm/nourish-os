import {
  digest,
  Event,
  Review,
  type Option,
  type Plan,
  type Ports,
} from "../contracts/index.js";

export function parseEvent(raw: unknown): Event {
  const event = Event.parse(raw);
  if (
    event.type === "feedback" &&
    event.rating === undefined &&
    event.favorite === undefined &&
    !event.notes &&
    !event.unused?.length &&
    !event.substitutions?.length
  ) {
    throw Error("Empty feedback");
  }
  return event;
}

function requireCurrent(event: Event, plan: Plan) {
  if (
    event.planId !== plan.id ||
    event.revision !== plan.revision ||
    event.digest !== digest(plan)
  ) {
    throw Error("Stale or mismatched plan");
  }
}

// Options are full weeks. Even an otherwise valid replacement must preserve
// slots outside the veto and its downstream prepared-food dependencies.
function checkOptions(plan: Plan, slotId: string, options: Option[]) {
  const affected = new Set([slotId]);
  const components = new Set<string>();
  for (const slot of plan.week.slots) {
    const current = plan.meals.find((m) => m.slotId === slot.id);
    if (!current) throw Error("Incomplete plan");
    if (
      current.recipe.lines.some(
        (l) => l.kind === "PREPARED" && components.has(l.componentId),
      )
    ) {
      affected.add(slot.id);
    }
    if (affected.has(slot.id))
      current.recipe.components.forEach((c) => components.add(c.id));
  }
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const option of options) {
    if (ids.has(option.id) || option.meals.length !== plan.meals.length)
      throw Error("Invalid option");
    ids.add(option.id);
    for (const current of plan.meals) {
      const next = option.meals.find((m) => m.slotId === current.slotId);
      if (
        !next ||
        (!affected.has(current.slotId) && digest(current) !== digest(next))
      ) {
        throw Error("Unexpected option slots");
      }
      if (current.slotId === slotId) {
        const key = digest(next.recipe);
        if (digest(current.recipe) === key || names.has(key))
          throw Error("Duplicate replacement");
        names.add(key);
      }
    }
  }
}

export const transition: Ports["transition"] = (raw, input, now, validated) => {
  const review = Review.parse(raw);
  const event = parseEvent(input);
  const previous = review.events.find((e) => e.eventId === event.eventId);
  if (previous) {
    if (digest(previous) !== digest(event)) throw Error("Conflicting event ID");
    return review;
  }

  const { plan } = review;
  requireCurrent(event, plan);
  if ("slotId" in event && !plan.meals.some((m) => m.slotId === event.slotId))
    throw Error("Unknown slot");
  review.events.push(event);
  if (event.type === "feedback") {
    if (!review.published) throw Error("Feedback requires a published plan");
    return review;
  }
  if (review.published || review.approval) throw Error("Review already closed");
  if (!(now.getTime() < Date.parse(review.expiresAt)))
    throw Error("Review expired");
  if (review.issues.some((i) => i.severity === "error"))
    throw Error("Unresolved validation errors");

  switch (event.type) {
    case "approve":
      if (review.veto || review.options.length)
        throw Error("Resolve veto first");
      review.approval = event;
      break;
    case "veto":
      if (review.veto) throw Error("Veto already pending");
      if (
        !validated ||
        !("options" in validated) ||
        (validated.options.length < 2 && !validated.explanation.trim())
      ) {
        throw Error("Expected validated options or explanation");
      }
      checkOptions(plan, event.slotId, validated.options);
      review.veto = event;
      review.options = validated.options;
      review.explanation = validated.explanation;
      break;
    case "select": {
      if (!review.veto) throw Error("No pending veto");
      requireCurrent(review.veto, plan);
      const selected = review.options.find((o) => o.id === event.candidateId);
      if (!selected) throw Error("Unknown candidate");
      if (
        !validated ||
        !("plan" in validated) ||
        validated.issues.some((i) => i.severity === "error")
      ) {
        throw Error("Expected validated replacement");
      }
      const next = validated.plan;
      const expected = {
        ...plan,
        revision: plan.revision + 1,
        generatedAt: next.generatedAt,
        meals: selected.meals,
      };
      if (digest(expected) !== digest(next))
        throw Error("Replacement mismatch");
      review.plan = next;
      review.issues = validated.issues;
      review.veto = null;
      review.options = [];
      review.explanation = "";
      review.approval = null;
      break;
    }
  }
  return Review.parse(review);
};

export function buildMuseView(raw: Review, now: Date) {
  const review = Review.parse(raw);
  const {
    plan,
    issues,
    expiresAt,
    veto,
    options,
    explanation,
    published,
    approval,
  } = review;
  const feedbackAfter = new Date(
    Date.parse(plan.week.start) + 7 * 86400000,
  ).toISOString();
  const status = published
    ? "published"
    : approval
      ? "approved"
      : now.getTime() >= Date.parse(expiresAt)
        ? "expired"
        : issues.some((i) => i.severity === "error")
          ? "blocked"
          : veto
            ? "vetoed"
            : "draft";
  const requests: string[] = [];
  if (status === "draft") requests.push("draft-ready");
  if (status === "vetoed")
    requests.push(options.length ? "alternatives-ready" : "no-alternatives");
  if (
    published &&
    now.getTime() >= Date.parse(feedbackAfter) &&
    !review.events.some((e) => e.type === "feedback")
  )
    requests.push("weekly-feedback");
  return {
    version: 1,
    planId: plan.id,
    revision: plan.revision,
    digest: digest(plan),
    plan,
    issues,
    expiresAt,
    status,
    requests,
    feedbackAfter,
    veto,
    explanation,
    options: options.map((o) => ({
      ...o,
      changedSlots: o.meals
        .filter(
          (m) =>
            digest(m) !==
            digest(plan.meals.find((p) => p.slotId === m.slotId) ?? null),
        )
        .map((m) => m.slotId),
    })),
    acceptedEventIds: review.events.map((e) => e.eventId),
  };
}
