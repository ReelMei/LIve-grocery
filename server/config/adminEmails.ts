export const normalizeEmail = (email: string) => email.trim().toLowerCase()

export const isAdminEmail = (email: string) =>
    email.length > 0 && (process.env.ADMIN_EMAILS ?? "").split(",").map(normalizeEmail).includes(email.toLowerCase())
