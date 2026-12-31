import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { DATABASE_CLIENT, type DatabaseClient } from '@agentgate/server-db';
import {
  ConsoleAuthGuard,
  ConsoleRoleGuard,
  PasswordChangedGuard,
  RequireConsoleRoles,
  type ConsoleRequest,
} from '@agentgate/server-identity';
import { z } from 'zod';

const uuid = z.string().uuid();
const requestBody = z.object({
  role: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/),
  teamId: uuid.nullable(),
  reason: z.string().trim().min(1).max(500),
  minutes: z.number().int().min(15).max(480),
});

@Controller('access/temporary')
@UseGuards(ConsoleAuthGuard, PasswordChangedGuard)
export class TemporaryAccessController {
  constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClient) {}

  @Get()
  async list(@Req() request: ConsoleRequest) {
    const user = currentUser(request);
    const [teams, roles, requests] = await Promise.all([
      this.database.pool.query<{ id: string; name: string }>(
        `SELECT team.id, team.name FROM access_teams team
         JOIN access_team_members member ON member.team_id = team.id
         WHERE member.user_id = $1 ORDER BY team.name`,
        [user.id],
      ),
      this.database.pool.query<{ key: string; name: string }>(
        `${requestableRoles} SELECT key, name FROM roles WHERE id NOT IN (SELECT id FROM privileged) ORDER BY name`,
      ),
      this.database.pool.query(
        `SELECT request.id, role.key AS role, team.name AS team, request.reason, request.minutes,
                requester.email AS "requesterEmail", request.expires_at AS "expiresAt",
                CASE WHEN request.decision IS NULL AND request.decide_by <= now() THEN 'EXPIRED'
                     WHEN request.decision = 'APPROVE' AND request.expires_at <= now() THEN 'EXPIRED'
                     ELSE coalesce(request.decision, 'PENDING') END AS status,
                request.user_id <> $1 AND request.decision IS NULL AND request.decide_by > now()
                  AND scope.can_review AS "canDecide"
         FROM temporary_access_requests request
         JOIN users requester ON requester.id = request.user_id
         JOIN roles role ON role.id = request.role_id
         LEFT JOIN access_teams team ON team.id = request.team_id
         CROSS JOIN LATERAL (SELECT ${mayReview} AS can_review) scope
         WHERE request.user_id = $1 OR (scope.can_review AND request.decision IS NULL AND request.decide_by > now())
         ORDER BY request.requested_at DESC, request.id DESC`,
        [user.id, user.consoleRole === 'admin'],
      ),
    ]);
    return { teams: teams.rows, roles: roles.rows, requests: requests.rows };
  }

  @Post()
  async create(@Req() request: ConsoleRequest, @Body() body: unknown) {
    const user = currentUser(request);
    const input = parse(requestBody, body);
    const result = await this.database.pool.query<{ id: string }>(
      `${requestableRoles}
       INSERT INTO temporary_access_requests (user_id, role_id, team_id, reason, minutes)
       SELECT $1, role.id, $3, $4, $5 FROM roles role
       WHERE role.key = $2 AND role.id NOT IN (SELECT id FROM privileged)
         AND ($3::uuid IS NULL OR EXISTS (
           SELECT 1 FROM access_team_members WHERE team_id = $3 AND user_id = $1
         ))
       RETURNING id`,
      [user.id, input.role, input.teamId, input.reason, input.minutes],
    );
    if (!result.rows[0]) {
      throw new BadRequestException('Role is not requestable or you are not a member of that team');
    }
    return result.rows[0];
  }

  @Post(':id/decision')
  @HttpCode(204)
  async decide(@Req() request: ConsoleRequest, @Param('id') id: string, @Body() body: unknown) {
    const user = currentUser(request);
    const input = parse(z.object({ decision: z.enum(['APPROVE', 'DENY']) }), body);
    const result = await this.database.pool.query(
      `UPDATE temporary_access_requests request
       SET decision = $4, decided_by = $1, decided_at = now(),
           expires_at = CASE WHEN $4 = 'APPROVE' THEN now() + make_interval(mins => request.minutes) END
       WHERE request.id = $3 AND request.user_id <> $1 AND request.decision IS NULL
         AND request.decide_by > now() AND (${mayReview})
         AND EXISTS (SELECT 1 FROM users WHERE id = request.user_id AND is_active)
         AND (request.team_id IS NULL OR EXISTS (
           SELECT 1 FROM access_team_members WHERE team_id = request.team_id AND user_id = request.user_id
         ))`,
      [user.id, user.consoleRole === 'admin', parse(uuid, id), input.decision],
    );
    if (result.rowCount !== 1) {
      throw new NotFoundException('No pending access request you can decide');
    }
  }
}

@Controller('access/teams')
@UseGuards(ConsoleAuthGuard, ConsoleRoleGuard, PasswordChangedGuard)
@RequireConsoleRoles('admin')
export class AccessTeamsController {
  constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClient) {}

  @Get()
  async list() {
    const result = await this.database.pool.query<{ id: string; name: string }>(
      'SELECT id, name FROM access_teams ORDER BY name',
    );
    return result.rows;
  }

  @Post()
  async create(@Body() body: unknown) {
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(100) }), body);
    const result = await this.database.pool.query<{ id: string; name: string }>(
      `INSERT INTO access_teams (name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING id, name`,
      [name],
    );
    if (!result.rows[0]) {
      throw new BadRequestException('A team with this name already exists');
    }
    return result.rows[0];
  }

  @Put(':teamId/members/:userId')
  @HttpCode(204)
  async setMember(
    @Param('teamId') teamId: string,
    @Param('userId') userId: string,
    @Body() body: unknown,
  ) {
    const { canApprove } = parse(z.object({ canApprove: z.boolean() }), body);
    const result = await this.database.pool.query(
      `INSERT INTO access_team_members (team_id, user_id, can_approve)
       SELECT team.id, account.id, $3 FROM access_teams team, users account
       WHERE team.id = $1 AND account.id = $2
       ON CONFLICT (team_id, user_id) DO UPDATE SET can_approve = excluded.can_approve`,
      [parse(uuid, teamId), parse(uuid, userId), canApprove],
    );
    if (result.rowCount !== 1) {
      throw new NotFoundException('Team or user not found');
    }
  }

  @Delete(':teamId/members/:userId')
  @HttpCode(204)
  async removeMember(@Param('teamId') teamId: string, @Param('userId') userId: string) {
    await this.database.pool.query(
      'DELETE FROM access_team_members WHERE team_id = $1 AND user_id = $2',
      [parse(uuid, teamId), parse(uuid, userId)],
    );
  }

  @Put('servers/:serverId')
  @HttpCode(204)
  async setOwner(@Param('serverId') serverId: string, @Body() body: unknown) {
    const { teamId } = parse(z.object({ teamId: uuid.nullable() }), body);
    const result = await this.database.pool.query(
      `UPDATE mcp_servers SET owner_team_id = $2
       WHERE id = $1 AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM access_teams WHERE id = $2))`,
      [parse(uuid, serverId), teamId],
    );
    if (result.rowCount !== 1) {
      throw new NotFoundException('Server or team not found');
    }
  }
}

const requestableRoles = `WITH RECURSIVE privileged(id) AS (
  SELECT id FROM roles WHERE is_admin
  UNION
  SELECT role.id FROM roles role JOIN privileged ON role.parent_role_id = privileged.id
)`;

const mayReview = `CASE WHEN request.team_id IS NULL THEN $2::boolean ELSE EXISTS (
  SELECT 1 FROM access_team_members reviewer
  WHERE reviewer.team_id = request.team_id AND reviewer.user_id = $1 AND reviewer.can_approve
) END`;

function currentUser(request: ConsoleRequest) {
  if (!request.consoleUser) {
    throw new Error('Console authentication guard did not attach the authenticated user');
  }
  return request.consoleUser;
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException(parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}
