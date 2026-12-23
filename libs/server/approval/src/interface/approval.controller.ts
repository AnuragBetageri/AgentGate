import {
  Body,
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { ConsoleAuthGuard, PasswordChangedGuard } from '@agentgate/server-identity';
import type { ConsoleRequest } from '@agentgate/server-identity';
import { ApprovalService } from '../application/approval.service';

const requestNumberSchema = z.string().regex(/^[1-9]\d{0,18}$/);
const decisionSchema = z.object({
  decision: z.enum(['APPROVE', 'DENY']),
  comment: z.string().trim().min(1).max(1000),
});

@Controller('approvals')
@UseGuards(ConsoleAuthGuard, PasswordChangedGuard)
export class ApprovalController {
  constructor(@Inject(ApprovalService) private readonly service: ApprovalService) {}

  @Get()
  listPending(@Req() request: ConsoleRequest) {
    const userId = request.consoleUser?.id;
    if (!userId) {
      throw new Error('Console authentication guard did not attach the authenticated user');
    }
    return this.service.listPending(userId);
  }

  @Post(':requestNumber/decision')
  @HttpCode(200)
  async decide(
    @Param('requestNumber') rawRequestNumber: string,
    @Req() request: ConsoleRequest,
    @Body() body: unknown,
  ) {
    const requestNumber = parse(requestNumberSchema, rawRequestNumber);
    const input = parse(decisionSchema, body);
    const actorId = request.consoleUser?.id;
    if (!actorId) {
      throw new Error('Console authentication guard did not attach the authenticated user');
    }
    const decided = await this.service.decide(
      requestNumber,
      actorId,
      input.decision,
      input.comment,
    );
    return {
      requestNumber: decided.requestNumber,
      status: decided.status,
      decidedBy: decided.decidedBy,
      decisionComment: decided.decisionComment,
    };
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException(
      `Invalid request: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  return parsed.data;
}
