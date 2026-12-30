import { getIdentity } from "../../cursor/identity";
import { clientIp } from "./rate-limit";

// Per-client login limit key.
//
// The private Grok Build app sits behind Grok Bot sign-in. The auth gate
// verifies the viewer and injects a short-lived RS256 JWT in
// x-cursor-identity-v2 (or x-cursor-identity). It strips or overwrites any
// client-supplied copy of those headers before the request reaches this app.
// getIdentity checks the signature, issuer, audience, and expiry. A raw
// header value is never used as the bucket key.
//
// Use the verified `sub` only when the helper reports verified: true and
// simulated: false. The local simulated viewer is ignored: nothing verified
// it, and every local request would otherwise share one bucket.
//
// When no verified identity is available, fall back to the socket address.
// Client-supplied forwarding headers are ignored. Distinct verified
// identities keep separate buckets even when they share one proxy socket.
export async function redeemClientKey(request: Request, socketAddress: string | undefined): Promise<string> {
  const identity = await getIdentity(request);
  if (identity.verified && !identity.simulated && identity.sub) {
    return `id:${identity.sub}`;
  }
  return `ip:${clientIp(socketAddress, "local")}`;
}
