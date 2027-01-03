/** Classify upstream subjects without evaluating their content or pasting it into Markdown. */
import { readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function priority(subject) {
  if (/crash|anr\b|fatal|deadlock|corrupt|data loss|lost|wrong account|overwrite|race condition|out.of.memory|security|privacy|credential|vulnerab|cve-|崩溃|丢失|泄露/i.test(subject)) return 'Integrity & reliability';
  if (/compat|android|media3|expo\b|sqlite|dependency|regression|jank|perf\b|memory|freeze|slow|latency|stutter|耗电|卡顿/i.test(subject)) return 'Compatibility & performance';
  if (/cache|download|resume|offline|podcast|episode|feed|search|playback|playlist|queue|lyrics|storage|migration|sync\b|restore/i.test(subject)) return 'Playback & library';
  return 'Other';
}

export function summarize(dir) {
  const raw = readFileSync(join(dir, 'new-since-review.txt'), 'utf8').trim();
  const groups = new Map(['Integrity & reliability', 'Compatibility & performance', 'Playback & library', 'Other'].map(key => [key, []]));
  for (const line of raw.split('\n').reverse()) {
    if (!line) continue;
    const match = /^([a-f0-9]{40}) (\d{4}-\d{2}-\d{2})(?: (.*))?$/.exec(line);
    if (!match) throw new Error('Invalid comparison log');
    const subject = match[3] || '(no subject)';
    groups.get(priority(subject)).push({ sha: match[1], date: match[2], subject });
  }
  writeFileSync(join(dir, 'priorities.json'), JSON.stringify(Object.fromEntries(groups), null, 2));
  const summary = ['','## Review priorities','', 'Subject-based triage only. See priorities.json for all subjects. No auto-merge.', ''];
  for (const [label, items] of groups) {
    summary.push('### ' + label + ' (' + items.length + ')', '');
    for (const item of items.slice(0, 10)) {
      const title = item.subject.replace(/[^\p{L}\p{M}\p{N}\p{Z}.,:!?+-]/gu, ' ').slice(0, 160);
      summary.push('- [' + item.sha.slice(0, 9) + '](https://github.com/juananzzz/resonus/commit/' + item.sha + ') ' + item.date + ' · ' + title);
    }
    summary.push('');
  }
  appendFileSync(join(dir, 'report.md'), summary.join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) summarize(process.argv[2]);
