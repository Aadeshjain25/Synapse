import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { Public } from '../auth/decorators/public.decorator';
import {
  JoinWaitlistDto,
  JoinWaitlistResponseDto,
} from './dto/join-waitlist.dto';
import { WaitlistService } from './waitlist.service';

@ApiTags('waitlist')
@Controller('waitlist')
export class WaitlistController {
  constructor(private readonly waitlist: WaitlistService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Join the waitlist / apply as a design partner' })
  @ApiOkResponse({ type: JoinWaitlistResponseDto })
  @ApiTooManyRequestsResponse({ description: 'Rate limit exceeded.' })
  join(@Body() dto: JoinWaitlistDto): Promise<{ ok: true }> {
    return this.waitlist.join(dto);
  }
}
