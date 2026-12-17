const apiBase = (import.meta.env.VITE_API_BASE_URL ?? "/api").replace(/\/$/, "")

export type FieldErrors = Record<string, string[] | undefined>

export class ApiError extends Error {
  readonly status: number
  readonly fieldErrors: FieldErrors

  constructor(status: number, message: string, fieldErrors: FieldErrors = {}) {
    super(message)
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

export async function apiRequest<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(options.headers)
  if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json")
  if (token) headers.set("Authorization", `Bearer ${token}`)
  const timeout = AbortSignal.timeout(15_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

  let response: Response
  let data: { message?: string; fieldErrors?: FieldErrors } | null
  try {
    response = await fetch(`${apiBase}${path}`, { ...options, headers, signal })
    if (response.status === 204) return undefined as T
    data = await response.json().catch((error) => {
      if (signal.aborted) throw error
      return null
    })
  } catch (error) {
    if (options.signal?.aborted) throw error
    if (timeout.aborted) throw new ApiError(0, "The request timed out. Please try again.")
    throw new ApiError(0, "Could not connect to the server. Please try again.")
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      response.status < 500 ? data?.message ?? "The request failed." : "The server is unavailable. Please try again.",
      data?.fieldErrors,
    )
  }
  if (data === null) throw new ApiError(0, "Could not read the server response. Please try again.")
  return data as T
}
