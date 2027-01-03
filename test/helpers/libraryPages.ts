import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const compiled = ts.transpileModule(readFileSync(new URL('../../src/api/libraryPages.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

/** Execute the real paging module against the same fake server and disk as data.ts. */
export function libraryPages(deps: Record<string, unknown>) {
  const exports = {} as typeof import('../../src/api/libraryPages');
  runInNewContext(compiled, { exports, require: (id: string) => deps[id] });
  return exports;
}
