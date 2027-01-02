-- A preset can be used at several checks of the same products.
ALTER TABLE "QcPreset" ADD COLUMN "stages" "QcStage"[];
UPDATE "QcPreset" SET "stages" = ARRAY["stage"];
ALTER TABLE "QcPreset" DROP COLUMN "stage";

-- The list a check is picked from when a preset is made.
CREATE TABLE "QcDefaultCheck" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "stages" "QcStage"[],
    "check" JSONB NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "QcDefaultCheck_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "QcDefaultCheck_label_key" ON "QcDefaultCheck"("label");

INSERT INTO "QcDefaultCheck" ("id", "label", "stages", "check", "seq", "updatedAt") VALUES
  ('default_01', 'Moisture content', ARRAY['IQC']::"QcStage"[], '{"key": "c1", "label": "Moisture content", "type": "measure", "min": null, "max": null, "unit": "%", "tool": "Moisture analyser"}', 1, CURRENT_TIMESTAMP),
  ('default_02', 'Melt flow index (MFI)', ARRAY['IQC']::"QcStage"[], '{"key": "c1", "label": "Melt flow index (MFI)", "type": "measure", "min": null, "max": null, "unit": "g/10 min", "tool": "MFI tester"}', 2, CURRENT_TIMESTAMP),
  ('default_03', 'Colour match against the masterbatch standard', ARRAY['IQC']::"QcStage"[], '{"key": "c1", "label": "Colour match against the masterbatch standard", "type": "ok"}', 3, CURRENT_TIMESTAMP),
  ('default_04', 'COA and lot number check', ARRAY['IQC']::"QcStage"[], '{"key": "c1", "label": "COA and lot number check", "type": "ok"}', 4, CURRENT_TIMESTAMP),
  ('default_05', 'Dimensions at critical points', ARRAY['FIRST_QC']::"QcStage"[], '{"key": "c1", "label": "Dimensions at critical points", "type": "measure", "min": null, "max": null, "unit": "mm", "tool": "Vernier"}', 5, CURRENT_TIMESTAMP),
  ('default_06', 'Part weight', ARRAY['FIRST_QC']::"QcStage"[], '{"key": "c1", "label": "Part weight", "type": "measure", "min": null, "max": null, "unit": "g", "tool": "Scale"}', 6, CURRENT_TIMESTAMP),
  ('default_07', 'Shot weight', ARRAY['FIRST_QC']::"QcStage"[], '{"key": "c1", "label": "Shot weight", "type": "measure", "min": null, "max": null, "unit": "g", "tool": "Scale"}', 7, CURRENT_TIMESTAMP),
  ('default_08', 'No flash marks', ARRAY['FIRST_QC']::"QcStage"[], '{"key": "c1", "label": "No flash marks", "type": "ok"}', 8, CURRENT_TIMESTAMP),
  ('default_09', 'No sink marks', ARRAY['FIRST_QC']::"QcStage"[], '{"key": "c1", "label": "No sink marks", "type": "ok"}', 9, CURRENT_TIMESTAMP),
  ('default_10', 'No warpage or bending', ARRAY['FIRST_QC']::"QcStage"[], '{"key": "c1", "label": "No warpage or bending", "type": "ok"}', 10, CURRENT_TIMESTAMP),
  ('default_11', 'Colour and gloss match against the master sample', ARRAY['FIRST_QC']::"QcStage"[], '{"key": "c1", "label": "Colour and gloss match against the master sample", "type": "ok"}', 11, CURRENT_TIMESTAMP),
  ('default_12', 'No silver streaks or splay (moisture sign)', ARRAY['FINAL_QC']::"QcStage"[], '{"key": "c1", "label": "No silver streaks or splay (moisture sign)", "type": "ok"}', 12, CURRENT_TIMESTAMP),
  ('default_13', 'No flow lines or weld lines', ARRAY['FINAL_QC']::"QcStage"[], '{"key": "c1", "label": "No flow lines or weld lines", "type": "ok"}', 13, CURRENT_TIMESTAMP),
  ('default_14', 'No burn marks or black spots', ARRAY['FINAL_QC']::"QcStage"[], '{"key": "c1", "label": "No burn marks or black spots", "type": "ok"}', 14, CURRENT_TIMESTAMP),
  ('default_15', 'No bubbles or voids', ARRAY['FINAL_QC']::"QcStage"[], '{"key": "c1", "label": "No bubbles or voids", "type": "ok"}', 15, CURRENT_TIMESTAMP),
  ('default_16', 'No scratches, dents or drag marks', ARRAY['FINAL_QC']::"QcStage"[], '{"key": "c1", "label": "No scratches, dents or drag marks", "type": "ok"}', 16, CURRENT_TIMESTAMP),
  ('default_17', 'No oil or grease contamination', ARRAY['FINAL_QC']::"QcStage"[], '{"key": "c1", "label": "No oil or grease contamination", "type": "ok"}', 17, CURRENT_TIMESTAMP),
  ('default_18', 'Count and quantity', ARRAY['PDI']::"QcStage"[], '{"key": "c1", "label": "Count and quantity", "type": "count", "expect": null}', 18, CURRENT_TIMESTAMP),
  ('default_19', 'Packing standard', ARRAY['PDI']::"QcStage"[], '{"key": "c1", "label": "Packing standard", "type": "ok"}', 19, CURRENT_TIMESTAMP),
  ('default_20', 'Labels and barcodes', ARRAY['PDI']::"QcStage"[], '{"key": "c1", "label": "Labels and barcodes", "type": "ok"}', 20, CURRENT_TIMESTAMP),
  ('default_21', 'Cosmetic checks', ARRAY['PDI']::"QcStage"[], '{"key": "c1", "label": "Cosmetic checks", "type": "ok"}', 21, CURRENT_TIMESTAMP);
