import obsidianmd from "eslint-plugin-obsidianmd";
import { defineConfig, globalIgnores } from "eslint/config";

// Only the code that ships into Obsidian is linted; tests and scripts run under Node.
export default defineConfig([
  globalIgnores(["main.js", "tests/", "scripts/", "*.mjs"]),
  ...obsidianmd.configs.recommended,
  { languageOptions: { parserOptions: { projectService: true } } },
]);
