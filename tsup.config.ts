import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "inputs/index": "src/core/inputs/index.ts",
    "patterns/index": "src/core/patterns/index.ts",
  },
  format: ["esm"],
  dts: true,
  splitting: false,
  clean: true,
  sourcemap: true,
  target: "node22",
});
