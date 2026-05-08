/**
 * Stable CSS selector for an element. Priority:
 *  1. [data-testid="..."]  (common React testing convention)
 *  2. [data-test="..."]
 *  3. #id (only when CSS.escape round-trips and querySelector uniquely resolves)
 *  4. [name="..."] for form elements
 *  5. tag + :nth-of-type walk
 */
export function stableSelector(el: Element): string {
  const testId = el.getAttribute("data-testid");
  if (testId && uniqueByAttr("data-testid", testId)) {
    return `[data-testid="${cssEscapeAttr(testId)}"]`;
  }
  const testAttr = el.getAttribute("data-test");
  if (testAttr && uniqueByAttr("data-test", testAttr)) {
    return `[data-test="${cssEscapeAttr(testAttr)}"]`;
  }
  if (el.id) {
    const safe = tryCssEscape(el.id);
    if (safe !== null) {
      const sel = `#${safe}`;
      if (uniqueSelector(sel)) return sel;
    }
  }
  const name = el.getAttribute("name");
  if (name && uniqueByAttr("name", name)) {
    return `[name="${cssEscapeAttr(name)}"]`;
  }
  return nthOfTypePath(el);
}

export function xpathOf(el: Element): string {
  const parts: string[] = [];
  let current: Element | null = el;
  while (current && current.nodeType === 1) {
    let ix = 1;
    let sib = current.previousElementSibling;
    while (sib) {
      if (sib.tagName === current.tagName) ix += 1;
      sib = sib.previousElementSibling;
    }
    parts.unshift(`${current.tagName.toLowerCase()}[${ix}]`);
    const parent: Element | null = current.parentElement;
    if (!parent) break;
    current = parent;
  }
  return `/${parts.join("/")}`;
}

function uniqueSelector(sel: string): boolean {
  try {
    return document.querySelectorAll(sel).length === 1;
  } catch {
    return false;
  }
}

function uniqueByAttr(attr: string, value: string): boolean {
  try {
    return (
      document.querySelectorAll(`[${attr}="${cssEscapeAttr(value)}"]`)
        .length === 1
    );
  } catch {
    return false;
  }
}

function tryCssEscape(id: string): string | null {
  try {
    const escaped = CSS.escape(id);
    // Sanity: ensure querySelector actually accepts it.
    document.querySelector(`#${escaped}`);
    return escaped;
  } catch {
    return null;
  }
}

function cssEscapeAttr(value: string): string {
  return value.replace(/["\\]/g, (c) => `\\${c}`);
}

function nthOfTypePath(el: Element): string {
  const parts: string[] = [];
  let current: Element | null = el;
  while (current && current.nodeType === 1 && current.parentElement) {
    const tag = current.tagName.toLowerCase();
    const parent: Element = current.parentElement;
    const siblings = [...parent.children].filter(
      (c) => c.tagName === current!.tagName,
    );
    if (siblings.length === 1) {
      parts.unshift(tag);
    } else {
      const index = siblings.indexOf(current) + 1;
      parts.unshift(`${tag}:nth-of-type(${index})`);
    }
    if (parent === document.documentElement) {
      parts.unshift("html");
      break;
    }
    current = parent;
  }
  return parts.join(" > ");
}
