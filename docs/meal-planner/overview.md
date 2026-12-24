# Weekly Meal Planning Brain

Use [the implementation prompt](implementation-prompt.md) to start the build. These documents plan the work. They do not enable automation.

## Execution map

| Phase | Owner | Deliverable | Prerequisite |
|---|---|---|---|
| [00](00-contracts.md) | Lead | Versioned interfaces, fixtures, dependency decisions | Repository audit |
| [01](01-policy.md) | Policy agent | Settings, local calendar and due decisions | 00 |
| [02](02-generation.md) | Generation agent | Multi-stage OpenAI planner and alternatives | 00 |
| [03](03-validation.md) | Validation agent | Independent checks and ingredient accounting | 00 |
| [04](04-memory.md) | Memory agent | Household learning and permanent favorites | 00 |
| [05](05-review.md) | Review agent | Muse event protocol and approval state machine | 00 |
| [06](06-grocery.md) | Grocery agent | Structured input and compatible cart generation | 00 |
| [07](07-integration.md) | Lead | Persistence, orchestration, workflows, regression tests and operations | 01–06 |

All six middle phases can run against the same frozen contract. With three worker slots, start 01–03 together and reuse free slots for 04–06. No worker depends on another worker's output. The lead owns the two coordination gates because shared schema and workflow edits would otherwise conflict.

## Boundaries

All paths are repository-relative. Each worker edits only the paths in its phase, including its own tests. Read shared interfaces and fixtures without editing them. Inject collaborators through the phase 00 ports. No imports from sibling workers. No global environment changes, package edits, commits or generated data in the checkout. Test in memory or unique temporary directories. Use Node 22, strict TypeScript, Zod and the existing OpenAI SDK. Run focused tests with `node --import tsx --test tests/planner/<owner>/*.test.mjs` using the assigned directory. Report failing cases and interface requests to the lead.

## Product flow

1. A configurable weekly trigger builds the coming plan from household settings, recent approved history, favorites and feedback available at run time. Missing feedback never blocks planning.
2. ChatGPT designs a menu, coordinates ingredient reuse and produces structured recipes. Deterministic checks and bounded repairs precede review.
3. Save drafts outside data/meal-plans/. Muse reads the review request, notifies the household and collects vetoes, selections and explicit approval. No approval means no generated plan enters grocery processing.
4. A replacement produces a new validated revision. Only approval of the current revision allows publication of data/meal-plans/YYYY-MM-DD.json and one corresponding cart via the existing Grocery Brain. Preserve manual plans.
5. Muse collects household reviews at week end. Retain recipes and feedback separately from grocery preferences. Never infer pantry stock.

## Scope and assumptions

The design combines multi-stage generation with a persistent recipe library. Actual inventory tracking and PDF rendering are out of scope. Keep structured recipe content independent of future configurable card layouts. Muse owns the user interface and delivery of notifications. Confirm its repository boundary during phase 00.

The phase files capture the selections, including defaults. Proposed choices where unspecified include six weeks of active history, two replacement options when feasible, and a conservative spend cap covering automated plan-related OpenAI calls including grocery processing. Document any additional sample settings as examples. Treat budget and nutrition estimates transparently. Never relax exclusions or approval to resolve an infeasible plan.
