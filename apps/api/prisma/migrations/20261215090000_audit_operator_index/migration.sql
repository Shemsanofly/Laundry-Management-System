-- Platform audit log filtered by operator, and the check that records a repeated aggregate read
-- (revenue, usage) once per window.
CREATE INDEX "AuditLog_actorPlatformUserId_createdAt_idx" ON "AuditLog"("actorPlatformUserId", "createdAt");
