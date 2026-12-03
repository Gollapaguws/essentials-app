import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Role } from "@prisma/client";
import { ROLES_KEY } from "./roles.decorator";

export interface JwtUser {
  /** Prisma `User.id` — the key every ownership check and FK write uses. */
  sub: string;
  id?: string | null;
  /** Supabase `auth.users.id`, kept for audit/linking. */
  authUid?: string;
  email: string;
  /**
   * The role this request acts with: the membership's role for `orgId`, or the
   * account's platform role when there is no membership. An `admin` platform
   * role always stays `admin`.
   */
  role: Role;
  /**
   * The customer workspace this request acts in, resolved from membership.
   * Null for guests and DJs, who do not own a workspace.
   */
  orgId?: string | null;
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required?.length) return true;
    const { user } = ctx.switchToHttp().getRequest();
    if (!user) throw new ForbiddenException("Not authenticated");
    // admin passes everything; roles are additive
    if (user.role === "admin" || required.includes(user.role)) return true;
    throw new ForbiddenException(`Requires one of: ${required.join(", ")}`);
  }
}
