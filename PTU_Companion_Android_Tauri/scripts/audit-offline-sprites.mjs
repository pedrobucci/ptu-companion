import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const www = new URL('../www/',import.meta.url);
const sprites = new URL('pokemon-sprites/',www);
const manifest = JSON.parse(readFileSync(new URL('manifest.json',sprites),'utf8'));
const catalog = JSON.parse(readFileSync(new URL('mobile-data.json',www),'utf8'));
const ids = Object.keys(catalog.resolved['all-provided-material'].species).sort();
assert.match(manifest.dataRevision,/^[a-f0-9]{40}$/,'PokeAPI registry revision must be pinned');
assert.match(manifest.spriteRevision,/^[a-f0-9]{40}$/,'PokeAPI sprite revision must be pinned');
const source = 'https://github.com/PokeAPI/sprites/tree/' + manifest.spriteRevision + '/sprites/pokemon';
const files = new Map(readdirSync(sprites).filter(file => /^\d+\.png$/.test(file))
  .map(file => [file,createHash('sha256').update(readFileSync(new URL(file,sprites))).digest('hex')]));
const rows = [['species_id','file','sha256','source','coverage','distribution_status']];
let mapped = 0;
for(const id of ids){
  const entry = manifest.species[id];
  if(entry){
    assert.equal(files.get(entry.file),entry.sha256,id);
    mapped++;
  }
  rows.push([id, entry?.file || '', entry?.sha256 || '', entry ? source : '',
    entry ? 'front_static' : 'no_manifest_mapping', entry ? 'third_party_review' : 'not_applicable']);
}
assert.equal(mapped,Object.keys(manifest.species).length,'Manifest contains a species ID outside the bundled ruleset');
if(process.argv.includes('--check')){
  console.log(JSON.stringify({catalogSpecies:ids.length,mappedSpecies:mapped,bundledPngs:files.size,
    spriteRevision:manifest.spriteRevision,distributionStatus:'third_party_review'}));
  process.exit(0);
}
const escape = value => '"' + value.replaceAll('"','""') + '"';
process.stdout.write(rows.map(row => row.map(escape).join(',')).join('\n') + '\n');
console.error(`${mapped}/${ids.length} catalog IDs have a verified bundled front sprite (${files.size} PNGs).`);
