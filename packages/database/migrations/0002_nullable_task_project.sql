-- Allow no-repository tasks and runs (project_id nullable).
ALTER TABLE "tasks" ALTER COLUMN "project_id" DROP NOT NULL;
ALTER TABLE "runs" ALTER COLUMN "project_id" DROP NOT NULL;
