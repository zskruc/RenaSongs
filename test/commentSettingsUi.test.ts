import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import { validateCommentServer, type CommentServer } from '../src/lib/songComments';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const compiled = ts.transpileModule(readFileSync(new URL('../src/app/settings/comments.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const address = 'https://comments.example.invalid/primuse/comments?private=example%2Btest&sort={{sort}}';
const server = (id: string, enabled = true): CommentServer => ({ id, name: id, url: address, enabled });

async function mount(servers: CommentServer[] = []) {
  const state = { servers, revision: 1, hydrated: true, error: false, blocked: ['a'], hidden: ['b', 'c'] };
  const probes: CommentServer[] = [], saves: CommentServer[][] = [], messages: string[] = [];
  let uid = 0, cleared = 0, hydrations = 0;
  let appState: ((state: string) => void) | undefined;
  const actions = {
    song: { title: 'Current song' } as { title: string } | null,
    probe: async (_server: CommentServer) => 12,
    rejectSave: false,
  };
  const imports: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx,
    'react-native': { View: 'View', Text: 'Text', ScrollView: 'ScrollView', Pressable: 'Pressable', Modal: 'Modal',
      AppState: { addEventListener: (_: string, listener: typeof appState) => { appState = listener; return { remove() { appState = undefined; } }; } } },
    'expo-crypto': { randomUUID: () => String(++uid) },
    '@/components/Icon': { __esModule: true, default: 'Icon' },
    '@/components/glass': { GlassTextInput: 'Input', GlassSwitch: 'Switch', GlassPressable: 'Pressable' },
    '@/components/Dialog': { Dialog: 'Dialog' },
    '@/components/DockScrollView': { DockScrollView: 'DockScrollView' },
    '@/components/SettingsUI': { SettingsPage: 'SettingsPage', SettingsSafeArea: 'Safe', SettingRow: 'Row',
      SettingsGroup: 'Group', settingsStyles: {}, SwitchList: 'SwitchList' },
    '@/i18n': { useT: () => (key: string, values: Record<string, string> = {}) =>
      Object.entries(values).reduce((label, [name, value]) => label.replace(`{${name}}`, value), key) },
    '@/lib/songComments': { validateCommentServer },
    '@/store/player': { currentSong: () => actions.song, usePlayerStore: (selector: () => unknown) => selector() },
    '@/store/songComments': {
      useSongComments: (select: (s: typeof state) => any) => select(state),
      hydrateComments: async () => { hydrations++; },
      saveCommentServers: async (items: CommentServer[]) => {
        if (actions.rejectSave) throw new Error(address);
        state.servers = items; saves.push(items);
      },
      clearCommentModeration: async () => { cleared++; state.hidden = []; state.blocked = []; },
      probeComments: async (item: CommentServer, song: unknown) => {
        assert.equal(song, actions.song);
        probes.push(item);
        return actions.probe(item);
      },
      canShowComments: (song: unknown) => !!song,
    },
    '@/store/toast': { useToast: (select: (s: unknown) => unknown) => select({ show: (msg: string) => messages.push(msg) }) },
    '@/theme': { colors: {}, useTheme() {}, spacing: {}, themed: (fn: (colors: unknown) => unknown) => fn({}) },
  };
  const exported: Record<string, any> = {};
  runInNewContext(compiled, { exports: exported, require: (id: string) => {
    assert.ok(Object.hasOwn(imports, id), id); return imports[id];
  } });
  let renderer!: ReactTestRenderer;
  const page = () => React.createElement(exported.default);
  await act(async () => { renderer = create(page()); });
  const all = (kind: string) => renderer.root.findAll((node) => String(node.type) === kind);
  const props = (kind: string, label: string, index = 0) => {
    const node = all(kind).filter(({ props }) => (props.label ?? props.accessibilityLabel) === label)[index];
    assert.ok(node, 'Missing ' + kind + ' ' + label);
    return node.props;
  };
  const press = async (label: string, kind = 'Row') => {
    const item = props(kind, label);
    assert.ok(!item.disabled, 'Disabled ' + label);
    await act(async () => { item.onPress(); });
  };
  const input = async (label: string, value: string, index = 0) => {
    await act(async () => { props('Input', label, index).onChangeText(value); });
  };
  const dialog = () => {
    const visible = all('Dialog').find((node) => node.props.visible);
    assert.ok(visible);
    return visible.props;
  };
  return { actions, state, probes, messages, saves, props, press, input, dialog, all, cleared: () => cleared, hydrations: () => hydrations,
    background: () => act(async () => { appState?.('background'); }),
    refresh: () => act(async () => { renderer.update(page()); }),
    close: () => act(async () => { renderer.unmount(); }) };
}

test('pasting a complete URL is sufficient, masks secrets again on background and never sends an automatic probe', async () => {
  const ui = await mount();
  try {
    assert.equal(ui.hydrations(), 1);
    await ui.press('Add comment service');
    assert.equal(ui.props('Pressable', 'Save').disabled, true);
    await ui.input('Service URL', ` ${address} `);
    assert.equal(ui.props('Input', 'Service URL').secureTextEntry, true);
    await ui.press('Show Service URL', 'Pressable');
    assert.equal(ui.props('Input', 'Service URL').secureTextEntry, false);
    await ui.background();
    assert.equal(ui.props('Input', 'Service URL').secureTextEntry, true);
    assert.equal(ui.probes.length, 0);
    await ui.press('Test with current song');
    assert.equal(ui.probes[0].url, address);
    assert.match(ui.props('Row', 'Test with current song').description, /12/);
    await ui.input('Name (optional)', 'Library comments');
    assert.equal(ui.props('Row', 'Test with current song').description, 'Current song');
    await ui.press('Save', 'Pressable');
    assert.equal(ui.probes.length, 1);
    assert.equal(ui.saves[0][0].url, address);
    assert.equal(ui.all('Input').length, 0);
    assert.ok(ui.all('Text').every(({ props }) => !JSON.stringify(props.children).includes('example%2Btest')));
  } finally { await ui.close(); }
});

test('authorization remains verbatim, duplicate names are rejected case-insensitively and validation blocks a bad request', async () => {
  const ui = await mount();
  try {
    await ui.press('Add comment service');
    await ui.input('Service URL', address);
    await ui.press('Authorization & headers');
    await ui.input('Authorization', 'Custom token==');
    await ui.press('Add custom header');
    await ui.input('Header name', 'aUthorization');
    await ui.input('Header value', 'test');
    assert.equal(ui.props('Row', 'Test with current song').disabled, true);
    await ui.input('Header name', 'X-Example');
    await ui.press('Add custom header');
    await ui.input('Header name', 'x-example', 1);
    await ui.input('Header value', 'other', 1);
    assert.equal(ui.props('Pressable', 'Save').disabled, true);
    await ui.press('Remove header 2');
    assert.equal(ui.props('Input', 'Header value').secureTextEntry, true);
    assert.equal(ui.props('Input', 'Authorization').secureTextEntry, true);
    await ui.press('Save', 'Pressable');
    assert.equal(ui.saves[0][0].authorization, 'Custom token==');
    assert.equal(ui.saves[0][0].headers?.['X-Example'], 'test');
    assert.equal(ui.probes.length, 0);
  } finally { await ui.close(); }
});

test('reordering and disabling persist priority, edits keep IDs, delete and clearing local filters require separate confirmations', async () => {
  const ui = await mount([server('First'), server('Second')]);
  try {
    const priority = ui.all('Group').find((group) => group.props.title === 'Service priority')!;
    const labels = () => priority.findAllByType('Text' as any).map((text) => text.props.children);
    assert.deepEqual(labels(), ['First', 'Default', 'Second', 'Priority 2']);
    await ui.press('Move Second up', 'Pressable');
    assert.equal(ui.state.servers[0].id, 'Second');
    await act(async () => { ui.props('Switch', 'Second').onValueChange(false); });
    assert.equal(ui.state.servers[0].enabled, false);
    assert.deepEqual(labels(), ['Second', 'Disabled', 'First', 'Default']);
    await ui.press('Edit Second', 'Pressable');
    await ui.input('Name (optional)', 'New');
    await ui.press('Save', 'Pressable');
    assert.equal(ui.state.servers[0].id, 'Second');
    assert.equal(ui.state.servers[0].enabled, false);
    await ui.press('Edit New', 'Pressable');
    await ui.press('Delete comment service');
    await act(async () => { ui.dialog().onCancel(); });
    assert.equal(ui.state.servers.length, 2);
    await ui.press('Delete comment service');
    await act(async () => { ui.dialog().onConfirm(); });
    assert.equal(ui.state.servers.length, 1);
    assert.equal(ui.state.servers[0].id, 'First');
    assert.equal(ui.props('Row', 'Hidden comments').right, '2');
    await ui.press('Clear comment filters');
    assert.equal(ui.cleared(), 0);
    await act(async () => { ui.dialog().onConfirm(); });
    assert.equal(ui.cleared(), 1);
    assert.equal(ui.props('Row', 'Blocked authors').right, '0');
    assert.equal(ui.state.servers.length, 1);
  } finally { await ui.close(); }
});

test('no song disables probes, stale responses are ignored and failures never reveal the URL', async () => {
  const ui = await mount([server('Local')]);
  try {
    ui.actions.song = null;
    await ui.press('Edit Local', 'Pressable');
    assert.equal(ui.props('Row', 'Test with current song').disabled, true);
    ui.actions.song = { title: 'Another song' };
    await ui.refresh();
    let finish!: (n: number) => void;
    ui.actions.probe = () => new Promise<number>((resolve) => { finish = resolve; });
    await ui.press('Test with current song');
    await ui.input('Service URL', 'https://new.example.invalid/comments');
    await act(async () => { finish(55); });
    assert.equal(ui.props('Row', 'Test with current song').description, 'Another song');
    ui.actions.probe = async () => { throw new Error(address); };
    await ui.press('Test with current song');
    assert.equal(ui.props('Row', 'Test with current song').description, 'Test failed. Check the address and credentials.');
    ui.actions.rejectSave = true;
    await ui.press('Save', 'Pressable');
    assert.equal(ui.all('Modal').length, 1);
    assert.ok(ui.all('Text').every(({ props }) => !JSON.stringify(props.children).includes('example%2Btest')));
    await ui.press('Cancel', 'Pressable');
    await act(async () => { ui.props('Switch', 'Local').onValueChange(false); });
    assert.ok(ui.messages.length && ui.messages.every((message) => !message.includes('example%2Btest')));
    assert.equal(ui.saves.length, 0);
  } finally { await ui.close(); }
});

test('changing hosts cannot silently send previous credentials, and switching accounts destroys drafts', async () => {
  const ui = await mount([{ ...server('Local'), authorization: 'Custom example' }]);
  try {
    await ui.press('Edit Local', 'Pressable');
    await ui.input('Service URL', 'https://other.example.invalid/comments');
    assert.equal(ui.props('Row', 'Test with current song').disabled, true);
    assert.equal(ui.props('Pressable', 'Save').disabled, true);
    const option = ui.all('SwitchList').flatMap((node) => node.props.options).find(
      (item) => item.label === 'Use saved credentials on the new host');
    await act(async () => { option.onChange(true); });
    assert.equal(ui.props('Row', 'Test with current song').disabled, false);
    await ui.input('Service URL', 'https://another.example.invalid/comments');
    assert.equal(ui.props('Row', 'Test with current song').disabled, true);
    ui.state.revision++;
    ui.state.servers = [];
    await ui.refresh();
    assert.equal(ui.all('Modal').length, 0);
    assert.equal(ui.saves.length, 0);
    assert.equal(ui.probes.length, 0);
  } finally { await ui.close(); }
});
