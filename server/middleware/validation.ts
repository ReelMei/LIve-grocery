import type { Response } from "express"
import { z } from "zod"

export const invalidFields = (res: Response, error: z.ZodError) => {
    const { fieldErrors, formErrors } = z.flattenError(error)
    return res.status(400).json({
        message: "Please check the submitted fields.",
        fieldErrors: formErrors.length ? { ...fieldErrors, form: formErrors } : fieldErrors,
    })
}
