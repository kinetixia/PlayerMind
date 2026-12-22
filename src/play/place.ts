// Which place is open, asked before a playtest starts. The window title doesn't always show the place ID.
import { StudioError } from "../studio/client.js";
import type { Studio } from "../studio/session.js";

/** Runs in the Edit datamodel, so nothing has to be started for it. */
export const PLACE_CHECK = `-- playermind place check | Edit datamodel | read-only
return game:GetService("HttpService"):JSONEncode({v = 1, place = string.format("%.0f", game.PlaceId), game = string.format("%.0f", game.GameId)})`;

export interface PlaceIdentity {
  /** null: Studio didn't say */
  published: boolean | null;
  /** What a consent is bound to. Missing when nothing identifies the place. */
  key?: string;
}
const id = (v: unknown) => typeof v === "string" && /^\d{1,19}$/.test(v) ? v.replace(/^0+(?=\d)/, "") : undefined;

/** `shown` is the place ID from the window title. */
export async function identify(studio: Studio, window: string, shown?: number): Promise<PlaceIdentity> {
  let data: { v?: unknown; place?: unknown; game?: unknown } | undefined;
  try { data = await studio.data(window, "Edit", PLACE_CHECK) as typeof data; }
  catch (e) { if (!(e instanceof StudioError)) throw e; }
  const place = data?.v === 1 ? id(data.place) : undefined, game = data?.v === 1 ? id(data.game) : undefined;
  const title = shown === undefined ? undefined : String(shown);
  if (place === undefined || game === undefined) return title ? { published: true, key: title } : { published: null };
  // An unpublished place has no experience. Its place ID can still be the one of the template.
  if (game === "0") return title ? { published: true, key: title } : { published: false };
  return place === "0" ? { published: true, key: "experience-" + game } : { published: true, key: place };
}
export const needsConsent = (p: PlaceIdentity) => p.published !== false;
