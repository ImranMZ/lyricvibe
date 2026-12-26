export interface DomHintResult {
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
}

export function textOf(root: ParentNode | null | undefined, selector: string): string {
  try {
    const el = root?.querySelector(selector);
    return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

export function attrOf(root: ParentNode | null | undefined, selector: string, attr: string): string {
  try {
    const el = root?.querySelector(selector);
    return (el?.getAttribute(attr) ?? '').trim();
  } catch {
    return '';
  }
}

export function cleanLine(s: string): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}
