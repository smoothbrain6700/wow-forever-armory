export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function errorCode(data: unknown): string {
  if (!data || typeof data !== "object") return "error";
  const error = (data as { error?: unknown }).error;
  if (typeof error === "string" && error) return error;
  if (error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  return "error";
}

export function messageFromResponse(status: number, data: unknown, raw: string): string {
  if (data && typeof data === "object") {
    const error = (data as { error?: unknown }).error;
    if (error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string" && (error as { message: string }).message.trim()) {
      return (error as { message: string }).message;
    }
    if (error === "sign_in_required") {
      return "Grok Bot sign-in is required. Reload the page, sign in, and try the access key again.";
    }
    if (typeof error === "string" && error.trim()) return error;
  }
  if (raw.trim().startsWith("<")) {
    return `The server returned a web page (HTTP ${status}) instead of an app response.`;
  }
  return `The server returned HTTP ${status} with no error message.`;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "network_error", "The app could not reach the server.");
  }
  if (response.status === 204) return undefined as T;
  const raw = await response.text();
  let data: unknown = {};
  if (raw) {
    try {
      data = JSON.parse(raw) as unknown;
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw new ApiError(response.status, errorCode(data), messageFromResponse(response.status, data, raw));
  }
  if (data === null) {
    throw new ApiError(response.status, "invalid_response", `The server returned a non-JSON response (HTTP ${response.status}).`);
  }
  return data as T;
}
