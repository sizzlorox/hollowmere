import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('usage: node <script> <file>');
  process.exit(1);
}
const lines = readFileSync(file, 'utf8').split(/\r?\n/);
const decl = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|class|interface|type|const|let|enum)\s+(\w+)/;
const found = [];
lines.forEach((line, i) => {
  const m = decl.exec(line);
  if (m) found.push(`${i + 1}: ${m[1]} ${m[2]}`);
});
console.log(`${file}: ${lines.length} lines, ${found.length} top-level declarations`);
for (const f of found) console.log(f);
