-- Shared rate-limit counters (RATE_LIMIT_STORE=postgres). UNLOGGED: they are not WAL-logged and
-- are emptied after a database crash, which only resets the limits.
CREATE UNLOGGED TABLE "RateLimitCounter" (
    "key" VARCHAR(300) NOT NULL,
    "hits" INTEGER NOT NULL,
    "resetAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RateLimitCounter_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "RateLimitCounter_resetAt_idx" ON "RateLimitCounter"("resetAt");
