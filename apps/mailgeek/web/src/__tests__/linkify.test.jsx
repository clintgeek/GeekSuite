// Plain-text letters (M4): web links become real links, quoted lines step
// back, and nothing a letter says can become markup or a script link.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { linkParts, quoteBlocks, safeHref } from '../linkify.js';
import MessageBody from '../MessageBody.jsx';

describe('linkParts', () => {
  it('finds http and https links and keeps the line exactly', () => {
    const line = 'See https://example.test/a?b=1&c=2#d and http://x.test.';
    const parts = linkParts(line);
    expect(parts.map((p) => p.text).join('')).toBe(line);
    expect(parts.filter((p) => p.href).map((p) => p.href)).toEqual(['https://example.test/a?b=1&c=2#d', 'http://x.test/']);
  });

  it.each([
    ['(https://example.test/a)', 'https://example.test/a'],
    ['https://en.example.test/wiki/Fish_(food).', 'https://en.example.test/wiki/Fish_(food)'],
    ['<https://example.test/a>', 'https://example.test/a'],
    ['"https://example.test/a",', 'https://example.test/a'],
    ['https://example.test/a!?', 'https://example.test/a'],
  ])('%s links %s', (line, want) => {
    expect(linkParts(line).filter((p) => p.href).map((p) => p.text)).toEqual([want]);
  });

  it.each([
    'javascript:alert(1)', 'JAVASCRIPT://x.test/%0aalert(1)', 'data:text/html,<b>x</b>', 'file:///etc/hosts',
    'vbscript:x', 'ftp://x.test/a', 'https://', 'http:// x', 'www.example.test', 'mailto:a@b.test',
  ])('%s is not a link', (line) => {
    expect(linkParts(line).some((p) => p.href)).toBe(false);
    expect(linkParts(line).map((p) => p.text).join('')).toBe(line);
  });

  it('safeHref takes only http and https', () => {
    expect(safeHref('https://x.test/a')).toBe('https://x.test/a');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('nonsense')).toBeNull();
  });
});

describe('quoteBlocks', () => {
  it('groups quoted lines and keeps every line', () => {
    const text = 'Hi\n\n> one\n>> two\nmine\n> three';
    const blocks = quoteBlocks(text);
    expect(blocks.map((b) => b.quoted)).toEqual([false, true, false, true]);
    expect(blocks.flatMap((b) => b.lines).join('\n')).toBe(text);
  });
});

describe('the plain-text reader', () => {
  it('draws links that open in a new tab without a referrer or an opener', () => {
    render(<MessageBody text={'Look: https://example.test/a.\nBye'} />);
    const link = screen.getByRole('link', { name: 'https://example.test/a' });
    expect(link).toHaveAttribute('href', 'https://example.test/a');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('shows markup in a letter as the text it is, and links nothing that is not http(s)', () => {
    const text = '<img src=x onerror=alert(1)> <a href="javascript:alert(1)">x</a> javascript:alert(1) <script>alert(1)</script>';
    const { container } = render(<MessageBody text={text} />);
    expect(container.querySelectorAll('img, script, a').length).toBe(0);
    expect(container).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(container.textContent).toBe(text);
  });

  it('keeps the text exactly, and marks the quoted lines', () => {
    const text = 'Yes.\n\nOn Monday, Ann wrote:\n> Lunch?\n> https://example.test/menu\n\nSee you';
    const { container } = render(<MessageBody text={text} />);
    // Every character is there, in order. (Line ends between a quoted run and
    // its neighbours are the boxes' own edges, so they are compared without.)
    expect(container.textContent.replace(/\n/g, '')).toBe(text.replace(/\n/g, ''));
    const quoted = container.querySelectorAll('[data-quoted]');
    expect(quoted).toHaveLength(1);
    expect(quoted[0]).toHaveTextContent('> Lunch?');
    expect(quoted[0].querySelector('a')).toHaveAttribute('href', 'https://example.test/menu');
  });

  it('an empty letter says so', () => {
    render(<MessageBody text="" />);
    expect(screen.getByText('(empty message)')).toBeInTheDocument();
  });
});
