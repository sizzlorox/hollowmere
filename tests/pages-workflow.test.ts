import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const workflow = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8').replace(
  /\r\n/g,
  '\n',
);

/** Each job's own block of the file, by job id (the ids sit two spaces under `jobs:`). */
function jobBlocks(text: string): [id: string, block: string][] {
  const ids = [...text.slice(text.indexOf('\njobs:\n')).matchAll(/^ {2}([\w-]+):\n((?: {3,}.*\n|\n| {2}#.*\n)*)/gm)];
  return ids.map(([, id, block]) => [id, block]);
}

const actions = (block: string) => [...block.matchAll(/uses: ([^@\s]+)@/g)].map((match) => match[1]);

it('retries a failed deploy without building or uploading again', () => {
  const jobs = jobBlocks(workflow);
  const uploading = jobs.filter(([, block]) => actions(block).includes('actions/upload-pages-artifact'));
  const deploying = jobs.filter(([, block]) => actions(block).includes('actions/deploy-pages'));
  expect(uploading).toHaveLength(1);
  expect(deploying).toHaveLength(1);

  const [, deploy] = deploying[0];
  expect(actions(deploy)).toEqual(['actions/deploy-pages']);
  expect(deploy).not.toMatch(/\brun:/);
  expect(deploy).toContain(`    needs: ${uploading[0][0]}\n`);
});

it('keeps the site artifact for as long as GitHub lets the run be retried', () => {
  const upload = jobBlocks(workflow).find(([, block]) => actions(block).includes('actions/upload-pages-artifact'));
  expect(Number(upload?.[1].match(/retention-days: (\d+)/)?.[1])).toBeGreaterThanOrEqual(30);
});
