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
