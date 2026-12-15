// Text a human actually wrote: quotes (`>` lines and HTML <blockquote>s, which
// Reviewable uses to quote earlier comments), code, URLs, link targets and HTML
// comments are stripped so a `?` or `@login` inside them is not mistaken for a
// new question or mention.

/** A fence opener: three or more backticks or tildes, then the info string. */
const FENCE_OPEN = /^\s*(`{3,}|~{3,})(.*)$/;
const QUOTE = /^\s*>/;
/** An innermost blockquote: no other blockquote opens inside it. */
const INNER_BLOCKQUOTE = /<blockquote\b[^>]*>(?:(?!<blockquote\b)[\s\S])*?<\/blockquote\s*>/gi;

/** Removes HTML blockquotes, innermost first, so nested ones go whole. */
function stripBlockquotes(text: string): string {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = current.replace(INNER_BLOCKQUOTE, '');
  } while (current !== previous);
  return current;
}

export function scannableText(markdown: string): string {
  const withoutHtmlQuotes = stripBlockquotes(markdown.replace(/<!--[\s\S]*?-->/g, ''));
  // The open fence's character and length; it closes only on a line starting
  // with at least as many of the same character.
  let fence: { char: string; length: number } | null = null;
  const kept: string[] = [];
  for (const line of withoutHtmlQuotes.split(/\r?\n/)) {
    const opener = FENCE_OPEN.exec(line);
    if (fence !== null) {
      if (opener !== null && opener[1]![0] === fence.char && opener[1]!.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    // Backticks closing on the same line make inline code, not a fence.
    if (opener !== null && !(opener[1]![0] === '`' && opener[2]!.includes('`'))) {
      fence = { char: opener[1]![0]!, length: opener[1]!.length };
      continue;
    }
    if (QUOTE.test(line)) continue;
    kept.push(line);
  }
  return kept
    .join('\n')
    .replace(/(`+)[\s\S]*?\1/g, '')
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
