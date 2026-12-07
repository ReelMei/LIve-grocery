# PostgreSQL setup

Run Prisma commands from the `server` directory with `DATABASE_URL` set to the
target PostgreSQL database.

For a fresh database, run `npx prisma migrate deploy` to create the tables and
apply the address migration.

For an existing database with the original schema and no Prisma migration
history, first compare it with the baseline migration. Once you have confirmed
the schemas match, run:

```sh
npx prisma migrate resolve --applied 20261206000000_baseline
npx prisma migrate deploy
```

The address migrations preserve existing coordinate values while making both
columns nullable. If an owner has multiple defaults, the migration keeps the
most recently updated one and adds a unique index for default addresses.
Run `npx prisma generate` after editing the schema.

For local storefront use, set `JWT_SECRET` and start the API with `npm start` on
port 7000. Vite proxies `/api` to that port. Set the client's
`VITE_API_BASE_URL` if the API is served at a different base path or origin.
Public signup reserves the comma-separated addresses in `ADMIN_EMAILS`.

To run the HTTP integration suite, apply the migrations to a disposable
PostgreSQL database and supply that connection string as `TEST_DATABASE_URL`.
From `server`, run `npm test`. For browser coverage, install Chromium with
`npx playwright install chromium` from `client`, then run `npm run test:e2e`
from that directory with the same disposable database. The browser suite
starts its own API and storefront and creates a test shopper.
