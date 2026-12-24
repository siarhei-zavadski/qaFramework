/** @fileoverview Batch example for a trusted host with a package index. */
import {readFileSync} from 'node:fs';
import {posix} from 'node:path';
import {selectKnowledge} from '../src/routing.ts';

interface Snapshot {
  files: string[];
  index: {root: string; topic: string; test?: string}[];
  documents: unknown[];
}

function relative(value: string) {
  if (
    typeof value !== 'string' ||
    /^[a-z]:/i.test(value) ||
    value.includes('\\') ||
    value.split('/').some(part => !part || part === '.' || part === '..')
  )
    throw new Error('Use repository-relative paths with forward slashes');
  return value;
}

/** Keep all candidate topics when a test name cannot distinguish them. */
export function batch({files, index, documents}: Snapshot) {
  for (const entry of index) {
    relative(entry.root);
    if (entry.test !== undefined) relative(entry.test);
  }
  const routes = [...new Set(files)].map(file => {
    const {base, name} = posix.parse(relative(file));
    const owners = index.filter(entry => file.startsWith(entry.root + '/'));
    const exact = owners.filter(
      entry => entry.test === file || entry.test === base,
    );
    const matches = exact.length
      ? exact
      : owners.filter(
          entry =>
            entry.test &&
            posix.basename(entry.test).startsWith(name + '.test.'),
        );
    const candidates = matches.length
      ? owners.filter(entry => !entry.test || matches.includes(entry))
      : owners;
    const topics = [...new Set(candidates.map(entry => entry.topic))];
    return {file, topics};
  });
  const topics = new Set(routes.flatMap(route => route.topics));
  const requests = [...topics].flatMap(topic =>
    ['policy', 'integration'].map(kind => ({topic, kind})),
  );
  const result = requests.length
    ? selectKnowledge({requests, documents})
    : {documents: [], missing: []};
  return {routes, ...result};
}

if (import.meta.main) {
  const snapshot = JSON.parse(readFileSync(0, 'utf8'));
  process.stdout.write(JSON.stringify(batch(snapshot)) + '\n');
}
