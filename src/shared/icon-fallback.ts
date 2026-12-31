export function nextIconFallback(alreadyFailed: boolean, placeholder: string): string | null {
  if (alreadyFailed) return null;
  return placeholder;
}
