import { readFileSync, writeFileSync } from 'node:fs';
// Classic content scripts cannot import our shared module. Generate a small isolated
// copy of the exact same type matcher without exposing ES modules to web pages.
const src=readFileSync('sleight/shared/files.js','utf8');
const code=src.slice(0,src.indexOf('export function category'))+src.slice(src.indexOf('function tokens'),src.indexOf('// Preserve'));
if (!code.includes('function accepts')) throw Error('Matcher source moved');
const body = code.replaceAll('export function', 'function').trim()
  .split('\n').map(line => '    ' + line).join('\n');
writeFileSync('sleight/bridge/match.js', [
  '// Generated from shared/files.js by tools/match.mjs',
  '(() => {',
  '  function createMatcher() {',
  body,
  '    return accepts;',
  '  }',
  '  let matcher;',
  '  globalThis.__sleightAccepts = (rules, file) => (matcher ??= createMatcher())(rules, file);',
  '})();',
  '',
].join('\n'));
