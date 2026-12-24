# 01 · Household settings and calendar

Read overview and phase 00. Own src/meal-planner/policy/**, tests/planner/policy/** and data/meal-planner/config.example.json. Implement pure settings and calendar functions. No workflow or persistent state writes.

- Separate planner settings from data/preferences.json. Configure positive household size with common dietary and calorie needs. Support any selected weekdays and independent breakfast, lunch, dinner and snack settings per day, including zero snacks, counts, per-person calorie targets per meal and snack, and configurable tolerance. Derive days from the schedule.
- Support preferred cuisines and random variety, goals, explicit dislikes, allergens and restrictions. Default exclusions to empty. Default microwave reheating on, dedicated prep session off, active prep limit 20 minutes and total time 60 minutes. Default equipment includes pots, pans, oven, stove, air fryer, microwave and Instant Pot. Treat frozen, canned and pre-cut equally.
- Configurable assumed staples. Start with salt, black pepper and neutral cooking oil. Default grocery budget unset, weekly API cap USD 10, history six weeks configurable from four through six. Distinguish zero from unset. Label unspecified household and nutrition examples clearly.
- Default generation Saturday 04:00 America/Denver, shopping Sunday, plan starts Monday. Support configurable weekdays, local time, IANA zone and explicit shopping date override. Resolve upcoming local dates across year and DST boundaries. Define catch-up and duplicate tick behavior with the lead. Use calendar dates for next-day reuse.
- Reject invalid settings with actionable field paths. Surface impossible shopping or equipment combinations. Do not silently enable omitted meals.

Test defaults, overrides, irregular schedules, invalid values, DST changes, delayed and repeated ticks, year rollover, and a week starting midweek. Return resolved slots and dates for the shared fixture.
