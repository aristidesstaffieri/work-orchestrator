import type { Pattern, Sequence } from "../types.js";

export const sequence = (children: Pattern[]): Sequence => ({
  kind: "sequence",
  children,
});
