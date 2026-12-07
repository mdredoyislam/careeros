import type { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';

export function slugify(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'workspace';
}

export async function uniqueSlug(prisma: Pick<PrismaClient, 'workspace'>, name: string): Promise<string> {
  const base = slugify(name);
  if (!(await prisma.workspace.findUnique({ where: { slug: base } }))) return base;
  for (let i = 0; i < 5; i++) {
    const candidate = `${base}-${randomBytes(3).toString('hex')}`;
    if (!(await prisma.workspace.findUnique({ where: { slug: candidate } }))) return candidate;
  }
  return `${base}-${randomBytes(8).toString('hex')}`;
}
