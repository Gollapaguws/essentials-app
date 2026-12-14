-- Invite links that bring one person into one workspace (Phase 3, ONB-003).
--
-- The raw token is never stored: only its SHA-256 hash, so a database read
-- cannot mint a working link. A membership is created when the link is
-- accepted, so an unaccepted invite leaves no account or membership behind.
CREATE TABLE "WorkspaceInvite" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "invitedBy" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedBy" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceInvite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WorkspaceInvite_tokenHash_key" ON "WorkspaceInvite"("tokenHash");
CREATE INDEX "WorkspaceInvite_orgId_createdAt_idx" ON "WorkspaceInvite"("orgId", "createdAt");
CREATE INDEX "WorkspaceInvite_email_idx" ON "WorkspaceInvite"("email");
CREATE INDEX "WorkspaceInvite_expiresAt_idx" ON "WorkspaceInvite"("expiresAt");

-- One live invite per (workspace, email). Resending rotates the existing row's
-- token instead of inserting a second one, so a person never holds two links.
CREATE UNIQUE INDEX "WorkspaceInvite_pending_email"
    ON "WorkspaceInvite" ("orgId", lower("email"))
    WHERE "acceptedAt" IS NULL AND "revokedAt" IS NULL;

ALTER TABLE "WorkspaceInvite"
    ADD CONSTRAINT "WorkspaceInvite_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkspaceInvite"
    ADD CONSTRAINT "WorkspaceInvite_invitedBy_fkey"
    FOREIGN KEY ("invitedBy") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkspaceInvite"
    ADD CONSTRAINT "WorkspaceInvite_acceptedBy_fkey"
    FOREIGN KEY ("acceptedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
