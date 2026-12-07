import { PrismaClient } from '@prisma/client';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';

dotenv.config();
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'file:./cablenet.db';
}

let prismaInstance = new PrismaClient();

export function getPrisma(): PrismaClient {
  return prismaInstance;
}

export async function resetPrismaClient(): Promise<void> {
  await prismaInstance.$disconnect();
  prismaInstance = new PrismaClient();
  await prismaInstance.$connect();
}

export function resolveDatabaseFilePath(): string {
  const dbUrl = process.env.DATABASE_URL || 'file:./cablenet.db';
  const rawPath = dbUrl.replace(/^file:/, '');
  // Prisma resolves relative SQLite paths relative to the prisma/ directory
  if (path.isAbsolute(rawPath)) {
    return rawPath;
  }
  const prismaRelative = path.resolve(process.cwd(), 'prisma', rawPath);
  if (fs.existsSync(prismaRelative)) {
    return prismaRelative;
  }
  return path.resolve(process.cwd(), rawPath);
}

export const prisma = prismaInstance;
