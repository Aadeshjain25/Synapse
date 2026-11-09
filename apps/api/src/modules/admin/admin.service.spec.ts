import { ForbiddenException } from '@nestjs/common';

import { AdminService } from './admin.controller';

describe('AdminService.assertAdmin', () => {
  const findUnique = jest.fn();
  const service = new AdminService(
    { user: { findUnique } } as never,
    { getOrThrow: () => ({ adminEmails: ['founder@example.com'] }) } as never,
  );

  it('lets in a listed, verified email', async () => {
    findUnique.mockResolvedValue({
      email: 'Founder@example.com',
      emailVerifiedAt: new Date(),
    });
    await expect(service.assertAdmin('u-1')).resolves.toBeUndefined();
  });

  it('refuses a listed email that was never verified', async () => {
    findUnique.mockResolvedValue({
      email: 'founder@example.com',
      emailVerifiedAt: null,
    });
    await expect(service.assertAdmin('u-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('refuses everyone else', async () => {
    findUnique.mockResolvedValue({
      email: 'someone@example.com',
      emailVerifiedAt: new Date(),
    });
    await expect(service.assertAdmin('u-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
