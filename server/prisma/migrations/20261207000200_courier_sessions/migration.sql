BEGIN;

LOCK TABLE "DeliveryPartner" IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "DeliveryPartner"
        GROUP BY lower(regexp_replace("email", '^[[:space:]]+|[[:space:]]+$', '', 'g'))
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'Resolve duplicate courier emails after case and whitespace normalization before applying this migration';
    END IF;
END $$;

UPDATE "DeliveryPartner"
SET "email" = lower(regexp_replace("email", '^[[:space:]]+|[[:space:]]+$', '', 'g')),
    "isActive" = coalesce("isActive", false);

ALTER TABLE "DeliveryPartner"
    ALTER COLUMN "isActive" SET NOT NULL,
    ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0,
    ADD CONSTRAINT "DeliveryPartner_email_normalized_check"
        CHECK ("email" = lower(regexp_replace("email", '^[[:space:]]+|[[:space:]]+$', '', 'g')));

COMMIT;
