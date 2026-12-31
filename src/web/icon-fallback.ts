import { nextIconFallback } from "../shared/icon-fallback";
import { assetUrl } from "./asset";

export function fallbackIcon(event: Event) {
  const image = event.currentTarget as HTMLImageElement;
  const next = nextIconFallback(image.dataset.iconFallback === "1", assetUrl("icons/placeholder.svg"));
  if (!next) {
    image.onerror = null;
    image.removeAttribute("src");
    return;
  }
  image.dataset.iconFallback = "1";
  image.src = next;
}
