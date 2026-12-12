/**
 * Word-timed lyrics (#165): the TTML reader, enhanced LRC both ways, and the
 * OpenSubsonic cues. What goes wrong here goes wrong quietly, as a line that
 * lights up whole or a word that lights up under the wrong syllable.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseLrc, serializeLrc } from '@/lib/lrc';
import { indexOfByte, inTimeOrder, wordsFromCues } from '@/lib/lyricWords';
import { parseTtml, ttmlTime } from '@/lib/ttml';

/** The start of the file attached to #165, and one line from its end. */
const USSEEWA =
  '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" ' +
  'xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word" xml:lang="ja"><head><metadata>' +
  '<ttm:agent type="person" xml:id="v1"/><iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal" ' +
  'leadingSilence="0.300"><translations/><songwriters><songwriter>syudou</songwriter></songwriters>' +
  '<audio lyricOffset="-0.137" role="spatial"/></iTunesMetadata></metadata></head><body dur="3:24.920">' +
  '<div begin="0.972" end="7.446" itunes:songPart="Verse">' +
  '<p begin="0.972" end="3.351" itunes:key="L1" ttm:agent="v1"><span begin="0.972" end="1.930">正しさとは</span> ' +
  '<span begin="2.389" end="2.913">愚かさ</span><span begin="2.913" end="3.351">とは</span></p>' +
  '<p begin="2:57.507" end="3:00.958" itunes:key="L51" ttm:agent="v1"><span begin="2:57.507" end="2:58.224">何回</span>' +
  '<span begin="2:58.224" end="2:59.629">聞かせるんだ</span></p></div></body></tt>';

const pairs = (words?: { start: number; value: string }[]) => words?.map((w) => [w.start, w.value]);

describe('TTML', () => {
  it('reads the file from #165 word by word, the space between spans included', () => {
    const lyrics = parseTtml(USSEEWA);
    assert.ok(lyrics?.synced);
    assert.equal(lyrics.lines.length, 2);
    const [first, second] = lyrics.lines;
    assert.equal(first.start, 972);
    assert.equal(first.value, '正しさとは 愚かさとは');
    assert.deepEqual(pairs(first.words), [
      [972, '正しさとは '],
      [2389, '愚かさ'],
      [2913, 'とは'],
    ]);
    assert.equal(first.words?.[0].end, 1930);
    assert.equal(second.start, 177507);
    assert.equal(second.value, '何回聞かせるんだ');
  });

  it('keeps what is in the head out of the lyrics', () => {
    const text = parseTtml(USSEEWA)!.lines.map((l) => l.value).join('\n');
    assert.ok(!text.includes('syudou'));
  });

  it('leaves out backing vocals and anything else with a role', () => {
    const lyrics = parseTtml(
      '<tt><body><div><p begin="1s" end="3s"><span begin="1s">Hey</span> ' +
        '<span ttm:role="x-bg"><span begin="2s">(hey)</span></span></p></div></body></tt>',
    );
    const [line] = lyrics!.lines;
    assert.equal(line.value, 'Hey');
    assert.deepEqual(pairs(line.words), [[1000, 'Hey']]);
  });

  it('reads a file timed by the line, without words', () => {
    const lyrics = parseTtml(
      '<tt><body><p begin="00:00:01.500" end="00:00:03.000">One &amp; two</p>' +
        '<p begin="00:00:04.000">Three&#x21;</p></body></tt>',
    );
    assert.ok(lyrics?.synced);
    assert.deepEqual(
      lyrics.lines.map((l) => [l.start, l.value, l.words]),
      [
        [1500, 'One & two', undefined],
        [4000, 'Three!', undefined],
      ],
    );
  });

  it('reads an untimed file as plain lyrics', () => {
    const lyrics = parseTtml('<tt><body><p>One</p><p>Two<br/>and a half</p></body></tt>');
    assert.equal(lyrics?.synced, false);
    assert.deepEqual(
      lyrics.lines.map((l) => l.value),
      ['One', 'Two and a half'],
    );
  });

  it('reads an indented file with prefixed tags', () => {
    const lyrics = parseTtml(
      '<tt:tt>\n  <tt:body>\n    <tt:p begin="1.0s">\n      <tt:span begin="1.0s">Hel</tt:span>' +
        '<tt:span begin="1.4s">lo</tt:span>\n    </tt:p>\n  </tt:body>\n</tt:tt>',
    );
    const [line] = lyrics!.lines;
    assert.equal(line.value, 'Hello');
    assert.deepEqual(pairs(line.words), [
      [1000, 'Hel'],
      [1400, 'lo'],
    ]);
  });

  it('reads every way of writing a time', () => {
    assert.equal(ttmlTime('0.972'), 972);
    assert.equal(ttmlTime('2:57.507'), 177507);
    assert.equal(ttmlTime('01:02:03.5'), 3723500);
    assert.equal(ttmlTime('1.5s'), 1500);
    assert.equal(ttmlTime('1500ms'), 1500);
    assert.equal(ttmlTime('00:00:01:12'), undefined);
  });

  it('is not fooled by a file that is not TTML', () => {
    assert.equal(parseTtml('[00:01.00]Just an LRC'), null);
  });
});

describe('Enhanced LRC', () => {
  const LINE = '[00:01.00]<00:01.00>Hello <00:01.50>world<00:02.25>';

  it('reads the word timestamps', () => {
    const [line] = parseLrc(LINE)!.lines;
    assert.equal(line.value, 'Hello world');
    assert.deepEqual(pairs(line.words), [
      [1000, 'Hello '],
      [1500, 'world'],
    ]);
    assert.equal(line.words?.[1].end, 2250);
  });

  it('writes them back as it read them', () => {
    assert.equal(serializeLrc(parseLrc(LINE)!), LINE);
  });

  it('moves the words with the offset, like the lines', () => {
    const [line] = parseLrc('[offset:500]\n[00:02.00]<00:02.00>a <00:03.00>b')!.lines;
    assert.equal(line.start, 1500);
    assert.deepEqual(pairs(line.words), [
      [1500, 'a '],
      [2500, 'b'],
    ]);
  });

  it('keeps a chorus stamped twice, without words', () => {
    const lyrics = parseLrc('[00:01.00][00:10.00]<00:01.00>La <00:01.50>la')!;
    assert.deepEqual(
      lyrics.lines.map((l) => [l.start, l.value, l.words]),
      [
        [1000, 'La la', undefined],
        [10000, 'La la', undefined],
      ],
    );
  });

  it('leaves plain LRC as it was', () => {
    const text = '[00:01.00]Hello world\n[00:02.50]Again';
    assert.equal(serializeLrc(parseLrc(text)!), text);
  });
});

describe('Single-track bilingual LRC', () => {
  it('pairs concatenated blocks after expanding chorus clocks', () => {
    const lyrics = parseLrc([
      '[00:05.00][00:15.00]Paper ships sail away', '[00:10.00]The shore grows quiet',
      '[00:05.00]//', '[00:05.00]纸船渐行渐远', '[00:10.00]岸边渐渐安静', '[00:15.00]纸船渐行渐远',
    ].join('\n'))!;
    assert.deepEqual(lyrics.lines, [
      { start: 5000, value: 'Paper ships sail away', translation: '纸船渐行渐远' },
      { start: 10000, value: 'The shore grows quiet', translation: '岸边渐渐安静' },
      { start: 15000, value: 'Paper ships sail away', translation: '纸船渐行渐远' },
    ]);
    assert.deepEqual(parseLrc(serializeLrc(lyrics)), lyrics);
  });

  it('keeps word clocks from the original, including words before the shared line start', () => {
    const lyrics = parseLrc([
      '[offset:250]', '[00:03.00]鸟儿回家', '[00:03.00]<00:02.92>Birds <00:03.50>return<00:04.07>',
      '[00:07.00]星星坠落', '[00:07.00]<00:07.00>Stars <00:07.58>fall<00:08.13>',
    ].join('\n'))!;
    assert.equal(lyrics.lines.length, 2);
    assert.deepEqual(lyrics.lines[0], {
      start: 2750, value: 'Birds return', translation: '鸟儿回家',
      words: [{ start: 2670, value: 'Birds ' }, { start: 3250, end: 3820, value: 'return' }],
    });
  });

  it('separates matching readings from translations at the same clock', () => {
    const lyrics = parseLrc([
      '[00:01.00]月亮升起', '[00:01.00]Yuèliang shēngqǐ', '[00:01.00]The moon rises',
      '[00:02.00]太阳落下', '[00:02.00]Tàiyáng luòxià', '[00:02.00]The sun sets',
      '[00:03.00]星星闪烁', '[00:03.00]Xīngxing shǎnshuò', '[00:03.00]The stars twinkle',
    ].join('\n'))!;
    assert.equal(lyrics.lines.length, 3);
    assert.deepEqual(lyrics.lines[0], {
      start: 1000, value: '月亮升起', romanization: 'Yuèliang shēngqǐ', translation: 'The moon rises',
    });
  });

  it('attaches kana readings only when the written kana can be matched', () => {
    const lyrics = parseLrc([
      '[00:01.00]星が光った', '[00:01.00]ほしがひかった',
      '[00:02.00]海が眠った', '[00:02.00]うみがねむった',
      '[00:03.00]風が止まった', '[00:03.00]かぜがとまった',
      '[00:04.00]鳥が歌った', '[00:04.00]もういちど',
    ].join('\n'))!;
    assert.deepEqual(lyrics.lines.map((line) => [line.value, line.romanization]), [
      ['星が光った', 'ほしがひかった'], ['海が眠った', 'うみがねむった'], ['風が止まった', 'かぜがとまった'],
      ['鳥が歌った', undefined], ['もういちど', undefined],
    ]);
  });

  it('preserves independent vocals with their own word timing, even across scripts', () => {
    const text = [
      '[00:02.00]<00:02.00>Night <00:02.50>falls', '[00:02.00]<00:02.20>天<00:02.63>黑了',
      '[00:04.00]<00:04.00>Lights <00:04.50>shine', '[00:04.00]<00:04.20>发<00:04.63>光吧',
      '[00:06.00]<00:06.00>Stars <00:06.50>appear', '[00:06.00]<00:06.20>星<00:06.63>星来了',
    ].join('\n');
    const lyrics = parseLrc(text)!;
    assert.equal(lyrics.lines.length, 6);
    assert.ok(lyrics.lines.every((line) => line.words?.length && !line.translation));
  });

  it('leaves isolated overlaps, same-script lyrics, and offset collisions as separate lines', () => {
    const texts = [
      '[00:01.00]Bells echo\n[00:01.00]钟声回荡\n[00:04.00]Walk home\n[00:06.00]Watch the stars',
      '[00:01.00]I remember\n[00:01.00]Yo recuerdo\n[00:03.00]I forget\n[00:03.00]Me olvido\n[00:06.00]It rains\n[00:06.00]Llueve',
      '[offset:1500]\n[00:01.00]Wind rises\n[00:01.01]风起\n[00:04.00]Clouds form\n[00:04.01]云起\n[00:08.00]Rain falls\n[00:08.01]雨落',
      '[00:01.00]v1: Wind rises\n[00:01.00]v2: 风起\n[00:04.00]v1: Clouds form\n[00:04.00]v2: 云起\n[00:08.00]v1: Rain falls\n[00:08.00]v2: 雨落',
    ];
    for (const [index, text] of texts.entries()) {
      const lyrics = parseLrc(text)!;
      assert.equal(lyrics.lines.length, index === 0 ? 4 : 6);
      assert.ok(lyrics.lines.every((line) => !line.translation && !line.romanization));
    }
  });

  it('keeps explicitly authored companion rows and avoids reinterpreting their document', () => {
    const lyrics = parseLrc([
      '[00:01.00]Night falls', '[00:01.00]天黑了', '[00:02.00]Lights shine', '[00:02.00]发光吧',
      '[00:03.00]Stars appear', '[00:03.00]星星来了',
      '[resonus-companions:[{"start":2000,"value":"发光吧","romanization":"fāguāng ba"}]]',
    ].join('\n'))!;
    assert.equal(lyrics.lines.length, 6);
    assert.equal(lyrics.lines[3].romanization, 'fāguāng ba');
    assert.deepEqual(parseLrc(serializeLrc(lyrics)), lyrics);
  });
});

describe('OpenSubsonic cues', () => {
  const LINE = '눈을 뜬 순간';

  it('cuts by byte offset, three bytes to a Korean syllable', () => {
    const words = wordsFromCues(LINE, [
      { start: 2747, end: 3018, value: '눈', byteStart: 0 },
      { start: 3018, end: 3179, value: '을', byteStart: 3 },
      { start: 3179, end: 3400, value: '뜬', byteStart: 7 },
      { start: 3400, end: 4000, value: '순간', byteStart: 11 },
    ]);
    assert.deepEqual(pairs(words), [
      [2747, '눈'],
      [3018, '을 '],
      [3179, '뜬 '],
      [3400, '순간'],
    ]);
  });

  it('falls back to the words themselves when the bytes are wrong', () => {
    // Counted in characters instead of bytes.
    const words = wordsFromCues(LINE, [
      { start: 1, value: '눈', byteStart: 0 },
      { start: 2, value: '을', byteStart: 1 },
      { start: 3, value: '뜬', byteStart: 3 },
      { start: 4, value: '순간', byteStart: 5 },
    ]);
    assert.deepEqual(
      words?.map((w) => w.value),
      ['눈', '을 ', '뜬 ', '순간'],
    );
  });

  it('applies the offset', () => {
    const words = wordsFromCues('a b', [
      { start: 1000, end: 1400, value: 'a', byteStart: 0 },
      { start: 1500, end: 1900, value: 'b', byteStart: 2 },
    ], 200);
    assert.deepEqual(
      words?.map((w) => [w.start, w.end]),
      [
        [800, 1200],
        [1300, 1700],
      ],
    );
  });

  it('counts a character outside the basic plane as four bytes and two units', () => {
    assert.equal(indexOfByte('a😀b', 5), 3);
    assert.equal(indexOfByte('a😀b', 2), -1);
  });
});

describe('Server lyric time order', () => {
  it('puts a chorus stored after the verses between them when it is sung', () => {
    const lines = [
      { start: 1000, value: 'Verse one' },
      { start: 9000, value: 'Verse two' },
      { start: 5000, value: 'Chorus' },
      { start: 13000, value: 'Chorus' },
    ];
    assert.deepEqual(inTimeOrder(lines).map((line) => line.start), [1000, 5000, 9000, 13000]);
    assert.deepEqual(lines.map((line) => line.start), [1000, 9000, 5000, 13000]);
  });

  it('keeps equal-time lines stable and untimed lines after their preceding line', () => {
    const lines = [
      { value: 'Opening credit' },
      { start: 9000, value: 'Later' },
      { value: 'Later continuation' },
      { start: 1000, value: 'Earlier' },
      { value: 'Earlier continuation' },
      { start: 1000, value: 'Translation' },
    ];
    assert.deepEqual(inTimeOrder(lines).map((line) => line.value), [
      'Opening credit',
      'Earlier',
      'Earlier continuation',
      'Translation',
      'Later',
      'Later continuation',
    ]);
  });

  it('moves cue words with their own line without changing their timing', () => {
    const later = { start: 5000, value: 'La la', words: [{ start: 5000, end: 6000, value: 'La la' }] };
    const earlier = { start: 1000, value: 'Hello', words: [{ start: 1000, end: 2000, value: 'Hello' }] };
    const sorted = inTimeOrder([later, earlier]);
    assert.equal(sorted[0], earlier);
    assert.equal(sorted[1], later);
    assert.equal(sorted[0].words, earlier.words);
    assert.equal(sorted[1].words, later.words);
  });

  it('accepts no lines and preserves a wholly untimed transcript', () => {
    assert.deepEqual(inTimeOrder([]), []);
    const lines = [{ value: 'First' }, { value: 'Second' }];
    assert.deepEqual(inTimeOrder(lines), lines);
  });
});
