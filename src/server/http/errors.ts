export class AppError extends Error {
  status: number;
  code: string;
  details: unknown[];
  headers?: Record<string, string>;
  constructor(status: number, code: string, message: string, details: unknown[] = [], headers?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

export function errorBody(error: AppError) {
  return { error: { code: error.code, message: error.message, details: error.details } };
}
