/**
 * Minimal env so AppModule's config validation passes in unit tests that boot
 * the whole module graph (no real database is used — PrismaService is mocked).
 * Import this FIRST, before anything that imports AppModule.
 */
process.env.DATABASE_URL ??= 'postgresql://user:pass@localhost:5432/test';
process.env.JWT_ACCESS_SECRET ??= 'test-secret-that-is-at-least-32-characters';
