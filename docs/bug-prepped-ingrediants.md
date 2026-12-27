Cooked/prepared ingredients appear as PURCHASE lines with no producing step

Found reviewing the recipe cards for plan `week-2026-12-28` revision 1 (generated Dec 26, 2026 with `gpt-5.4-mini`, approved and published, cards delivered as Actions artifact).

## Evidence

- **Tue 12/29 lunch, Chicken Salad Pita Pockets:** ingredient line "10 oz cooked chicken breast, chopped" with kind `PURCHASE`. No step cooks it, and no earlier meal reserves it — Mon 12/28 dinner is sheet-pan chicken thighs, fully served ("no reservation needed" on the card). As written, the household must buy pre-cooked chicken, and the cart JSON shops for it that way.
- **Thu 12/31 and Fri 1/1 lunch, Mediterranean Chickpea Couscous Salad:** "6 oz cooked couscous, chilled" as `PURCHASE` both days; no step cooks or chills couscous anywhere in the week.
- **Sat 1/2 dinner, Shrimp Fried Rice:** "4 cups cooked rice, chilled" as `PURCHASE`; nothing earlier cooks rice for it.
- **Tue 12/29 dinner, Beef and Vegetable Stir-Fry Rice Bowls:** "2 cans cooked rice, about 4 cups total" as a purchase item — a strange retail product to shop for.

Every meal in the plan has `components: []` and `prepSession: false`, so the reservation/component system that exists for exactly this was never used.

## Root cause

Two layers, both in system design rather than model capability:

1. **Prompts discourage reservations.** The components stage says "Use reservations: [] by default... Reserve only genuinely extra cooked portions needed by a [later meal]"; the recipes stage says "Ordinary meals have no components." A model following instructions faithfully skips the reservation system and writes the prepared ingredient as a purchase line instead.
2. **No validation catches it.** The schema is satisfied and the values are wrong — a semantic failure. Nothing flags a `PURCHASE` line whose name/display is in a prepared state with no producing step, component, or reservation behind it.

## Fix suggestions

- **(a) Deterministic guard (highest priority):** add a validation rule that flags `PURCHASE` lines whose name/display indicates a prepared state (cooked, chilled, leftover, reserved, etc.) unless matched by a component/reservation or an in-recipe cooking step that produces it. Error severity preferred so it routes through repair instead of publishing.
- **(b) Soften the anti-reservation prompt language** so next-day reuse of cooked protein/grains is encouraged where natural (e.g. Mon dinner chicken → Tue lunch chicken salad), rather than treated as an exception to avoid.
- **(c) Revisit `prepSession` config** (currently `false`) — see the related issue on repeated meals being regenerated instead of batched.

## Acceptance

A plan like this week's either fails validation / routes through repair, or expresses the cooked chicken, couscous, and rice as components/reservations with producing steps — it does not publish with prepared-state `PURCHASE` lines.
