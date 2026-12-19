import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Optional here so `prisma generate` (run on npm install, in CI and in
    // Docker builds) works without a database. Commands that connect, like
    // `prisma db push`, still fail clearly if it is missing.
    url: process.env.DATABASE_URL ?? '',
  },
});
