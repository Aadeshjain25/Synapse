import { Module } from '@nestjs/common';

import { WorkspaceAccessGuard } from './guards/workspace-access.guard';
import {
  InvitationAcceptController,
  WorkspaceInvitationsController,
} from './invitations.controller';
import { InvitationsService } from './invitations.service';
import {
  WorkspaceController,
  WorkspacesController,
} from './workspaces.controller';
import { WorkspacesService } from './workspaces.service';

@Module({
  controllers: [
    WorkspacesController,
    WorkspaceController,
    WorkspaceInvitationsController,
    InvitationAcceptController,
  ],
  providers: [WorkspacesService, InvitationsService, WorkspaceAccessGuard],
  exports: [WorkspaceAccessGuard],
})
export class WorkspacesModule {}
