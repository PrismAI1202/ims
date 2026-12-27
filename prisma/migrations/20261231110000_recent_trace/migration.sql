-- Recent searches on Traceability, per user, so they show on every device the user signs in on.
CREATE TABLE "RecentTrace" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RecentTrace_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RecentTrace_userId_code_key" ON "RecentTrace"("userId", "code");
CREATE INDEX "RecentTrace_userId_at_idx" ON "RecentTrace"("userId", "at");
ALTER TABLE "RecentTrace" ADD CONSTRAINT "RecentTrace_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
