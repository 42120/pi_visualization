export class ApiError extends Error {
  constructor(public code: string, message: string, public status = 400, public details?: unknown) { super(message); }
}
export function assert(condition: unknown, code: string, message: string, status = 400): asserts condition { if (!condition) throw new ApiError(code, message, status); }
export function errorMessage(error: unknown) { return error instanceof Error ? error.message : String(error); }
