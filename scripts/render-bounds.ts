import { PNG } from "pngjs";
import { alphaBounds, type RenderBounds } from "../src/shared/render-bounds";

export async function measureRenderBounds(fetchImpl: typeof fetch, url: string): Promise<RenderBounds | null> {
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return null;
    const png = PNG.sync.read(Buffer.from(await response.arrayBuffer()));
    return alphaBounds(png.data, png.width, png.height);
  } catch {
    return null;
  }
}
