# 06 · Grocery Brain compatibility

Read overview and phase 00. Own src/meal-planner/grocery/**, src/run-brain.ts, src/schema.ts and tests/planner/grocery/**. Preserve existing exports and CLI behavior. Only extend shared retail types compatibly. The lead owns scripts, workflows and publication.

- Recognize generated plans by strict schema discriminator. Fail closed on malformed generated records. Use injected approval verification and validated projection from the lead. Prevent CLI or manual selection from bypassing generated-plan approval. Keep legacy manual Markdown, text and compatible input behavior working.
- Aggregate PURCHASE lines with existing aliases, preferences and retail units. Keep exact amounts until aggregation, use package sizes, retain recipe attribution and avoid unsupported conversions. Preserve dietary tags, brand, vendor and specialty logic. Use the metered client for automated model calls. Keep authoritative quantities protected from model changes.
- Exclude PREPARED references. Present configurable PANTRY requirements in an “Assumed Pantry Staples” section outside store lines. Do not suppress a purchase simply because its grocery category is PANTRY. Resolve conflicting classifications explicitly.
- Preserve Muse cart compatibility, latest cart and matching history snapshot conventions. Provide a callable build operation for staged publication without top-level CLI side effects. Return preference changes separately for the lead to publish. Avoid combining unrelated generated weeks.

Test synthetic approved JSON, malformed/unapproved input, manual plans, alias and package aggregation, prepared chicken counted once, staples, vendor locks, specialty items and history compatibility. Use injected projections and temporary outputs. Never overwrite tracked cart or preferences during tests.
