import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/lib/schema.ts",
  out: "./drizzle/migrations",
  dialect: "sqlite",
  dbCredentials: {
    // runner 작업 폴더(_work/...)에서 상대경로로 열면 "directory does not exist" 로 migrate 가 건너뛰어짐.
    // CI 는 DATABASE_PATH secret (절대경로) 사용.
    url: process.env.DATABASE_PATH || "./data/blog.db",
  },
});
