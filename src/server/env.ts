import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

function isValidPostgresUrl(value: string | undefined): boolean {
  const trimmed = (value || '').trim();
  return trimmed.startsWith('postgres://') || trimmed.startsWith('postgresql://');
}

export function loadServerEnvironment(): void {
  dotenv.config();

  const envPath = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const parsed = dotenv.parse(fs.readFileSync(envPath, 'utf8'));

    for (const [key, value] of Object.entries(parsed)) {
      if (key === 'DATABASE_URL' || key === 'DIRECT_URL') {
        // Override missing, empty, or non-PostgreSQL placeholder env vars injected by preview runtimes
        if (!isValidPostgresUrl(process.env[key]) && isValidPostgresUrl(value)) {
          process.env[key] = value.trim();
        }
        continue;
      }

      if (!process.env[key]?.trim() && value.trim()) {
        process.env[key] = value;
      }
    }
  }

  if (!isValidPostgresUrl(process.env.DIRECT_URL) && isValidPostgresUrl(process.env.DATABASE_URL)) {
    process.env.DIRECT_URL = process.env.DATABASE_URL;
  }
}

loadServerEnvironment();
