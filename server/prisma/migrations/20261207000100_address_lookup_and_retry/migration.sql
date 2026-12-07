CREATE INDEX "Address_userId_idx" ON "Address"("userId");

CREATE TABLE "AddressCreation" (
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "addressId" TEXT,
    CONSTRAINT "AddressCreation_pkey" PRIMARY KEY ("userId", "key"),
    CONSTRAINT "AddressCreation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AddressCreation_addressId_fkey" FOREIGN KEY ("addressId") REFERENCES "Address"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "AddressCreation_addressId_idx" ON "AddressCreation"("addressId");
