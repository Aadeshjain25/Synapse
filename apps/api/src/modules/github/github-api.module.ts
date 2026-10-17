import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

import { GithubApiService } from './github-api.service';

/** The GitHub REST client on its own, so scans can use it without importing all of GithubModule. */
@Module({
  imports: [JwtModule.register({})],
  providers: [GithubApiService],
  exports: [GithubApiService],
})
export class GithubApiModule {}
