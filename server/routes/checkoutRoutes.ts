import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import auth, { customer } from "../middleware/auth.js";
import { invalidFields } from "../middleware/validation.js";
import { CheckoutError, createCheckout, type CheckoutInput } from "../services/checkoutService.js";

const checkoutRouter = Router();
checkoutRouter.use(auth, customer);

const requiredText = z
  .string()
  .trim()
  .min(1, "This field is required.")
  .refine((value) => !value.includes(String.fromCharCode(0)), "Remove the null character");

const inlineAddressSchema = z.strictObject({
  label: requiredText,
  address: requiredText,
  city: requiredText,
  state: requiredText,
  zip: requiredText,
  isDefault: z.boolean().optional(),
});

const checkoutItemSchema = z.strictObject({
  productId: z.uuid("Provide a valid product ID."),
  portions: z
    .number()
    .int("Portions must be a whole number.")
    .min(1, "Portions must be at least 1."),
});

const checkoutBodySchema = z
  .strictObject({
    addressId: z.uuid("Provide a valid address ID.").optional(),
    address: inlineAddressSchema.optional(),
    saveAddress: z.boolean().optional(),
    items: z
      .array(checkoutItemSchema)
      .min(1, "Add at least one item to checkout.")
      .refine(
        (items) => new Set(items.map((item) => item.productId)).size === items.length,
        "Duplicate products are not allowed in checkout.",
      ),
  })
  .superRefine((data, ctx) => {
    const hasAddressId = data.addressId !== undefined;
    const hasInlineAddress = data.address !== undefined;

    if (hasAddressId && hasInlineAddress) {
      ctx.addIssue({
        code: "custom",
        path: ["address"],
        message: "Provide either addressId or an inline address, not both.",
      });
    } else if (!hasAddressId && !hasInlineAddress) {
      ctx.addIssue({
        code: "custom",
        path: ["address"],
        message: "Provide a saved addressId or an inline delivery address.",
      });
    }

    if (hasAddressId && data.saveAddress !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["saveAddress"],
        message: "saveAddress can only be used with an inline address.",
      });
    }
  });

checkoutRouter.post("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const keyResult = z.uuid().safeParse(req.get("Idempotency-Key"));
    if (!keyResult.success) {
      return res.status(400).json({
        message: "A valid UUID Idempotency-Key header is required.",
        fieldErrors: {
          "Idempotency-Key": ["Provide a valid UUID Idempotency-Key header."],
        },
      });
    }

    const parsed = checkoutBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return invalidFields(res, parsed.error);
    }

    const input: CheckoutInput =
      parsed.data.addressId !== undefined
        ? {
            addressId: parsed.data.addressId,
            items: parsed.data.items,
          }
        : {
            address: parsed.data.address!,
            saveAddress: parsed.data.saveAddress ?? false,
            items: parsed.data.items,
          };

    const result = await createCheckout({
      userId: req.user!.id,
      idempotencyKey: keyResult.data,
      input,
    });

    return res.status(201).json(result);
  } catch (error) {
    if (error instanceof CheckoutError) {
      return res.status(error.status).json({
        message: error.message,
        ...(error.extra ?? {}),
      });
    }
    return next(error);
  }
});

export default checkoutRouter;
