import { getIdentity } from "../../cursor/identity";
import { clientIp } from "./rate-limit";

// Write-limit key for add and refresh.
//
// A private or team Grok Build app sits behind sign-in. The gate injects a
// signed viewer token in x-cursor-identity-v2 (or x-cursor-identity) and
// strips a client-supplied copy. getIdentity checks the signature, issuer,
// audience, and expiry. A raw header is never used as the bucket key.
//
// Use the verified `sub` only when the helper reports verified: true and
// simulated: false. The local simulated viewer is ignored.
//
// A public app, or any request with no verified identity, falls back to the
// socket address. Forwarding headers are ignored.
export async function clientKey(request: Request, socketAddress: string | undefined): Promise<string> {
  const identity = await getIdentity(request);
  if (identity.verified && !identity.simulated && identity.sub) {
    return `id:${identity.sub}`;
  }
  return `ip:${clientIp(socketAddress, "local")}`;
}
