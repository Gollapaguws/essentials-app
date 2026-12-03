import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { prisma } from "@essentials/db";
import { PlatformService } from "../platform/platform.service";
import { UsersService } from "../users/users.service";
import type { SubmitPartnerApplicationDto } from "./partner.dto";

const APPLICATION_SELECT = {
  id: true,
  businessName: true,
  contactName: true,
  email: true,
  phone: true,
  location: true,
  links: true,
  about: true,
  status: true,
  organisationId: true,
  decidedBy: true,
  decidedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * Partner applications: the public questionnaire behind "Partner with us" and
 * the admin decision on each one. Approving creates the workspace and either
 * attaches the applicant's existing promoter account or provisions a promoter
 * login for them; rejecting just records the decision. Nothing is emailed on
 * submit — the account notice goes out only when a login is actually created,
 * exactly like a manually provisioned account.
 */
@Injectable()
export class PartnerService {
  constructor(
    private readonly platform: PlatformService,
    private readonly users: UsersService,
  ) {}

  /** Public: file an application. Always starts pending, whatever is sent. */
  submit(dto: SubmitPartnerApplicationDto) {
    return prisma.partnerApplication.create({
      data: {
        businessName: dto.businessName.trim(),
        contactName: dto.contactName.trim(),
        email: dto.email.trim().toLowerCase(),
        phone: dto.phone?.trim() || null,
        location: dto.location?.trim() || null,
        links: dto.links?.trim() || null,
        about: dto.about.trim(),
        status: "pending",
      },
      select: APPLICATION_SELECT,
    });
  }

  /** Admin: every application, newest first, optionally one status only. */
  async list(status?: string) {
    if (status !== undefined && !["pending", "approved", "rejected"].includes(status)) {
      throw new BadRequestException("Unknown status.");
    }
    return prisma.partnerApplication.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: "desc" },
      select: APPLICATION_SELECT,
    });
  }

  /**
   * Admin: approve or reject. Approval creates the workspace named in the
   * application and gets the applicant into it: a missing account is
   * provisioned as a promoter (the temporary password is returned once, for
   * the admin to pass on), an existing promoter account is attached, and an
   * account with any other role is left alone so the decision stays visible.
   */
  async decide(id: string, decision: "approve" | "reject", actorEmail: string) {
    const existing = await prisma.partnerApplication.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Application not found.");
    if (existing.status !== "pending") {
      throw new ConflictException("This application was already decided.");
    }

    if (decision === "reject") {
      const application = await prisma.partnerApplication.update({
        where: { id },
        data: { status: "rejected", decidedBy: actorEmail, decidedAt: new Date() },
        select: APPLICATION_SELECT,
      });
      return { application, organisation: null, provisioned: null, attached: false };
    }

    const organisation = await this.platform.createOrganisation(existing.businessName);

    const account = await prisma.user.findUnique({
      where: { email: existing.email },
      select: { id: true, role: true },
    });
    let provisioned: { email: string; temporaryPassword: string } | null = null;
    let attached = false;
    if (!account) {
      provisioned = await this.users.provisionPromoterForOrganisation(existing.email, organisation.id);
      attached = true;
    } else if (account.role === "promoter") {
      await this.platform.addMember(organisation.id, existing.email, "promoter");
      attached = true;
    }

    const application = await prisma.partnerApplication.update({
      where: { id },
      data: {
        status: "approved",
        organisationId: organisation.id,
        decidedBy: actorEmail,
        decidedAt: new Date(),
      },
      select: APPLICATION_SELECT,
    });
    return { application, organisation, provisioned, attached };
  }
}
