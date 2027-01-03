import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import type { LyricLine, SongLyrics } from '../src/api/subsonic';
import * as appearance from '../src/lib/lyricAppearance';
import * as documents from '../src/lib/lyricDocuments';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const compiled = ts.transpileModule(readFileSync(new URL('../src/components/PlainLyrics.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
function harness() {
  let root: ReactTestRenderer | undefined;
  const settings = { lyricsAlign: 'right', lyricsSize: 28, lyricsSpacing: 3, lyricsWeight: '500',
    lyricAppearance: { translationScale: 0, readingOnly: false } };
  const options = { mode: 'both' as documents.LyricDisplayMode, translated: undefined as LyricLine[] | undefined };
  const calls: boolean[] = [];
  const flatten = (style: unknown): Record<string, unknown> => Array.isArray(style)
    ? Object.assign({}, ...style.map(flatten)) : style && typeof style === 'object' ? { ...style } : {};
  const imports: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx,
    'react-native': { View: 'View', Text: 'Text', StyleSheet: { flatten } },
    '@/hooks/useLyricDisplay': { useLyricDisplayMode: () => options.mode },
    '@/hooks/useLyricTranslations': { useLyricTranslations: (lines: LyricLine[], active: boolean) => {
      calls.push(active); return active && options.translated ? options.translated : lines;
    } },
    '@/lib/lyricAppearance': appearance, '@/lib/lyricDocuments': documents,
    '@/store/settings': { LYRICS_SIZE_DEFAULT: 28, useSettings: (select: (state: typeof settings) => unknown) => select(settings) },
    './LyricsTypography': { LyricFontText: 'Run' }, './TranslationAttribution': { TranslationAttribution: 'Credit' },
  };
  const exports: Record<string, any> = {};
  runInNewContext(compiled, { exports, require(id: string) { assert.ok(Object.hasOwn(imports, id), id); return imports[id]; } });
  const all = (name: string) => root!.root.findAllByType(name as any);
  const render = async (lyrics: SongLyrics, props = {}) => {
    const element = React.createElement(exports.PlainLyrics, { lyrics, ...props });
    await act(async () => { if (root) root.update(element); else root = create(element); });
  };
  return { render, all, settings, options, calls, styles: () => all('Text').map((node) => flatten(node.props.style)),
    text: () => all('Run').map((node) => node.props.text).join(''), close: () => act(async () => root?.unmount()) };
}

const lyrics: SongLyrics = { synced: false, lines: [
  { value: '原文', romanization: '  reading  ', translation: 'Meaning' },
  { value: '第二行', romanization: '  ', translation: 'Second' },
  { value: '' },
  { value: 'Last' },
] };

test('plain lyrics retain selection, compact typography and line breaks while replacing only lines with usable readings', async () => {
  const h = harness();
  const props = { selectable: true, style: [{ color: '#123456', fontSize: 20 }, { lineHeight: 32 }] };
  try {
    await h.render(lyrics, props);
    assert.equal(h.text(), documents.plainLyricText(lyrics, 'both'));
    assert.equal(h.all('Text')[0].props.selectable, true);
    assert.deepEqual(h.styles()[0], { color: '#123456', fontSize: 20, lineHeight: 32, textAlign: 'right', fontWeight: '500' });
    assert.equal(h.styles()[1].fontSize, appearance.companionFontSize(20, 28, 0));
    h.settings.lyricAppearance.readingOnly = true;
    for (const [mode, expected] of [
      ['both', 'reading\nMeaning\n第二行\nSecond\n\nLast'],
      ['romanization', 'reading\n第二行\n\nLast'],
      ['translation', '原文\nMeaning\n第二行\nSecond\n\nLast'],
      ['original', '原文\n第二行\n\nLast'],
    ] as const) {
      h.options.mode = mode; await h.render(lyrics, props); assert.equal(h.text(), expected);
    }
  } finally { await h.close(); }
});

test('AMLL follows 34pt baseline and per-line weight, alignment and spacing while independent translation size stays fixed', async () => {
  const h = harness();
  try {
    h.settings.lyricsAlign = 'center'; h.settings.lyricAppearance.translationScale = 135;
    await h.render(lyrics, { amll: true });
    assert.deepEqual(h.styles()[0], { textAlign: 'center', fontSize: 34, fontWeight: '600', lineHeight: 46 });
    const secondary = h.styles()[1].fontSize;
    h.settings.lyricsSize = 40; h.settings.lyricsAlign = 'left'; h.settings.lyricsWeight = '700'; h.settings.lyricsSpacing = -4;
    await h.render(lyrics, { amll: true });
    assert.deepEqual(h.styles()[0], { textAlign: 'left', fontSize: 49, fontWeight: '700', lineHeight: 57 });
    assert.equal(h.styles()[1].fontSize, secondary);
  } finally { await h.close(); }
});

test('only translated output adds attribution, stored credit survives inactive mode and large plain documents use a single text run', async () => {
  const h = harness();
  const plain = { synced: false, lines: Array.from({ length: 5000 }, (_, n) => ({ value: String(n) })) };
  try {
    await h.render(plain);
    assert.equal(h.all('Run').length, 1);
    assert.equal(h.all('Credit').length, 0);
    assert.equal(h.calls[0], true);
    h.options.translated = [{ value: 'A', translation: 'B' }];
    await h.render(plain);
    assert.equal(h.text(), 'A\nB');
    assert.equal(h.all('Credit')[0].props.provider, 'google-mlkit');
    await h.render({ ...plain, translationProvider: 'google-mlkit' }, { active: false });
    assert.equal(h.calls.at(-1), false);
    assert.equal(h.all('Credit')[0].props.provider, 'google-mlkit');
    assert.equal(h.all('Run').length, 1);
  } finally { await h.close(); }
});
