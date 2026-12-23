/**
 * Who "me" is, for Mine: whom the settings page names under each connection (the read token's
 * owner, or whom I chose there; components/me-control.tsx). The api hands them over with the rest
 * of what the sync knows (`me` of GET /api/meta).
 */
import { useMeta } from "./queries";

/** Nobody, the same list each time, until the api has said or while the settings name no one. */
const NOBODY: string[] = [];

/** The people I am, as the settings page says. */
export function useMe(): { ids: string[] } {
  return { ids: useMeta().data?.me ?? NOBODY };
}
