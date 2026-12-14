import { IsEmail, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from "class-validator";
import type { Role } from "@essentials/db";

/**
 * The roles a workspace membership may hold. `admin` is deliberately absent: it
 * is platform-wide and cannot be granted by joining a workspace.
 */
export const MEMBER_ROLES: readonly Role[] = [
  "promoter",
  "venue_manager",
  "door",
  "artist",
  "guest",
];

export class CreateOrganisationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;
}

/**
 * The roles an invite may grant. Narrower than `MEMBER_ROLES`: a workspace invite
 * never makes a platform admin, and a DJ or guest has no workspace meaning.
 */
export const INVITE_ROLES = ["promoter", "venue_manager", "door"] as const;

export class CreateInviteDto {
  @IsEmail()
  email!: string;

  @IsIn(INVITE_ROLES as unknown as string[])
  role!: Role;
}

export class AddOrganisationMemberDto {
  @IsEmail()
  email!: string;

  @IsIn(MEMBER_ROLES as unknown as string[])
  role!: Role;
}

export class UpdateOrganisationMemberDto {
  @IsIn(MEMBER_ROLES as unknown as string[])
  role!: Role;
}

export class UpdateVenueManagerDto {
  /** The account to hand the venue to; null or omitted unassigns it. */
  @IsOptional()
  @ValidateIf((dto: UpdateVenueManagerDto) => dto.managerId !== null)
  @IsString()
  managerId?: string | null;
}
