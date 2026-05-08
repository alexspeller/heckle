/**
 * Browser capture helpers shared by the tweaks flow and the change-row
 * thumbnail path. Uses `modern-screenshot` (foreignObject-SVG approach).
 */

import { domToPng } from "modern-screenshot";

const HOST_ID = "__heckle_host";

/** Size budget for a full-page PNG, used to cap scale on huge pages. */
const PAGE_PX_CAP = 2_500_000; // ~2.5 MP → ~3–4MB PNG

/**
 * Capture the visible document as a PNG data URL, excluding our own dock.
 * Scale is clamped so we don't try to paint a 40-megapixel image on a very
 * tall page.
 */
export async function captureScreenshot(): Promise<string> {
  const target = document.body ?? document.documentElement;
  const rect = target.getBoundingClientRect();
  const rawArea = Math.max(1, rect.width) * Math.max(1, rect.height);
  const scale = Math.min(1, Math.sqrt(PAGE_PX_CAP / rawArea));
  return domToPng(target, {
    scale,
    filter: excludeHost,
    backgroundColor: getPageBackground() ?? "#ffffff",
  });
}

/**
 * Capture one element as a small PNG for the dock's change-row thumbnail.
 * Returns `undefined` on any failure — a missing thumb must never block a
 * change from being queued.
 */
export async function captureElementThumb(
  el: Element,
  maxPx = 96,
): Promise<string | undefined> {
  try {
    const rect = (el as HTMLElement).getBoundingClientRect();
    const w = Math.max(8, rect.width);
    const h = Math.max(8, rect.height);
    const scale = Math.min(maxPx / w, maxPx / h, 2);
    return await domToPng(el, {
      scale: scale > 0 ? scale : 1,
      filter: excludeHost,
      backgroundColor: getPageBackground() ?? "#ffffff",
    });
  } catch {
    return undefined;
  }
}

/**
 * Serialize the page's DOM to HTML, stripping our injected dock host and
 * every <script>. Keep <style> and <link rel="stylesheet"> so the agent
 * sees the page's styling context.
 */
export function serializeDom(): string {
  const root = document.documentElement.cloneNode(true) as HTMLElement;
  const host = root.querySelector(`#${HOST_ID}`);
  host?.remove();
  for (const s of root.querySelectorAll("script")) s.remove();
  return `<!doctype html>\n${root.outerHTML}`;
}

function excludeHost(node: Node): boolean {
  if (node instanceof Element && node.id === HOST_ID) return false;
  return true;
}

function getPageBackground(): string | null {
  const cs = window.getComputedStyle(document.documentElement);
  const bg = cs.backgroundColor;
  if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
  const bodyCs = document.body ? window.getComputedStyle(document.body) : null;
  const bodyBg = bodyCs?.backgroundColor;
  if (bodyBg && bodyBg !== "rgba(0, 0, 0, 0)" && bodyBg !== "transparent") {
    return bodyBg;
  }
  return null;
}
