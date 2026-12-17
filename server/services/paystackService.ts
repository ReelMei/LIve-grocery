import { createHmac, timingSafeEqual } from "node:crypto";

const DEFAULT_PAYSTACK_BASE_URL = "https://api.paystack.co";
const PAYSTACK_TIMEOUT_MS = 15_000;

export class PaystackError extends Error {
  readonly statusCode: number;
  readonly retryable: boolean;

  constructor(message: string, statusCode: number, retryable: boolean) {
    super(message);
    this.name = "PaystackError";
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

export interface InitializeTransactionInput {
  email: string;
  amountKobo: number;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
}

export interface InitializeTransactionResult {
  authorizationUrl: string;
  accessCode: string;
  reference: string;
}

export interface VerifyTransactionResult {
  status: string;
  reference: string;
  amountKobo: number;
  currency: string;
  gatewayResponse: string | null;
  paidAt: string | null;
  raw: unknown;
}

function getBaseUrl(): string {
  const configured = process.env.PAYSTACK_BASE_URL?.trim();
  return (configured || DEFAULT_PAYSTACK_BASE_URL).replace(/\/$/, "");
}

function getSecretKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!key) {
    throw new PaystackError("Paystack secret key is not configured.", 500, false);
  }
  return key;
}

export async function initializeTransaction(
  input: InitializeTransactionInput,
): Promise<InitializeTransactionResult> {
  const secretKey = getSecretKey();
  const url = `${getBaseUrl()}/transaction/initialize`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: input.email,
        amount: input.amountKobo,
        currency: "NGN",
        reference: input.reference,
        callback_url: input.callbackUrl,
        channels: ["card"],
        metadata: input.metadata,
      }),
      signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Network error contacting Paystack.";
    throw new PaystackError(`Paystack initialize request failed: ${message}`, 0, true);
  }

  const payload = (await response.json().catch(() => null)) as {
    status?: boolean;
    message?: string;
    data?: {
      authorization_url?: string;
      access_code?: string;
      reference?: string;
    };
  } | null;

  if (!response.ok) {
    const retryable = response.status >= 500 || response.status === 429;
    const message = payload?.message || `Paystack returned HTTP ${response.status}.`;
    throw new PaystackError(message, response.status, retryable);
  }

  const authorizationUrl = payload?.data?.authorization_url;
  const accessCode = payload?.data?.access_code;
  const reference = payload?.data?.reference || input.reference;

  if (!payload?.status || typeof authorizationUrl !== "string" || typeof accessCode !== "string") {
    throw new PaystackError(
      payload?.message || "Paystack returned an invalid initialization payload.",
      response.status,
      false,
    );
  }

  return {
    authorizationUrl,
    accessCode,
    reference,
  };
}

export async function verifyTransaction(reference: string): Promise<VerifyTransactionResult> {
  const secretKey = getSecretKey();
  const url = `${getBaseUrl()}/transaction/verify/${encodeURIComponent(reference)}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${secretKey}`,
      },
      signal: AbortSignal.timeout(PAYSTACK_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Network error contacting Paystack.";
    throw new PaystackError(`Paystack verify request failed: ${message}`, 0, true);
  }

  const payload = (await response.json().catch(() => null)) as {
    status?: boolean;
    message?: string;
    data?: {
      status?: string;
      reference?: string;
      amount?: number;
      currency?: string;
      gateway_response?: string | null;
      paid_at?: string | null;
    };
  } | null;

  if (!response.ok) {
    const retryable = response.status >= 500 || response.status === 429;
    const message = payload?.message || `Paystack verify returned HTTP ${response.status}.`;
    throw new PaystackError(message, response.status, retryable);
  }

  if (!payload?.status || !payload.data) {
    throw new PaystackError(
      payload?.message || "Paystack returned an invalid verification payload.",
      response.status,
      false,
    );
  }

  return {
    status: String(payload.data.status ?? "").toLowerCase(),
    reference: String(payload.data.reference ?? ""),
    amountKobo: typeof payload.data.amount === "number" ? payload.data.amount : -1,
    currency: String(payload.data.currency ?? "").toUpperCase(),
    gatewayResponse: payload.data.gateway_response ?? null,
    paidAt: payload.data.paid_at ?? null,
    raw: payload.data,
  };
}

export function verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!secretKey || !Buffer.isBuffer(rawBody) || !signatureHeader) {
    return false;
  }

  const provided = signatureHeader.trim().toLowerCase();
  if (!provided) {
    return false;
  }

  const expected = createHmac("sha512", secretKey).update(rawBody).digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, providedBuf);
}
