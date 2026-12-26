import type { LayerSpec, LyricLine, WordToken } from '../../core/lyrics/model';

export interface LayerDom {
  kind: LayerSpec['kind'];
  spec: LayerSpec;
  el: HTMLDivElement;
  row: HTMLDivElement;
  words: HTMLSpanElement[];
  /** Plain text for fit measurement (tokens joined with typographic spacing). */
  text: string;
}

export interface LineDom {
  layers: LayerDom[];
  /** Word spans indexed by line.words index. */
  words: HTMLSpanElement[];
  latestWordState: string[];
}

const CJK_EDGE = /[\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/;
const ATTACH_PUNCT = /^[,.;:!?%)\]}\u2019\u201D\u3001\u3002\uFF0C\uFF01\uFF1F]/;

export function joinDisplayWords(tokens: string[]): string {
  let out = '';
  for (const tok of tokens) {
    if (!tok) continue;
    if (out.length > 0) {
      const prevLast = out.slice(-1);
      const nextFirst = tok.charAt(0);
      const attach = ATTACH_PUNCT.test(tok);
      const cjkPair = CJK_EDGE.test(prevLast) && CJK_EDGE.test(nextFirst);
      if (!attach && !cjkPair) out += ' ';
    }
    out += tok;
  }
  return out;
}

function layerTokens(line: LyricLine, spec: LayerSpec): string[] {
  const out: string[] = [];
  const end = Math.min(line.words.length, spec.wordEnd);
  for (let i = Math.max(0, spec.wordStart); i < end; i++) {
    const w = line.words[i];
    if (w && w.text) out.push(w.text);
  }
  return out;
}

function makeWordSpan(text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'lvx-word is-upcoming';
  span.textContent = text;
  return span;
}

/**
 * Populate a container with the layer -> word-row -> word-span structure for one lyric line.
 * The returned `LineDom` lets renderers flip word classes and reuse spans without re-querying.
 */
export function fillLine(container: HTMLElement, line: LyricLine): LineDom {
  container.replaceChildren();
  const layerDoms: LayerDom[] = [];
  const words: HTMLSpanElement[] = new Array(Math.max(0, line.words.length));

  const specs: LayerSpec[] =
    line.layers && line.layers.length > 0
      ? line.layers
      : [{ kind: 'main', wordStart: 0, wordEnd: Math.max(0, line.words.length) }];

  for (const spec of specs) {
    const el = document.createElement('div');
    el.className = `lvx-layer lvx-layer-${spec.kind}`;
    const row = document.createElement('div');
    row.className = 'lvx-word-row';
    const layerWords: HTMLSpanElement[] = [];

    const start = Math.max(0, spec.wordStart);
    const end = Math.min(Math.max(0, line.words.length), spec.wordEnd);
    if (end <= start && spec.kind === 'main' && line.text) {
      // Defensive fallback for lines with text but no word tokens.
      const span = makeWordSpan(line.text);
      row.appendChild(span);
      layerWords.push(span);
    } else {
      for (let i = start; i < end; i++) {
        const token = line.words[i];
        if (!token || !token.text) continue;
        const span = makeWordSpan(token.text);
        words[i] = span;
        layerWords.push(span);
        row.appendChild(span);
      }
    }
    el.appendChild(row);
    container.appendChild(el);
    layerDoms.push({
      kind: spec.kind,
      spec,
      el,
      row,
      words: layerWords,
      text: joinDisplayWords(layerTokens(line, spec)),
    });
  }

  return { layers: layerDoms, words, latestWordState: [] };
}

const WORD_STATE_CLASSES = ['is-upcoming', 'is-active', 'is-done'] as const;

/** Apply snapshot word states to a LineDom, touching the DOM only for words whose state changed. */
export function applyWordStates(dom: LineDom, states: string[]): void {
  const n = Math.max(states.length, dom.latestWordState.length);
  for (let i = 0; i < n; i++) {
    const next = states[i] ?? 'upcoming';
    if (dom.latestWordState[i] === next) continue;
    dom.latestWordState[i] = next;
    const span = dom.words[i];
    if (!span) continue;
    span.classList.remove(...WORD_STATE_CLASSES);
    span.classList.add(`is-${next}`);
  }
}

export function resetWordStates(dom: LineDom, fallback: 'upcoming' | 'done' = 'upcoming'): void {
  for (let i = 0; i < dom.words.length; i++) {
    const span = dom.words[i];
    if (!span) continue;
    dom.latestWordState[i] = fallback;
    span.classList.remove(...WORD_STATE_CLASSES);
    span.classList.add(`is-${fallback}`);
  }
}

export function wordTokens(line: LyricLine): WordToken[] {
  return line.words;
}
