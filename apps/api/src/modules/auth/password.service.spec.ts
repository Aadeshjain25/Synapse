import { PasswordService } from './password.service';

describe('PasswordService', () => {
  const service = new PasswordService();

  it('hashes with argon2id and verifies the right password only', async () => {
    const hash = await service.hash('correct-horse-battery');

    expect(hash).toMatch(/^\$argon2id\$/);
    expect(hash).not.toContain('correct-horse-battery');
    await expect(service.verify(hash, 'correct-horse-battery')).resolves.toBe(
      true,
    );
    await expect(service.verify(hash, 'wrong-password')).resolves.toBe(false);
  });

  it('returns false (not throw) for a malformed hash', async () => {
    await expect(service.verify('not-a-hash', 'anything')).resolves.toBe(false);
  });

  it('always returns false for the timing-equaliser path', async () => {
    await expect(service.verifyAgainstDummy('anything')).resolves.toBe(false);
  });
});
