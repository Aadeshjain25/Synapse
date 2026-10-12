/**
 * Development seed — idempotent (safe to run any number of times).
 *
 *   pnpm db:seed
 *
 * Creates:
 *   • owner@synapse.test   (OWNER of "Synapse Demo")
 *   • member@synapse.test  (MEMBER of "Synapse Demo")
 *
 * Password: SEED_DEMO_PASSWORD from .env, or a random one generated and
 * printed on every run. No credential is ever hard-coded in the repo.
 * `.test` is a reserved TLD (RFC 2606) — these addresses can never be real.
 *
 * Never run against production: it refuses when NODE_ENV=production.
 */
import { PrismaClient, WorkspaceRole } from '@prisma/client';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';

const prisma = new PrismaClient();

const DEMO_PASSWORD =
  process.env.SEED_DEMO_PASSWORD || randomBytes(12).toString('base64url');
const WORKSPACE = { name: 'Synapse Demo', slug: 'synapse-demo' };
const USERS = [
  { email: 'owner@synapse.test', name: 'Demo Owner', role: WorkspaceRole.OWNER },
  { email: 'member@synapse.test', name: 'Demo Member', role: WorkspaceRole.MEMBER },
] as const;

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed a production database.');
  }

  const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });

  const workspace = await prisma.workspace.upsert({
    where: { slug: WORKSPACE.slug },
    update: { name: WORKSPACE.name },
    create: WORKSPACE,
  });

  for (const { email, name, role } of USERS) {
    const user = await prisma.user.upsert({
      where: { email },
      update: { name, passwordHash },
      create: { email, name, passwordHash, emailVerifiedAt: new Date() },
    });

    await prisma.membership.upsert({
      where: { userId_workspaceId: { userId: user.id, workspaceId: workspace.id } },
      update: { role },
      create: { userId: user.id, workspaceId: workspace.id, role },
    });

    console.log(`  ✔ ${role.padEnd(6)} ${email}`);
  }

  console.log(`  ✔ workspace "${workspace.name}" (${workspace.slug})`);
  console.log(`\n  Demo password for both users: ${DEMO_PASSWORD}`);
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
