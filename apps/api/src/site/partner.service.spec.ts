import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { prisma } from "@essentials/db";
import { PartnerService } from "./partner.service";

jest.mock("@essentials/db", () => ({
  prisma: {
    partnerApplication: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    user: { findUnique: jest.fn() },
  },
}));

const db = prisma as unknown as {
  partnerApplication: {
    create: jest.Mock;
    findMany: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
  };
  user: { findUnique: jest.Mock };
};

const dto = () => ({
  businessName: "  Nightshift Presents ",
  contactName: " Nia ",
  email: "  Promoter@Example.com ",
  phone: " 0123 ",
  location: undefined,
  links: undefined,
  about: "  Monthly amapiano nights. ",
});

function service() {
  const platform = {
    createOrganisation: jest.fn(),
    addMember: jest.fn(),
  };
  const users = { provisionPromoterForOrganisation: jest.fn() };
  return {
    service: new PartnerService(
      platform as never,
      users as never,
    ),
    platform,
    users,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("PartnerService.submit", () => {
  it("trims the fields, lowercases the email and always starts pending", async () => {
    const { service: partner } = service();
    db.partnerApplication.create.mockImplementation(({ data }: { data: unknown }) => data);

    const created = await partner.submit(dto());

    expect(db.partnerApplication.create).toHaveBeenCalledWith({
      data: {
        businessName: "Nightshift Presents",
        contactName: "Nia",
        email: "promoter@example.com",
        phone: "0123",
        location: null,
        links: null,
        about: "Monthly amapiano nights.",
        status: "pending",
      },
      select: expect.anything(),
    });
    expect(created).toMatchObject({ status: "pending" });
  });
});

describe("PartnerService.list", () => {
  it("returns newest first", async () => {
    const { service: partner } = service();
    await partner.list();
    expect(db.partnerApplication.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
      select: expect.anything(),
    });
  });

  it("filters by status and rejects an unknown one", async () => {
    const { service: partner } = service();
    await partner.list("pending");
    expect(db.partnerApplication.findMany).toHaveBeenCalledWith({
      where: { status: "pending" },
      orderBy: { createdAt: "desc" },
      select: expect.anything(),
    });
    await expect(partner.list("archived")).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe("PartnerService.decide", () => {
  const pending = {
    id: "app-1",
    businessName: "Nightshift Presents",
    email: "promoter@example.com",
    status: "pending",
  };

  it("rejects an unknown application", async () => {
    const { service: partner } = service();
    db.partnerApplication.findUnique.mockResolvedValue(null);
    await expect(partner.decide("nope", "approve", "admin@example.com")).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it("refuses to decide twice", async () => {
    const { service: partner } = service();
    db.partnerApplication.findUnique.mockResolvedValue({ ...pending, status: "approved" });
    await expect(partner.decide("app-1", "reject", "admin@example.com")).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(db.partnerApplication.update).not.toHaveBeenCalled();
  });

  it("reject records who decided and when", async () => {
    const { service: partner } = service();
    db.partnerApplication.findUnique.mockResolvedValue(pending);
    db.partnerApplication.update.mockImplementation(({ data }: { data: unknown }) => data);

    const result = await partner.decide("app-1", "reject", "admin@example.com");

    expect(db.partnerApplication.update).toHaveBeenCalledWith({
      where: { id: "app-1" },
      data: {
        status: "rejected",
        decidedBy: "admin@example.com",
        decidedAt: expect.any(Date),
      },
      select: expect.anything(),
    });
    expect(result).toMatchObject({ organisation: null, provisioned: null, attached: false });
  });

  it("approve provisions a login and attaches it when the email is new", async () => {
    const { service: partner, platform, users } = service();
    db.partnerApplication.findUnique.mockResolvedValue(pending);
    db.user.findUnique.mockResolvedValue(null);
    platform.createOrganisation.mockResolvedValue({ id: "org-1", name: "Nightshift Presents" });
    users.provisionPromoterForOrganisation.mockResolvedValue({
      userId: "user-1",
      email: "promoter@example.com",
      temporaryPassword: "secret",
    });
    db.partnerApplication.update.mockImplementation(({ data }: { data: unknown }) => data);

    const result = await partner.decide("app-1", "approve", "admin@example.com");

    expect(platform.createOrganisation).toHaveBeenCalledWith("Nightshift Presents");
    expect(users.provisionPromoterForOrganisation).toHaveBeenCalledWith(
      "promoter@example.com",
      "org-1",
    );
    expect(db.partnerApplication.update).toHaveBeenCalledWith({
      where: { id: "app-1" },
      data: {
        status: "approved",
        organisationId: "org-1",
        decidedBy: "admin@example.com",
        decidedAt: expect.any(Date),
      },
      select: expect.anything(),
    });
    expect(result.attached).toBe(true);
    expect(result.provisioned).toMatchObject({ email: "promoter@example.com" });
  });

  it("approve attaches an existing promoter account instead of provisioning", async () => {
    const { service: partner, platform, users } = service();
    db.partnerApplication.findUnique.mockResolvedValue(pending);
    db.user.findUnique.mockResolvedValue({ id: "user-9", role: "promoter" });
    platform.createOrganisation.mockResolvedValue({ id: "org-1", name: "Nightshift Presents" });
    db.partnerApplication.update.mockImplementation(({ data }: { data: unknown }) => data);

    const result = await partner.decide("app-1", "approve", "admin@example.com");

    expect(users.provisionPromoterForOrganisation).not.toHaveBeenCalled();
    expect(platform.addMember).toHaveBeenCalledWith("org-1", "promoter@example.com", "promoter");
    expect(result).toMatchObject({ attached: true, provisioned: null });
  });

  it("approve leaves a non-promoter account alone", async () => {
    const { service: partner, platform, users } = service();
    db.partnerApplication.findUnique.mockResolvedValue(pending);
    db.user.findUnique.mockResolvedValue({ id: "user-9", role: "artist" });
    platform.createOrganisation.mockResolvedValue({ id: "org-1", name: "Nightshift Presents" });
    db.partnerApplication.update.mockImplementation(({ data }: { data: unknown }) => data);

    const result = await partner.decide("app-1", "approve", "admin@example.com");

    expect(users.provisionPromoterForOrganisation).not.toHaveBeenCalled();
    expect(platform.addMember).not.toHaveBeenCalled();
    expect(result).toMatchObject({ attached: false });
  });
});
