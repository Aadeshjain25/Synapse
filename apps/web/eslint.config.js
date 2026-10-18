import { nextJsConfig } from "@repo/eslint-config/next-js";

/** @type {import("eslint").Linter.Config[]} */
export default [
  ...nextJsConfig,
  // Static files served as-is (e.g. the Claude Code hook users download).
  { ignores: ["public/**"] },
];
