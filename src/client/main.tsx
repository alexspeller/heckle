/**
 * IIFE entry. Loaded into the user's dev page via a `<script src="heckle.js">`
 * tag. Mounts a closed Shadow DOM host on document.body / documentElement
 * and renders the Preact dock into it. The dock connects to the MCP server
 * via WebSocket (URL derived from script src). Double-init guard prevents
 * remounting if the script tag appears more than once or via HMR.
 */
import { mountApp } from "./app.js";
// Vite's ?raw suffix inlines the file contents as a string.
import styles from "./styles.css?raw";

(function bootstrap(): void {
  if (window.__heckleLoaded) return;
  window.__heckleLoaded = true;

  // document.body may not exist yet (runImmediately runs before parse
  // completes); fall back to documentElement.
  const ensureMount = (): void => {
    const parent = document.body ?? document.documentElement;
    if (!parent) {
      requestAnimationFrame(ensureMount);
      return;
    }

    let host = document.getElementById("__heckle_host");
    if (host) return; // someone else mounted; bail
    host = document.createElement("div");
    host.id = "__heckle_host";
    host.style.all = "initial";
    parent.appendChild(host);
    const shadow = host.attachShadow({ mode: "closed" });

    // Inject scoped styles.
    const style = document.createElement("style");
    style.textContent = styles;
    shadow.appendChild(style);

    const unmount = mountApp(shadow);
    window.__heckleUnload = (): void => {
      unmount();
      host?.remove();
      delete window.__heckleLoaded;
      delete window.__heckleUnload;
    };
  };

  ensureMount();
})();
