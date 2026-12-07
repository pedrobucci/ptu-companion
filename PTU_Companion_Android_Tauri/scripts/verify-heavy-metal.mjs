import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {autoBalancedAllocations,buildPokemonProgressionPreview} from '../www/rules/pokemon-engine.mjs';

const data=JSON.parse(readFileSync(new URL('../www/mobile-data.json',import.meta.url),'utf8'));
data.resolved['ptu-core-only'].species={aron:'species:aron@gen8'};
globalThis.window={__PTU_MOBILE_DATA__:data};
globalThis.location=new URL('http://localhost');
globalThis.localStorage={getItem:()=>null,setItem:()=>{}};
const {mobileFetch}=await import('../www/mobile-api.mjs');
const rulesetId='all-provided-material';
async function request(route,body){
  const response=await mobileFetch('/api/pokemon/'+route,{method:'POST',
    body:JSON.stringify({rulesetId,...body})});
  const result=await response.json();
  assert.equal(response.status,200,JSON.stringify(result));
  return result;
}
const selectedAbilities=['Anchored','Steelworker','Heavy Metal'];
const {preview}=await request('build-preview',{speciesId:'dhelmise',level:40,nature:'Hardy',selectedAbilities,autoAllocate:true});
assert.equal(preview.valid,true,JSON.stringify(preview.errors));
assert.equal(preview.baseStats.defense,10);
assert.equal(preview.natureAdjustedBaseStats.defense,12);
assert.equal(preview.natureAdjustedBaseStats.speed,2);
const stats=preview.finalStats;
const pokemon={id:'fixture',level:40,details:{
  speciesDefinitionId:'dhelmise',nature:'Hardy',abilities:selectedAbilities,statAllocations:preview.statAllocations,
  finalStats:stats,moves:[{id:'heavy-slam',name:'Heavy Slam'}]
}};
const ref=await request('reference-data',{pokemon});
assert.deepEqual(ref.resolvedCreature.weightClass,{base:6,effective:8,source:'Heavy Metal'});
assert.deepEqual(ref.resolvedCreature.stats.permanent,stats);
const atFive=ref.moves[0].weightDamage.find(row=>row.targetWeightClass===5);
assert.equal(atFive.damage.baseDamageBase,10);
assert.equal(atFive.anchor.finalDamageBase,12);
assert.equal(ref.moves[0].weightDamage.at(-1).damage.baseDamageBase,4);

const adjusted=await request('restat-preview',{pokemon,allocations:preview.statAllocations});
assert.equal(adjusted.preview.valid,true,JSON.stringify(adjusted.preview.errors));
assert.deepEqual(adjusted.preview.resolvedFinalStats,stats);
const progression=await request('progression-preview',{
  pokemon:{...pokemon,level:20,details:{...pokemon.details,abilities:selectedAbilities.slice(0,2)}},
  targetLevel:40,selectedAbilities
});
assert.equal(progression.preview.natureAdjustedBaseStats.defense,12);
assert.equal(progression.preview.natureAdjustedBaseStats.speed,2);
const corrected=await request('ability-correction-preview',{pokemon,selectedAbilities:['Anchored','Steelworker','Tolerance']});
assert.equal(corrected.valid,true);
assert.equal(corrected.details.finalStats.defense,stats.defense-2);
assert.equal(corrected.details.finalStats.speed,stats.speed+2);
const without=await request('reference-data',{pokemon:{...pokemon,details:corrected.details}});
assert.deepEqual(without.resolvedCreature.weightClass,{base:6,effective:6,source:null});
assert.equal(without.moves[0].weightDamage.find(row=>row.targetWeightClass===5).damage.baseDamageBase,6);

const aron={id:'core-fixture',level:40,details:{speciesDefinitionId:'aron',nature:'Hardy',abilities:['Heavy Metal'],moves:[]}};
const core=await request('reference-data',{pokemon:aron,rulesetId:'ptu-core-only'});
assert.equal(core.abilities[0].definition.sourceId,'core');
assert.equal(core.resolvedCreature.weightClass.effective,core.resolvedCreature.weightClass.base+2);
assert.equal(core.resolvedCreature.stats.breakdown.baseBonus.defense,0);
assert.equal(core.resolvedCreature.stats.breakdown.baseBonus.speed,0);
const target={
  id:'evolved-fixture',name:'Evolved fixture',
  baseStats:{hp:6,attack:9,defense:8,special_attack:4,special_defense:5,speed:10},
  abilities:[{name:'Heavy Metal',category:'Basic'}]
};
const evolve=buildPokemonProgressionPreview({
  pokemon:{level:1,details:{nature:'Hardy',abilities:['Heavy Metal']}},
  species:{...target,id:'unevolved-fixture'},evolutionTarget:target,targetLevel:3,experienceTable:data.experience,
  heavyMetalDefinition:{id:'heavy-metal',sourceId:'feb2016'},selectedAbilities:['Heavy Metal']
});
assert.equal(evolve.targetLevel,3);
assert.equal(evolve.natureAdjustedBaseStats.defense,10);
assert.equal(evolve.natureAdjustedBaseStats.speed,8);
assert.deepEqual(evolve.suggestedEvolutionAllocations,autoBalancedAllocations({
  baseStats:evolve.natureAdjustedBaseStats,nature:'Hardy',level:evolve.targetLevel
}));
assert.notDeepEqual(evolve.suggestedEvolutionAllocations,autoBalancedAllocations({
  baseStats:target.baseStats,nature:'Hardy',level:evolve.targetLevel
}));
console.log('Heavy Metal: Core weight only, February base stats, build, progression, restat, correction and Heavy Slam passed.');
