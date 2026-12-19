import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const neonUrl = (process.env['NEON_DATABASE_URL'] ?? '').trim();

if (!neonUrl) {
  throw new Error('NEON_DATABASE_URL must be set in environment variables to run Drizzle migrations against Neon.');
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    url: neonUrl,
  },
  verbose: true,
});
