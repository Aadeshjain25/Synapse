import { config } from "dotenv";
import path from "node:path";
import { defineConfig } from "prisma/config";

// Load the repo-root .env (DATABASE_URL etc.)
config({
  path: path.resolve(__dirname, "../../.env"),
});

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
});
