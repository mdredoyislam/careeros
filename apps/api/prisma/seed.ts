// Creates (or promotes) the super admin from SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD. Safe to re-run.
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/auth/password';

async function main() {
  const email = process.env.SUPERADMIN_EMAIL?.toLowerCase().trim();
  const password = process.env.SUPERADMIN_PASSWORD;
  if (!email || !password) throw new Error('Set SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD in .env');
  const prisma = new PrismaClient();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    await prisma.user.update({ where: { email }, data: { isSuperAdmin: true, status: 'ACTIVE', emailVerifiedAt: existing.emailVerifiedAt ?? new Date() } });
    console.log(`Promoted existing user ${email} to super admin (password unchanged).`);
  } else {
    await prisma.user.create({
      data: {
        email, name: 'Super Admin', passwordHash: await hashPassword(password), isSuperAdmin: true, emailVerifiedAt: new Date(),
        memberships: { create: { role: 'OWNER', workspace: { create: { name: 'CareerOS HQ', slug: 'careeros-hq', plan: 'PRO' } } } },
      },
    });
    console.log(`Created super admin ${email}.`);
  }
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
