// Text a human actually wrote: quotes, code, URLs, link targets and HTML comments
// are stripped so a `?` or `@login` inside them is not mistaken for a new question or mention.

const FENCE = /^\s*(```|~~~)/;
const QUOTE = /^\s*>/;

export function scannableText(markdown: string): string {
  let inFence = false;
  const kept: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || QUOTE.test(line)) continue;
    kept.push(line);
  }
  return kept
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/`[^`]*`/g, '')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/https?:\/\/\S+/g, '');
}

export function hasQuestion(markdown: string): boolean {
  return scannableText(markdown).includes('?');
}

export function mentions(markdown: string, login: string): boolean {
  const escaped = login.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w@.-])@${escaped}(?![A-Za-z0-9-])`, 'i').test(scannableText(markdown));
}
