import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import ts from 'typescript';

/** Execute the actual browser toolbar JSX, with no native browser/list mocks. */
function toolbar(file: string, downloaded: boolean, favorites = false) {
  const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let node: ts.JsxSelfClosingElement | undefined;
  const find = (child: ts.Node) => {
    if (ts.isJsxSelfClosingElement(child) && child.tagName.getText(ast) === 'BrowseToolbar') node = child;
    child.forEachChild(find);
  };
  ast.forEachChild(find); assert.ok(node, `${file} must contain its production toolbar`);
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(`exports.result = (${node.getText(ast)});`, {
    fileName: 'toolbar.tsx', compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, React, BrowseToolbar: 'BrowseToolbar', downloaded, favorites,
    SONGS_HREF: '/browse/songs', locate: null,
    SORTS: [{ key: 'recent', label: 'Recent' }], SORT_LABEL: { recent: 'Recent' }, sorts: ['recent'],
    sort: 'recent', setSort: () => {}, setSelectedIds: () => {}, songsInOrder: () => [], t: (key: string) => key });
  return exports.result.props;
}

test('Downloaded songs removes the real server-library Play and Shuffle target, retaining sort controls', () => {
  const filtered = toolbar('app/browse/songs.tsx', true), normal = toolbar('app/browse/songs.tsx', false);
  assert.equal(filtered.play, undefined);
  assert.equal(filtered.value, 'recent'); assert.equal(typeof filtered.onChange, 'function');
  assert.equal(filtered.options[0].key, 'recent');
  assert.equal(normal.play.href, '/browse/songs'); assert.equal(normal.play.sort, 'recent');
});
test('Downloaded albums also hides the server-library play target; artists and playlists never expose one', () => {
  assert.equal(toolbar('app/browse/albums.tsx', true).play, undefined);
  const normal = toolbar('app/browse/albums.tsx', false);
  assert.equal(normal.play.href, '/browse/albums');
  assert.equal(typeof normal.play.songs, 'function');
  for (const downloaded of [false, true]) {
    assert.equal(toolbar('app/browse/artists.tsx', downloaded).play, undefined);
    assert.equal(toolbar('components/PlaylistsBrowser.tsx', downloaded).play, undefined);
  }
});

test('Favorite filters do not leave the toolbar pointing to the unfiltered library queue', () => {
  for (const file of ['app/browse/albums.tsx', 'app/browse/songs.tsx']) {
    for (const downloaded of [false, true]) assert.equal(toolbar(file, downloaded, true).play, undefined);
  }
});

test('the album toolbar queues cached albums in display order before reading the next sorted page', async () => {
  const path = 'app/browse/albums.tsx';
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let loader: ts.FunctionDeclaration | undefined;
  const find = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'songsInOrder') loader = node;
    node.forEachChild(find);
  };
  ast.forEachChild(find);
  assert.ok(loader);
  const exports: Record<string, any> = {};
  const calls: unknown[][] = [];
  runInNewContext(ts.transpileModule(`${loader.getText(ast)}; exports.load = songsInOrder;`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, captureLyricOwner: () => () => true, profile: 'test',
    data: { pages: [[{ id: 'z' }, { id: 'y' }]] }, hasNextPage: true, PAGE: 2,
    ALBUM_PLAY_BATCH: 2, PLAY_SIZE: 200, sort: 'alphabeticalByName',
    getAlbumList: async (...args: unknown[]) => { calls.push(args); return [{ id: 'x' }]; },
    songsOfAlbums: async (albums: { id: string }[]) => ({
      songs: albums.flatMap((album) => [`${album.id}1`, `${album.id}2`]),
    }),
  });

  assert.deepEqual(Array.from(await exports.load()), ['z1', 'z2', 'y1', 'y2', 'x1', 'x2']);
  assert.deepEqual(calls, [['alphabeticalByName', 2, 2]]);
});
