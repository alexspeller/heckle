import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { log } from "../util/logger.js";

/**
 * Resolve and load the tweaks rubric (design guidance) for the current
 * project.
 *
 * Resolution order:
 *   1. `HECKLE_TWEAKS_RUBRIC_PATH` env var if set (absolute or cwd-relative).
 *   2. `<cwd>/tweaks.md` — project-local override. Claude Code spawns this
 *      MCP subprocess with the project root as cwd, so a project that
 *      wants a custom rubric just drops a tweaks.md in its root.
 *   3. The bundled default rubric shipped with this MCP server
 *      (`<repo>/tweaks.md`, resolved relative to the compiled binary).
 *
 * Read fresh on every call (no cache) so editing the rubric mid-session
 * takes effect immediately.
 *
 * Returns null only if all three resolution paths fail (which would mean
 * the bundled rubric got deleted from the install — a bug).
 */
export async function loadRubric(): Promise<string | null> {
  for (const path of candidatePaths()) {
    try {
      return await readFile(path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        continue; // try the next candidate
      }
      log.warn("failed to read tweaks rubric", {
        path,
        err: String(err),
      });
      // fall through to next candidate on any read error
    }
  }
  log.warn("no tweaks rubric found in any candidate path");
  return null;
}

function candidatePaths(): string[] {
  const out: string[] = [];
  const env = process.env["HECKLE_TWEAKS_RUBRIC_PATH"];
  if (env) out.push(resolve(process.cwd(), env));
  out.push(resolve(process.cwd(), "tweaks.md"));
  out.push(bundledRubricPath());
  return out;
}

/**
 * Path to the rubric file that ships with this MCP server. Compiled JS
 * lives at `<repo>/dist/server/tools/tweaks-rubric.js`; the rubric file is
 * at `<repo>/tweaks.md`. Three levels up.
 */
function bundledRubricPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "..", "..", "..", "tweaks.md");
}
