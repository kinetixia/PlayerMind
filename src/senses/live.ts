// One look at a running playtest: the screenshot first, then the Client probe right after it.
import type { Engine } from "../engine.js";
import { StudioError } from "../studio/client.js";
import { choose, withStudio } from "../studio/project.js";
import { inspectClient } from "./client.js";
import { decodeJpeg } from "./jpeg.js";
import { decodePng, type Frame } from "./png.js";
import { CLIENT_PROBE } from "./probe.js";

export async function capture(e: Engine, wanted?: string, signal?: AbortSignal) {
  const index = await e.loadIndex();
  return withStudio(async (studio) => {
    const { choice } = await choose(studio, e.ws.root, index, wanted);
    const { id, name } = choice.studio;
    if ((await studio.state(id)).playing === false) throw new StudioError(`"${name}" is not playing. Start the playtest and open the screen you want to check.`);
    let frame: Frame | undefined, lossy = false, problem = "";
    try {
      const bytes = await studio.screenshot(id);
      lossy = bytes[0] === 0xff;
      frame = lossy ? decodeJpeg(bytes) : decodePng(bytes);
    } catch (error) {
      signal?.throwIfAborted();
      problem = (error as Error).message.slice(0, 200);
    }
    return { place: name, client: inspectClient(await studio.data(id, "Client", CLIENT_PROBE)), frame, lossy, problem };
  }, signal);
}
