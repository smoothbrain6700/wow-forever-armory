import { compose } from "../src/server/compose";

type AppFetch = (request: Request) => Response | Promise<Response>;

let pending: Promise<AppFetch> | null = null;

async function appFetch(): Promise<AppFetch> {
  pending ??= compose().then((composed) => composed.app.fetch.bind(composed.app));
  try {
    return await pending;
  } catch (error) {
    pending = null;
    throw error;
  }
}

async function handle(request: Request): Promise<Response> {
  try {
    const fetchApp = await appFetch();
    return await fetchApp(request);
  } catch {
    return Response.json(
      { error: { code: "unavailable", message: "The armory could not start", details: [] } },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
export const HEAD = handle;
