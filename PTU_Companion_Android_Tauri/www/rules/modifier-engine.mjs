/*
 * PTU Companion v1.3 — resolved creature / modifier layer v2 for Pokémon combat-facing values.
 *
 * Scope intentionally small and deterministic:
 * - Attack Conflict remains a Base Relations exemption handled by pokemon-engine.mjs.
 * - Weird Power and Mixed Power / Twisted Power compete per damage class.
 * - STAB modifies Damage Base before the Damage Chart lookup.
 *
 * The PTU Core's usual rounding rule is down, so half-stat bonuses use Math.floor.
 */

const slug=v=>String(v||'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const combatStageMultiplier=stage=>{const cs=Math.max(-6,Math.min(6,Math.trunc(Number(stage)||0)));return Number((cs>=0?1+cs*.2:1+cs*.1).toFixed(1));};
const applyCombatStage=(value,stage)=>Math.floor((Number(value)||0)*combatStageMultiplier(stage));
const hasAbility=(abilities,id)=>abilities.some(ability=>slug(typeof ability==='string'?ability:ability?.id||ability?.name)===id);
// PTU 1.05 Core, p. 321 names the eligible moves explicitly.
const ironFistMoves=new Set([
  'bullet-punch','comet-punch','dizzy-punch','drain-punch','dynamic-punch','fire-punch',
  'focus-punch','hammer-arm','ice-punch','mach-punch','mega-punch','meteor-mash',
  'power-up-punch','shadow-punch','sky-uppercut','thunder-punch'
]);
const storedAbilities=details=>[
  ...(Array.isArray(details?.abilities)?details.abilities:[]),
  ...(Array.isArray(details?.grantedAbilities)?details.grantedAbilities:[])
];

export function hasTwistedPowerEffect(details={}){
  const edges=Array.isArray(details.pokeEdges)?details.pokeEdges:[];
  if(edges.some(e=>slug(e?.id||e?.name)==='mixed-power')) return true;
  const native=Array.isArray(details.abilities)?details.abilities:[];
  if(hasAbility(native,'twisted-power')) return true;
  const granted=Array.isArray(details.grantedAbilities)?details.grantedAbilities:[];
  return hasAbility(granted,'twisted-power');
}

export function getPokemonModifierSummary(pokemon={}, context={}){
  const d=pokemon.details||{};
  const stats=d.finalStats||{};
  const resolvedAbilities=context.abilities;
  const twisted=hasTwistedPowerEffect(d)||hasAbility(resolvedAbilities||[],'twisted-power');
  const weird=hasAbility(resolvedAbilities??storedAbilities(d),'weird-power');
  const twistedSource=Array.isArray(d.pokeEdges)&&d.pokeEdges.some(e=>slug(e?.id||e?.name)==='mixed-power')?'Mixed Power':'Twisted Power';
  const moveLimitBase=Math.max(0,Number(d.moveLimitBase??6)||0);
  const moveLimitModifier=Number(d.moveLimitModifier??0)||0;
  const moveLimitEffective=Math.max(0,Number(d.moveLimitEffective??(moveLimitBase+moveLimitModifier))||0);
  const held=context.heldItemEffect||null;
  const heldStatBonuses=held?.statBonuses||{};
  const effectiveStats={...stats};
  for(const [key,val] of Object.entries(heldStatBonuses)) effectiveStats[key]=(Number(effectiveStats[key])||0)+Number(val||0);
  if(held && Number(held.speedMultiplier||1)!==1 && effectiveStats.speed!=null) effectiveStats.speed=Math.floor((Number(effectiveStats.speed)||0)*Number(held.speedMultiplier||1));
  const attack=Math.max(0,Number(effectiveStats.attack)||0);
  const specialAttack=Math.max(0,Number(effectiveStats.special_attack??effectiveStats.spAttack)||0);
  const combatStages={...(d.combatStages||{})};for(const [key,value] of Object.entries(held?.combatStageBonuses||{}))combatStages[key]=(Number(combatStages[key])||0)+Number(value||0);
  const combatStats={...effectiveStats};
  for(const [stat,key] of [['attack','attack'],['defense','defense'],['speed','speed']]) if(combatStats[stat]!=null)combatStats[stat]=applyCombatStage(combatStats[stat],combatStages[key]);
  for(const [snake,camel,key] of [['special_attack','spAttack','spAttack'],['special_defense','spDefense','spDefense']]){const stat=combatStats[snake]!=null?snake:camel;if(combatStats[stat]!=null)combatStats[stat]=applyCombatStage(combatStats[stat],combatStages[key]);}
  const combatAttack=Math.max(0,Number(combatStats.attack)||0);
  const combatSpecialAttack=Math.max(0,Number(combatStats.special_attack??combatStats.spAttack)||0);
  const bestPower=(primary,opposite)=>{
    const mixed=twisted?Math.floor(opposite/2):0;
    const weirdBonus=weird&&opposite>primary?opposite:0;
    return weirdBonus>mixed?{source:'Weird Power',value:weirdBonus}:{source:mixed?twistedSource:null,value:mixed};
  };
  const evasionStage=Math.max(-6,Math.min(6,Math.trunc(Number(combatStages.evasion)||0))),flatEvasion=Number(held?.evasionBonus)||0;
  const evasion={physical:Math.min(6,Math.floor((Number(combatStats.defense)||0)/5))+flatEvasion+evasionStage,special:Math.min(6,Math.floor((Number(combatStats.special_defense??combatStats.spDefense)||0)/5))+flatEvasion+evasionStage,speed:Math.min(6,Math.floor((Number(combatStats.speed)||0)/5))+flatEvasion+evasionStage+Number(held?.speedEvasionBonus||0)};
  return {
    moveLimit:{base:moveLimitBase,modifier:moveLimitModifier,effective:moveLimitEffective},
    twistedPower: twisted ? {
      active:true,
      source:twistedSource,
      physicalDamageBonus:Math.floor(specialAttack/2),
      specialDamageBonus:Math.floor(attack/2),
      note:'Adds half Special Attack to Physical Move damage rolls and half Attack to Special Move damage rolls. It does not change the Move\'s Damage Class or the stored Stats.'
    } : {active:false,physicalDamageBonus:0,specialDamageBonus:0},
    powerDamage:{physical:bestPower(combatAttack,combatSpecialAttack),special:bestPower(combatSpecialAttack,combatAttack)},
    effectiveStats,
    combatStats,
    accuracyRollBonus:Math.max(-6,Math.min(6,Math.trunc(Number(combatStages.accuracy)||0)))+Number(held?.accuracyBonus||0),
    evasionBonus:Number(held?.evasionBonus||0)+Number(combatStages.evasion||0),
    evasion,
    combatStages,
    heldItem: held ? {id:held.id,name:held.name,automation:held.automation,effectText:held.effectText,statBonuses:held.statBonuses||{},combatStageBonuses:held.combatStageBonuses||{},accuracyBonus:held.accuracyBonus||0,evasionBonus:held.evasionBonus||0,damageRollBonus:held.damageRollBonus||0,damageBaseBonus:held.damageBaseBonus||0,itemEffects:held.itemEffects||[],speedMultiplier:held.speedMultiplier||1,speedEvasionBonus:held.speedEvasionBonus||0,conditionalDamageBonusSuperEffective:held.conditionalDamageBonusSuperEffective||0,preventsEvolution:!!held.preventsEvolution,removeGroundImmunity:!!held.removeGroundImmunity,hpStealRecoveryMultiplier:held.hpStealRecoveryMultiplier||1,defaultCombatStage:held.defaultCombatStage||null,warnings:held.warnings||[]} : null,
    activeEffects:[
      ...(twisted?[{kind:'damage_modifier',id:'twisted-power',source:slug(twistedSource)}]:[]),
      ...(weird?[{kind:'damage_modifier',id:'weird-power',source:'weird-power'}]:[]),
      ...(moveLimitModifier?[{kind:'move_limit_modifier',id:'move-limit',value:moveLimitModifier,source:'pokemon.details.moveLimitModifier'}]:[]),
      ...(held?[{kind:'held_item',id:held.id,source:'held-item',automation:held.automation}]:[])
    ]
  };
}

function mergeDiceExpression(rolledDamage, flatBonus){
  const text=String(rolledDamage||'').replace(/\s+/g,'');
  const m=text.match(/^(\d+d\d+)([+-]\d+)?$/i);
  if(!m) return flatBonus?`${rolledDamage||'Damage'} ${flatBonus>=0?'+':'-'} ${Math.abs(flatBonus)}`:String(rolledDamage||'');
  const base=Number(m[2]||0);
  const total=base+Number(flatBonus||0);
  return `${m[1]}${total>0?`+${total}`:total<0?total:''}`;
}

export function weightClassDamageKind(move){
  if(move?.contentPackId!=='ptu-core-1.05' || move.sourceId!=='core') return null;
  const id=slug(move.id||move.name);
  if(['heat-crash','heavy-slam'].includes(id)) return 'difference';
  if(['grass-knot','low-kick'].includes(id)) return 'target';
  return null;
}

function intrinsicDamageBase(move,pokemon,stages,{userWeightClass,targetWeightClass}){
  const id=slug(move.id||move.name);
  const core=move.contentPackId==='ptu-core-1.05'&&move.sourceId==='core';
  if(Number.isInteger(targetWeightClass) && targetWeightClass>0){
    const weightKind=weightClassDamageKind(move);
    if(weightKind==='target') return 2*targetWeightClass;
    if(weightKind==='difference' && Number.isInteger(userWeightClass) && userWeightClass>0){
      return Number(move.damageBase)+2*Math.max(0,userWeightClass-targetWeightClass);
    }
  }
  const loyalty=Number(pokemon.loyalty);
  if(core&&pokemon.loyalty!=null&&Number.isInteger(loyalty)&&loyalty>=0&&loyalty<=6){
    if(id==='return')return 3+loyalty;
    if(id==='frustration')return 9-loyalty;
  }
  const editation=move.contentPackId==='ptu-1.05-editation';
  const sumo=move.contentPackId==='ptu-sumo-references'&&move.sourceId==='sumo';
  if(core&&id==='stored-power'||editation&&id==='stored-power'||sumo&&id==='power-trip'){
    const positive=['attack','defense','spAttack','spDefense','speed']
      .reduce((sum,key)=>sum+Math.max(0,Math.min(6,Math.trunc(Number(stages[key])||0))),0);
    return Math.min(20,Number(move.damageBase)+2*positive);
  }
  return move.damageBase==null?null:Number(move.damageBase);
}

export function resolveMoveDamage({pokemon={},moveDefinition=null,speciesTypes=[],getDamageBase=null,heldItemEffect=null,abilities=null,fromAnchor=false,userWeightClass=null,targetWeightClass=null}={}){
  const move=moveDefinition||{};
  const moveClass=String(move.class||move.damageClass||move.raw?.class||'').trim().toLowerCase();
  const damaging=moveClass==='physical'||moveClass==='special';
  if(!damaging || typeof getDamageBase!=='function') return null;
  const modifiers=getPokemonModifierSummary(pokemon,{heldItemEffect,abilities});
  const baseDb=intrinsicDamageBase(move,pokemon,modifiers.combatStages,{userWeightClass,targetWeightClass});
  if(!Number.isFinite(baseDb)||baseDb<1)return null;
  const moveType=String(move.type||'').trim().toLowerCase();
  const types=(Array.isArray(speciesTypes)?speciesTypes:[]).map(t=>String(t||'').trim().toLowerCase());
  const naturalStab=types.includes(moveType);
  const activeAbilities=abilities??storedAbilities(pokemon.details);
  const anchorStabAvailable=moveType==='steel'&&!naturalStab&&hasAbility(activeAbilities,'steelworker');
  const anchorStab=fromAnchor&&anchorStabAvailable;
  const stab=moveType&&(naturalStab||anchorStab)?2:0;
  const ironFistBonus=ironFistMoves.has(slug(move.id||move.name))&&hasAbility(activeAbilities,'iron-fist')?2:0;
  const itemDbBonus=Number(heldItemEffect?.damageBaseBonus||0);
  const finalDb=Math.max(1,Math.min(28,baseDb+stab+ironFistBonus+itemDbBonus));
  const chart=getDamageBase(finalDb);
  if(!chart) return null;
  const primary=moveClass==='physical'?Number(modifiers.combatStats.attack)||0:Number(modifiers.combatStats.special_attack??modifiers.combatStats.spAttack)||0;
  const powerDamage=modifiers.powerDamage[moveClass];
  const itemDamageBonus=Number(heldItemEffect?.damageRollBonus||0);
  const flatBonus=primary+powerDamage.value+itemDamageBonus;
  return {
    moveClass,
    baseDamageBase:baseDb,
    stabDamageBaseBonus:stab,
    anchorStabAvailable,
    finalDamageBase:finalDb,
    ironFistDamageBaseBonus:ironFistBonus,
    itemDamageBaseBonus:itemDbBonus,
    damageChart:chart,
    primaryStat:{name:moveClass==='physical'?'Attack':'Special Attack',value:primary,combatStage:moveClass==='physical'?Number(pokemon.details?.combatStages?.attack)||0:Number(pokemon.details?.combatStages?.spAttack)||0},
    mixedPowerBonus:powerDamage.source==='Weird Power'?0:powerDamage.value,
    powerDamage,
    itemDamageBonus,
    heldItemConditionalSuperEffectiveBonus:Number(heldItemEffect?.conditionalDamageBonusSuperEffective||0),
    finalRoll:mergeDiceExpression(chart.rolled_damage,flatBonus),
    breakdown:[
      {label:`DB ${baseDb}`,value:baseDb},
      ...(stab?[{label:anchorStab?'STAB · Steelworker (Anchor)':'STAB',value:'+2 DB'}]:[]),
      ...(ironFistBonus?[{label:'Iron Fist',value:'+2 DB'}]:[]),
      ...(itemDbBonus?[{label:`Equipped item Damage Base modifier`,value:`${itemDbBonus>0?'+':''}${itemDbBonus} DB`}]:[]),
      {label:moveClass==='physical'?'Attack':'Special Attack',value:primary},
      ...(powerDamage.value?[{label:powerDamage.source,value:powerDamage.value}]:[]),
      ...(itemDamageBonus?[{label:`${heldItemEffect?.name||'Equipped Item'} damage modifier`,value:itemDamageBonus}]:[]),
      ...(heldItemEffect?.statBonuses && Number(heldItemEffect.statBonuses[moveClass==='physical'?'attack':'special_attack']||0)?[{label:`${heldItemEffect.name} Stat Bonus`,value:Number(heldItemEffect.statBonuses[moveClass==='physical'?'attack':'special_attack'])}]:[])
    ]
  };
}
