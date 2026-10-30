import { Test, TestingModule } from '@nestjs/testing';
import type { Membership } from '@prisma/client';
import { WorkspaceRole } from '@prisma/client';

import { VerifiedEmailGuard } from '../auth/guards/verified-email.guard';
import { WorkspaceAccessGuard } from '../workspaces/guards/workspace-access.guard';
import { RepositoriesController } from './repositories.controller';
import { RepositoriesService } from './repositories.service';

describe('RepositoriesController', () => {
  let controller: RepositoriesController;
  const repositoriesService = {
    create: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };

  const membership: Membership = {
    id: 'm-1',
    userId: 'u-1',
    workspaceId: 'w-1',
    role: WorkspaceRole.MEMBER,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [RepositoriesController],
      providers: [
        { provide: RepositoriesService, useValue: repositoriesService },
      ],
    })
      .overrideGuard(WorkspaceAccessGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(VerifiedEmailGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get(RepositoriesController);
  });

  it('always passes the workspace from the verified membership, never from the client', async () => {
    await controller.findAll(membership, { page: 1 });
    await controller.findOne(membership, 'r-1');

    expect(repositoriesService.findAll).toHaveBeenCalledWith('w-1', {
      page: 1,
    });
    expect(repositoriesService.findOne).toHaveBeenCalledWith('w-1', 'r-1');
  });
});
