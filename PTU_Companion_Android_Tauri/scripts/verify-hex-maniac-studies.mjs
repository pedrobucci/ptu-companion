
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateTrainerDefinitionPrerequisite, hexManiacStudyOptions, resolveTrainerModel } from '../www/rules/trainer-engine.mjs';
import { previewTrainerProgression, previewTrainerXpPurchase } from '../www/rules/trainer-progression-engine.mjs';

const data=JSON.parse(readFileSync(new URL('../www/mobile-data.json',import.meta.url),'utf8'));
const rulesetId='ptu-core-only';
const id='hex-maniac-studies';
const getDefinition=({kind,id})=>data.records[kind+':'+id+'@core'];
const ctx={rulesetId,getDefinition,getDamageBase:db=>data.damageBase[db]};
const definition=getDefinition({kind:'features',id});
const choices=(rank,moves)=>({id,rank,selections:{moves}});
const trainer={level:2,exp:20,stats:{hp:10},details:{features:[{id:'hex-maniac'}],skillRanks:{'Occult Education':3}}};
assert.match(definition.effect,/Rank 1 or 2:.+Will-O-Wisp.+Rank 3:.+Hex.+Ghost-Type/);
assert.deepEqual(hexManiacStudyOptions(definition,1),hexManiacStudyOptions(definition,2));
assert.equal(hexManiacStudyOptions(definition,3).at(-1).id,'hex');
assert.equal(evaluateTrainerDefinitionPrerequisite(definition,{trainer,rank:3}).valid,false);
const purchase=moves=>previewTrainerXpPurchase({...ctx,trainer,kind:'features',id,selections:{moves}});
assert.equal(purchase(['hex','curse']).valid,false);
assert.equal(purchase(['curse','curse']).valid,false);
assert.equal(purchase(['curse','confuse-ray']).valid,true);
trainer.details.features.push(choices(1,['curse','confuse-ray']));
assert.equal(purchase(['curse','hypnosis']).valid,false);
assert.equal(purchase(['hypnosis','spite']).valid,true);
const draft={statAllocations:{hp:1},features:[choices(2,['hypnosis','spite'])]};
assert.equal(previewTrainerProgression({...ctx,trainer,draft,includeOptions:false}).valid,true);
draft.features=[choices(3,['hex','spite'])];
assert.equal(previewTrainerProgression({...ctx,trainer,draft,includeOptions:false}).valid,false);
trainer.details.features.push(choices(2,['hypnosis','spite']),choices(3,[]));
const legacy=resolveTrainerModel({...ctx,trainer});
assert.equal(legacy.unresolvedChoices.find(choice=>choice.source.id===id).source.recordIndex,3);
assert.equal(legacy.moves.find(move=>move.id==='curse').sources[0].metadata.ruleNote,definition.raw.hex_maniac_curse_note);
trainer.details.features[3]=choices(3,['will-o-wisp','hex']);
const resolved=resolveTrainerModel({...ctx,trainer:JSON.parse(JSON.stringify(trainer))});
assert.equal(resolved.unresolvedChoices.filter(choice=>choice.source.id===id).length,0);
assert.deepEqual(resolved.moves.filter(move=>move.sources.some(source=>source.id===id)).map(move=>move.id).sort(),['confuse-ray','curse','hex','hypnosis','spite','will-o-wisp']);
console.log('Hex Maniac Studies: rank options, XP, level-up, legacy choices, Curse and six granted Moves passed.');

