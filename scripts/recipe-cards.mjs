import { exportWeek } from "../src/recipe-cards/export.ts";

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--week") {
  console.error("Usage: npm run cards -- --week YYYY-MM-DD");
  process.exitCode = 1;
} else {
  try {
    const { directory, reused } = await exportWeek(args[1]);
    console.log(reused ? "Verified existing export" : "Created export", directory);
  } catch (error) {
    console.error("Recipe export failed.", error.message);
    process.exitCode = 1;
  }
}
