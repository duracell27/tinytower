-- AlterTable
ALTER TABLE "PlayerState" ADD COLUMN "businessmanTask" JSONB;
ALTER TABLE "PlayerState" ADD COLUMN "businessmanTaskCooldownUntil" BIGINT NOT NULL DEFAULT 0;
