import { IsEmail, IsIn, IsOptional, IsString, MaxLength } from "class-validator";

/**
 * The public "Partner with us" questionnaire. Everything an admin needs to
 * decide: what the workspace would be called, who runs it, and how to reach
 * them. The workspace itself is created only on approval.
 */
export class SubmitPartnerApplicationDto {
  @IsString()
  @MaxLength(80)
  businessName!: string;

  @IsString()
  @MaxLength(80)
  contactName!: string;

  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  links?: string;

  @IsString()
  @MaxLength(2000)
  about!: string;
}

export class DecidePartnerApplicationDto {
  @IsIn(["approve", "reject"])
  decision!: "approve" | "reject";
}
