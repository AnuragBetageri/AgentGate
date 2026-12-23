import { BadRequestException, Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import {
  ConsoleAuthGuard,
  ConsoleRoleGuard,
  PasswordChangedGuard,
  RequireConsoleRoles,
} from '@agentgate/server-identity';
import { AuditQueryService } from '../application/audit-query.service';

const searchSchema = z
  .object({
    userId: z.string().uuid().optional(),
    toolName: z.string().min(1).max(200).optional(),
    decision: z.enum(['allow', 'deny', 'approval_required']).optional(),
    from: z
      .string()
      .datetime({ offset: true })
      .transform((value) => new Date(value))
      .optional(),
    to: z
      .string()
      .datetime({ offset: true })
      .transform((value) => new Date(value))
      .optional(),
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine(
    (filters) =>
      filters.from === undefined ||
      filters.to === undefined ||
      filters.from.getTime() <= filters.to.getTime(),
    { message: 'The from date must not be after the to date' },
  );

@Controller()
@UseGuards(ConsoleAuthGuard, ConsoleRoleGuard, PasswordChangedGuard)
@RequireConsoleRoles('admin')
export class AuditController {
  constructor(@Inject(AuditQueryService) private readonly queries: AuditQueryService) {}

  @Get('audit')
  search(@Query() query: unknown) {
    const filters = parse(searchSchema, query);
    return this.queries.search(filters);
  }

  @Get('dashboard')
  dashboard() {
    return this.queries.dashboard();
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
