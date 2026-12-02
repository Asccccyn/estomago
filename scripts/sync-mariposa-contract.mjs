// Same explicit vendor workflow as sync-oido-model-contract; never fetch at runtime.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const source = process.argv[2];
if (!source) throw Error('Pass the Mariposa contracts directory');
const text = fs.readFileSync(path.join(source, 'capabilities.v1.json'), 'utf8');
const data = JSON.parse(text);
if (!data.source_commit || !data.source_files || !data.capabilities.every(c => c.input_schema)) throw Error('Incomplete Mariposa contract');

const files = [
  ['capabilities.v1.json', '../apps/host/src/integrations/mariposa/contracts/capabilities.v1.json'],
  ...['diary-receipts.json','diary-receipts.mjs','diary-receipts.d.mts','diary-operations.mjs','diary-operations.d.mts']
    .map(name => [name,`../packages/contracts/src/${name}`]),
];
for (const [name,destination] of files) {
  const bytes = fs.readFileSync(path.join(source,name));
  if (name !== 'capabilities.v1.json' && createHash('sha256').update(bytes).digest('hex') !== data.source_files['contracts/'+name])
    throw Error('Diary receipt contract does not match its Mariposa manifest: '+name);
  const target = new URL(destination,import.meta.url);
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(bytes)) throw Error('Mariposa contract is stale: '+name);
  } else fs.writeFileSync(target,bytes);
}
