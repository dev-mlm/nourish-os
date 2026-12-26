import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const resolve = createRequire(import.meta.url).resolve;

// Keep Fontsource's unicode ranges so Chromium embeds only the needed subsets.
export const fontCss = [
  "noto-sans/400", "noto-sans/700",
  "noto-serif/400", "noto-serif/400-italic", "noto-serif/700",
].map((face) => {
  const path = resolve(`@fontsource/${face}.css`);
  return readFileSync(path, "utf8").replace(
    /url\((\.\/files\/[\w-]+\.woff2)\)/g,
    (_, file: string) => {
      const data = readFileSync(join(dirname(path), file)).toString("base64");
      return `url(data:font/woff2;base64,${data})`;
    },
  );
}).join("\n");
