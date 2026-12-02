import { getTimezone } from "@dynatrace-sdk/user-preferences";
import { setTz } from "./timefmt.js";

/**
 * The user's timezone from their Dynatrace profile. The local dev server's runtime always answers "UTC",
 * so there the browser's own timezone is used instead; inside Dynatrace the profile setting wins.
 */
export const APP_TZ: string | undefined = (() => {
  let t: string | undefined;
  try { t = getTimezone() || undefined; } catch { t = undefined; }
  const local = typeof location !== "undefined" && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (local && (!t || t === "UTC")) { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return t; } }
  return t;
})();
setTz(APP_TZ);
