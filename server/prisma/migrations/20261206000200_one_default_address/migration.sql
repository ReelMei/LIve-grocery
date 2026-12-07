BEGIN;

LOCK TABLE "Address" IN SHARE ROW EXCLUSIVE MODE;

WITH ranked_defaults AS (
    SELECT "id", row_number() OVER (
        PARTITION BY "userId"
        ORDER BY "updatedAt" DESC, "createdAt" DESC, "id"
    ) AS rank
    FROM "Address"
    WHERE "isDefault"
)
UPDATE "Address" AS address
SET "isDefault" = false
FROM ranked_defaults
WHERE address."id" = ranked_defaults."id" AND ranked_defaults.rank > 1;

CREATE UNIQUE INDEX "Address_one_default_per_user"
    ON "Address" ("userId") WHERE "isDefault";

COMMIT;
