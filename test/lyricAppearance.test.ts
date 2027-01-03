import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LYRIC_DEFAULTS, normalizeLyricAppearance, companionFontSize, lineAccent, companionMode,
  lyricGap, browseLine, lyricOverrunsTrack } from '../src/lib/lyricAppearance';

test('a previous profile keeps the original appearance, a corrupt color or motion cannot reach native painting', () => {
  for (const value of [null, undefined, 'a', {colorMode: 'x', motion: 'jump', wave: 'yes', color: 'red', translationScale: Infinity}]) {
    assert.deepEqual(normalizeLyricAppearance(value), LYRIC_DEFAULTS);
  }
  const custom = normalizeLyricAppearance({colorMode:'custom', color:'#eeaa00', tapToSeek:false, translationScale:164});
  assert.equal(lineAccent(custom, '#555555', '#FFFFFF'), '#EEAA00');
  assert.equal(custom.tapToSeek, false);
  assert.equal(custom.translationScale, 165);
  assert.equal(lineAccent({...custom, colorMode:'artwork'}, undefined, '#FFFFFF'), '#FFFFFF');
  assert.equal(lineAccent({...custom, colorMode:'artwork'}, '#198637', '#FFFFFF'), '#198637');
  assert.equal(lineAccent({...custom, colorMode:'gradient'}, '#198637', '#FFFFFF'), '#FF375F');
});
test('translation and romanization switches keep all four prior display modes', () => {
  assert.equal(companionMode(true,true), 'both'); assert.equal(companionMode(false,true), 'romanization');
  assert.equal(companionMode(true,false), 'translation'); assert.equal(companionMode(false,false), 'original');
  assert.equal(companionFontSize(34,28,0), 19);
  assert.equal(companionFontSize(28,28,125), companionFontSize(36,36,125));
});
test('timeline uses measured boundaries, preserves the original sparse indices and handles padding', () => {
  const rows = [0,32,84,1,84,184,4,184,240];
  assert.equal(browseLine([],0), -1);
  assert.equal(browseLine(rows,0),0); assert.equal(browseLine(rows,83.9),0);
  assert.equal(browseLine(rows,84),1); assert.equal(browseLine(rows,194),4);
  assert.equal(browseLine(rows,330),4);
});
test('instrumental gaps start after the last actual syllable including overlaps and never extend beyond the track', () => {
  const lines = [{ value:'AB',start:6000,words:[{value:'A',start:6100,end:8650},{value:'B',start:8000,end:8450}]},
    {value:'CD',start:12500}];
  assert.deepEqual(lyricGap(lines,-1,false),{from:0,to:6000});
  assert.equal(lyricGap(lines,0,false),null); assert.deepEqual(lyricGap(lines,0,true),{from:8650,to:12500});
  assert.equal(lyricGap(lines,1,true),null);
  assert.equal(lyricGap([{value:'a',start:0},{value:'b',start:1500}],0,true),null);
});

test('song length checks ignore short samples, untimed cues and legitimate long outros', () => {
  const lines = [0, 5000, 9000, 65000].map(start => ({ value:'line', start }));
  assert.equal(lyricOverrunsTrack(lines, 50), false);
  assert.equal(lyricOverrunsTrack(lines, 49), true);
  assert.equal(lyricOverrunsTrack(lines, 20), false);
  assert.equal(lyricOverrunsTrack(lines.slice(1), 49), false);
  assert.equal(lyricOverrunsTrack(lines, 180), false);
});
