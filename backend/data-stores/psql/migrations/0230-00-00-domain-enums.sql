-- The previous checks already require exactly these values. No data is remapped.
DO $$ BEGIN
  CREATE TYPE email_locales AS ENUM ('en', 'es');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE TYPE report_resolutions AS ENUM ('hide', 'dismiss');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE TYPE refund_review_reasons AS ENUM ('sale', 'credits', 'ledger');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE user_emails
  DROP CONSTRAINT IF EXISTS ck_user_emails__locale,
  ALTER COLUMN locale TYPE email_locales USING locale::email_locales;
ALTER TABLE content_reports
  DROP CONSTRAINT IF EXISTS ck_content_reports__resolution,
  ALTER COLUMN resolution TYPE report_resolutions USING resolution::report_resolutions;
ALTER TABLE payment_refund_reviews
  DROP CONSTRAINT IF EXISTS ck_payment_refund_reviews__reason,
  ALTER COLUMN reason TYPE refund_review_reasons USING reason::refund_review_reasons;
