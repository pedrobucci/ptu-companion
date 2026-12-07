import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const read=name=>readFileSync(new URL('../www/'+name,import.meta.url),'utf8');
const data=JSON.parse(read('mobile-data.json'));
globalThis.window={__PTU_MOBILE_DATA__:data};
globalThis.location=new URL('http://localhost');
globalThis.localStorage={getItem:()=>null,setItem:()=>{}};
const htmlCatalog={window:{}};
runInNewContext(read('mobile-data.js'),htmlCatalog);
assert.equal(JSON.stringify(htmlCatalog.window.__PTU_MOBILE_DATA__.records['species:dhelmise@gen8']),
  JSON.stringify(data.records['species:dhelmise@gen8']));
const {mobileFetch}=await import('../www/mobile-api.mjs');
const rulesetId='all-provided-material';
async function request(route,payload){
  const response=await mobileFetch('/api/pokemon/'+route,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rulesetId,...payload})
  });
  assert.equal(response.status,200);
  return response.json();
}
const build=(speciesId,level,selectedAbilities)=>request('build-preview',
  {speciesId,level,selectedAbilities,autoAllocate:true,autoSelectMoves:true});
const names=slot=>slot.options.map(option=>option.name);
const dhelmise=(await build('dhelmise',40,['Anchored','Steelworker','Tolerance'])).preview;
assert.equal(dhelmise.valid,true,JSON.stringify(dhelmise.errors));
assert.deepEqual(names(dhelmise.abilitySlots[0]),['Anchored']);
assert.deepEqual(names(dhelmise.abilitySlots[1]),['Anchored','Steelworker']);
assert.deepEqual(names(dhelmise.abilitySlots[2]),['Anchored','Steelworker','Heavy Metal','Sheer Force','Tolerance']);
const castform=(await build('castform',40,['Forecast','Drizzle','Snow Warning'])).preview;
assert.equal(castform.valid,true,JSON.stringify(castform.errors));
assert.deepEqual(names(castform.abilitySlots[0]),['Forecast']);
assert.deepEqual(names(castform.abilitySlots[1]),['Forecast','Levitate','Cloud Nine','Drought','Drizzle']);
assert.deepEqual(names(castform.abilitySlots[2]).slice(-2),['Sand Stream','Snow Warning']);
assert.equal((await build('castform',40,['Forecast','Drought','Drizzle'])).preview.valid,false);

const pokemon={id:'castform-fixture',level:40,details:{speciesDefinitionId:'castform',nature:'Hardy',
  statAllocations:castform.statAllocations,abilities:['Forecast','Drought or Drizzle','Sand Stream or Snow Warning'],moves:[]}};
const correction=selectedAbilities=>request('ability-correction-preview',{pokemon,selectedAbilities});
const reference=await request('reference-data',{pokemon});
assert.deepEqual(reference.abilitySlotStatus.unresolved.map(slot=>slot.unlockLevel),[20,40]);
assert.equal((await correction(['Forecast','Drought','Drizzle'])).valid,false);
const corrected=await correction(['Forecast','Drought','Sand Stream']);
assert.equal(corrected.valid,true);
assert.deepEqual(corrected.details.abilities,['Forecast','Drought','Sand Stream']);
assert.ok(corrected.abilities.find(ability=>ability.id==='drought')?.definition);
const growth=await request('progression-preview',{
  pokemon:{...pokemon,level:20,details:{...pokemon.details,abilities:['Forecast','Drizzle']}},
  targetLevel:40,selectedAbilities:['Forecast','Drizzle','Snow Warning']
});
assert.deepEqual(growth.preview.selectedAbilities,['Forecast','Drizzle','Snow Warning']);
assert.ok(!growth.preview.errors.some(error=>error.includes('Ability')));
console.log('Android ability slots: Dhelmise 1/20/40, Castform alternatives, old sheets, corrections and progression passed.');
