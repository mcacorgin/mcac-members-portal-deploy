-- Client request, 9 Dec 2026: add five professional qualifications as
-- expertise tags. None is a vertical interest, so each shows in the
-- Profession panel and counts for the People profession filter. Data-only:
-- it adds rows, changes no member, and is safe to re-run.
INSERT INTO "expertise_tags" ("label") VALUES
  ('CMA (Cost & Management Accountant)'),
  ('ACCA'),
  ('US CPA'),
  ('CIMA'),
  ('CFA')
ON CONFLICT ("label") DO NOTHING;
