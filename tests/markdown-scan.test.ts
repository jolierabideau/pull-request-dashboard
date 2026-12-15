import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { PrInput } from '../src/types.js';
import { hasQuestion, mentions } from '../src/rules/markdown-scan.js';

describe('hasQuestion', () => {
  it('finds a plain question and ignores a statement', () => {
    expect(hasQuestion('Can you look again?')).toBe(true);
    expect(hasQuestion('Done.')).toBe(false);
  });

  it('ignores quoted lines, including CRLF, indented and nested quotes', () => {
    expect(hasQuestion('> Can you confirm?\r\n\r\nConfirmed.')).toBe(false);
    expect(hasQuestion('  > nested?\n> > deeper?\nok')).toBe(false);
    expect(hasQuestion('> quoted?\n\nWhat about this?')).toBe(true);
  });

  it('ignores fenced code, including unclosed fences', () => {
    expect(hasQuestion('```\nwhy?\n```\nok')).toBe(false);
    expect(hasQuestion('~~~\nwhy?\n~~~')).toBe(false);
    expect(hasQuestion('```\nunclosed why?\nstill code?')).toBe(false);
  });

  it('reads on after a one-line fence, which is inline code', () => {
    expect(hasQuestion('```npm test``` passes now.\nShould I also bump the version?')).toBe(true);
    expect(hasQuestion('```npm test``` passes now.')).toBe(false);
  });

  it('closes a fence only with the same character, at least as long', () => {
    expect(hasQuestion('~~~\n```\nwhy?\n~~~\nok')).toBe(false);
    expect(hasQuestion('```\na\n~~~\nwhy?\n```\nok')).toBe(false);
    expect(hasQuestion('````\n```\nwhy?\n````\nok')).toBe(false);
    expect(hasQuestion('```\ncode\n```\nWhat now?')).toBe(true);
  });

  it('ignores HTML blockquotes, as Reviewable uses to quote earlier comments', () => {
    const quoting = (after: string) => '<details><summary><i>Previously, jolierabideau wrote…</i></summary>'
      + '<blockquote>\n\nCan you confirm?\n</blockquote></details>\n\n' + after;
    expect(hasQuestion(quoting('Done.'))).toBe(false);
    expect(hasQuestion(quoting('Done. Should I also bump it?'))).toBe(true);
    expect(hasQuestion('<BLOCKQUOTE>outer <blockquote>inner?</blockquote> still outer?</BLOCKQUOTE>ok'))
      .toBe(false);
  });

  it('ignores inline code, URLs, link targets and HTML comments', () => {
    expect(hasQuestion('use `a?.b` here')).toBe(false);
    expect(hasQuestion('see https://x.test/p?q=1')).toBe(false);
    expect(hasQuestion('[raw](https://x.test/a?b=c)')).toBe(false);
    expect(hasQuestion('<!-- why? -->ok')).toBe(false);
  });

  it('finds no question in the #3105 author reply that quotes the review', () => {
    const pr = JSON.parse(readFileSync('tests/fixtures/pr-3105.json', 'utf8')) as PrInput;
    const body = pr.comments.find((c) => c.author === pr.author)?.body;
    expect(body).toBeTruthy();
    expect(hasQuestion(body!)).toBe(false);
  });
});

describe('mentions', () => {
  it('matches case-insensitively', () => {
    expect(mentions('@jolierabideau thanks', 'jolierabideau')).toBe(true);
    expect(mentions('@JolieRabideau', 'jolierabideau')).toBe(true);
  });

  it('ignores quotes and inline code', () => {
    expect(mentions('> @jolierabideau said', 'jolierabideau')).toBe(false);
    expect(mentions('`@jolierabideau`', 'jolierabideau')).toBe(false);
  });

  it('ignores HTML blockquotes', () => {
    expect(mentions('<blockquote>@jolierabideau can you look?</blockquote>Done.', 'jolierabideau')).toBe(false);
  });

  it('reads on after a one-line fence', () => {
    expect(mentions('```x``` done\n@jolierabideau can you look?', 'jolierabideau')).toBe(true);
  });

  it('ignores emails and longer logins', () => {
    expect(mentions('mail x@jolierabideau.org', 'jolierabideau')).toBe(false);
    expect(mentions('@jolierabideau-bot', 'jolierabideau')).toBe(false);
  });

  it('allows trailing punctuation', () => {
    expect(mentions('cc @jolierabideau.', 'jolierabideau')).toBe(true);
  });
});
