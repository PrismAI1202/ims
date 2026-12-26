-- The customer POs a material request was for, kept on the request so it still says so after the job is finished.
ALTER TABLE "MaterialRequest" ADD COLUMN "poNumbers" TEXT[] DEFAULT ARRAY[]::TEXT[];
