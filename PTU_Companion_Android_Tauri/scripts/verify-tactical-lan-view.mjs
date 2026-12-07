import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import {runInNewContext} from 'node:vm';

const source=await readFile(new URL('../www/tactical-lan.js',import.meta.url),'utf8');

function loadScreen(saved,access='allowed'){
  let channel;
  let refreshCount=0;
  let stagedSnapshot;
  const watch=[],moves=[],accessActions=[],shared=[],reviews=[];
  let nextReview,nextConfirmation,pairAttempts=0;
  const timers=new Map();
  const state={activeProfileId:'profile-fixture',ui:{screen:'tactical-lan'}};
  const listeners=new Map();
  const document={hidden:false,addEventListener(name,callback){listeners.set(name,callback);}};
  let nextTimer=0;
  const runtime={
    window:{crypto:webcrypto,lanInvitationOriginError(origin){return /127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost|\[::1\]/i.test(origin)?'This invitation points back to this phone. Ask the GM to share the Windows PC’s LAN address or generate a new QR code.':'';},__TAURI__:{core:{
      Channel:class {},
      async invoke(command,args){
        switch(command){
          case 'subscribe_tactical_lan':
            channel=args.events;
            return saved;
          case 'pair_tactical_lan':
            pairAttempts++;
            assert.equal(args.invite,'test-invite');
            saved={sessionId:'test-session'};
            return saved;
          case 'set_tactical_lan_active':
            watch.push(args.active);
            break;
          case 'tactical_lan_local_network_access':
            accessActions.push(args.action);
            if(args.action==='request' && access==='prompt') access='blocked';
            return {status:access};
          case 'get_tactical_lan_snapshot':
            assert.equal(args,undefined);
            refreshCount++;
            return stagedSnapshot??{
              v:1,sessionId:'test-session',player:{name:'Fixture',unitId:'sableye'},
              canMove:true,revision:'A'.repeat(43),encounter:{name:'Amber station',units:[
                {id:'sableye',name:'Sableye',anchor:{q:0,r:0}}
              ]}
            };
          case 'share_tactical_lan_sheet': {
            const submission=JSON.parse(JSON.stringify(args.submission));
            if(submission.operation==='review'){
              reviews.push(submission);
              const review=nextReview;
              nextReview=undefined;
              if(review instanceof Error) throw review;
              return review??{v:1,revision:'a'.repeat(32),sheet:null,receivedAt:null,...(submission.characterId===null?{sheetCount:0}:{})};
            }
            shared.push(submission);
            const response=nextConfirmation;
            nextConfirmation=undefined;
            if(response instanceof Error) throw response;
            return response?.(submission)??{v:1,receivedAt:submission.sheet===null?null:'2026-11-30T12:00:00.000Z',
              ...(submission.commandId?{commandId:submission.commandId,outcome:'applied',revision:'b'.repeat(32)}:{})};
          }
          case 'send_tactical_lan_move':
            moves.push(JSON.parse(JSON.stringify(args.command)));
            break;
          case 'forget_tactical_lan':
            saved=null;
            break;
          default:
            assert.fail('Unexpected command '+command);
        }
      }
    }}},
    state,document,
    trainer:()=>({name:'Fixture Trainer',title:'Scout',level:3,stats:{hp:10,attack:6},details:{currentHp:35,notes:'private'},money:100}),
    trainerDerived:()=>({maxHp:52}),rankValue:()=>4,TRAINER_STAT_KEYS:['hp','attack'],TRAINER_SKILLS:['Perception'],
    setTimeout(callback,delay){
      timers.set(++nextTimer,{callback,delay});
      return nextTimer;
    },
    clearTimeout(id){timers.delete(id);},
    esc(value){return String(value).replaceAll('<','&lt;').replaceAll('>','&gt;');},
    render(){runtime.syncLanEncounter();}
  };
  runInNewContext(source,runtime);
  return {
    runtime,watch,moves,shared,reviews,timers,state,document,accessActions,
    pairAttempts:()=>pairAttempts,
    setSheetReview:value=>{nextReview=value;},setConfirmation:value=>{nextConfirmation=value;},visibilityChanged:()=>listeners.get('visibilitychange')(),setAccess:value=>{access=value;},
    screen:()=>runtime.lanEncounterScreen(),
    count:()=>refreshCount,
    setSnapshot:value=>{stagedSnapshot=value;},
    event:message=>channel.onmessage(typeof message==='string'?{type:message}:message),
    retry(){
      const [id,{callback,delay}]=timers.entries().next().value;
      assert.equal(delay,1000);
      timers.delete(id);
      callback();
    },
    async settle(){await new Promise(resolve=>setImmediate(resolve));}
  };
}

const app=loadScreen(null);
app.runtime.syncLanEncounter();
await app.settle();
assert.match(app.screen(),/Pair with GM/);
await app.runtime.pairLanEncounter({elements:{details:{value:JSON.stringify({origin:'https://127.0.0.1:4444',fingerprint:'fixture',invite:'test-invite'})}}});
assert.match(app.screen(),/points back to this phone/);
assert.equal(app.pairAttempts(),0,'loopback invitation must be rejected before the native request');
await app.runtime.pairLanEncounter({elements:{details:{
  value:JSON.stringify({origin:'https://192.168.17.50:4444',fingerprint:'fixture',invite:'test-invite'})
}}});
await app.settle();
assert.deepEqual(app.watch,[true]);
app.event('SnapshotAvailable');
await app.settle();
assert.equal(app.count(),1);
assert.match(app.screen(),/Amber station/);
assert.match(app.screen(),/>Live · Player Fixture</);
app.event('Offline');
assert.match(app.screen(),/last received snapshot/);
app.retry();
await app.settle();
assert.deepEqual(app.watch,[true,true]);
app.event('SnapshotAvailable');
await app.settle();
assert.equal(app.count(),2);
app.document.hidden=true;
app.runtime.syncLanEncounter();
await app.settle();
assert.deepEqual(app.watch,[true,true,false]);
app.document.hidden=false;
app.runtime.syncLanEncounter();
await app.settle();
app.event('Unauthorized');
assert.match(app.screen(),/revoked/);
assert.equal(app.timers.size,0);
await app.runtime.disconnectLanEncounter();
assert.doesNotMatch(app.screen(),/Amber station/);

const restored=loadScreen({sessionId:'test-session'});
restored.runtime.syncLanEncounter();
await restored.settle();
assert.deepEqual(restored.watch,[true]);
restored.event('SnapshotAvailable');
await restored.settle();
assert.match(restored.screen(),/Amber station/);

assert.match(restored.screen(),/Request Overland move/);
await restored.runtime.requestLanMove({elements:{q:{valueAsNumber:1},r:{valueAsNumber:-1}}});
assert.equal(restored.moves.length,1);
const move=restored.moves[0];
assert.equal(move.sessionId,'test-session');
assert.deepEqual(move.payload,{unitId:'sableye',mode:'Overland',destination:{q:1,r:-1,altitude:0}});
assert.match(restored.screen(),/Awaiting host receipt/);
assert.match(restored.screen(),/Sableye · 0, 0/);
restored.event('Offline');
restored.retry();
await restored.settle();
restored.event('SnapshotAvailable');
await restored.settle();
assert.deepEqual(restored.moves,[move,move]);
restored.event({v:1,type:'MoveQueued',commandId:move.commandId});
assert.match(restored.screen(),/Waiting for the GM/);
assert.doesNotMatch(restored.screen(),/Request Overland move/);
restored.event({v:1,type:'Ack',commandId:move.commandId,outcome:'accepted',revision:'B'.repeat(43)});
await restored.settle();
assert.match(restored.screen(),/Move approved/);

console.log('Android LAN view: restore, reconnect, revocation and idempotent MoveIntent UI passed.');


const permission=loadScreen({sessionId:'test-session'},'prompt');
permission.runtime.syncLanEncounter();
await permission.settle();
assert.deepEqual(permission.accessActions,['check']);
assert.deepEqual(permission.watch,[]);
assert.match(permission.screen(),/Allow local network access/);
await permission.runtime.refreshLanAccess('request');
assert.deepEqual(permission.accessActions,['check','request']);
assert.match(permission.screen(),/Open Android app settings/);
assert.doesNotMatch(permission.screen(),/Pair with GM/);
assert.equal(permission.count(),0);
await permission.runtime.refreshLanAccess('settings');
permission.setAccess('allowed');
permission.visibilityChanged();
await permission.settle();
assert.deepEqual(permission.watch,[true]);
permission.event('SnapshotAvailable');
await permission.settle();
assert.match(permission.screen(),/Amber station/);
permission.setAccess('blocked');
permission.event('Offline');
await permission.settle();
assert.equal(permission.timers.size,0);
assert.match(permission.screen(),/LAN access paused/);
assert.doesNotMatch(permission.screen(),/Request Overland move/);
permission.setAccess('allowed');
permission.visibilityChanged();
await permission.settle();
assert.equal(permission.watch.at(-1),true);
assert.match(permission.screen(),/Amber station/);

console.log('Android LAN permission: explicit prompt, denial, settings, resume and revocation without reconnect passed.');


assert.deepEqual(restored.shared,[]);
assert.match(restored.screen(),/Share Trainer sheet with the GM/);
await restored.runtime.sendLanTrainerSheet(false);
assert.deepEqual(restored.shared,[]);
assert.deepEqual(restored.reviews,[{v:1,operation:'review'}]);
assert.match(restored.screen(),/This is the first shared copy/);
await restored.runtime.confirmLanSheetReview();
const {commandId:firstId,expectedRevision:firstRevision,...firstDraft}=restored.shared[0];
assert.match(firstId,/^[0-9a-f]{32}$/);
assert.equal(firstRevision,'a'.repeat(32));
assert.deepEqual(firstDraft,{v:1,sheet:{
  kind:'trainer',name:'Fixture Trainer',title:'Scout',level:3,stats:{hp:10,attack:6},
  skills:[{name:'Perception',rank:4}],currentHp:35,maxHp:52
}});
assert.match(restored.screen(),/Trainer sheet shared with the GM/);
await restored.runtime.sendLanTrainerSheet(true);
assert.equal(restored.shared.length,1);
await restored.runtime.confirmLanSheetReview();
assert.equal(restored.shared[1].sheet,null);
restored.event('Offline');
await restored.runtime.sendLanTrainerSheet(false);
assert.equal(restored.shared.length,2);
console.log('Android Trainer share view: confirmation, exact fields, withdrawal and offline action guard passed.');


const pokemonPartner=loadScreen({sessionId:'test-session'});
pokemonPartner.state.pokemon=[{
  id:'legacy-id',name:'Scout',species:'Sableye',types:['dark','ghost'],level:30,hp:35,maxHp:56,
  details:{finalStats:{hp:10,special_attack:18},notes:'private'}
}];
pokemonPartner.runtime.syncLanEncounter();
await pokemonPartner.settle();
pokemonPartner.event('SnapshotAvailable');
await pokemonPartner.settle();
await pokemonPartner.runtime.sendLanPokemonSheet('share');
assert.deepEqual(pokemonPartner.shared,[]);
pokemonPartner.runtime.selectLanSharePokemon('legacy-id');
assert.match(pokemonPartner.screen(),/Sp. Attack · 18/);
assert.match(pokemonPartner.screen(),/Defense · —/);
await pokemonPartner.runtime.sendLanPokemonSheet('share');
assert.deepEqual(pokemonPartner.shared,[]);
await pokemonPartner.runtime.confirmLanSheetReview();
const firstPokemon=pokemonPartner.shared[0];
assert.equal(firstPokemon.characterId,'["profile-fixture","legacy-id"]');
assert.deepEqual(firstPokemon.sheet,{
  kind:'pokemon',name:'Scout',species:'Sableye',level:30,types:['dark','ghost'],
  stats:{hp:10,attack:null,defense:null,spAttack:18,spDefense:null,speed:null},currentHp:35,maxHp:56
});
await pokemonPartner.runtime.sendLanPokemonSheet('withdraw');
await pokemonPartner.runtime.confirmLanSheetReview();
assert.equal(pokemonPartner.shared[1].characterId,firstPokemon.characterId);
assert.equal(pokemonPartner.shared[1].sheet,null);
pokemonPartner.state.pokemon=[];
pokemonPartner.setSheetReview({v:1,revision:'b'.repeat(32),sheet:null,receivedAt:null,sheetCount:3});
await pokemonPartner.runtime.sendLanPokemonSheet('clear');
assert.match(pokemonPartner.screen(),/Shared Pokémon copies to withdraw · 3/);
await pokemonPartner.runtime.confirmLanSheetReview();
assert.equal(pokemonPartner.shared[2].characterId,null);
assert.equal(pokemonPartner.shared[2].sheet,null);
console.log('Android Pokémon share view: explicit selection, permanent stats, legacy nulls and withdrawal passed.');



const reconciliation=loadScreen({sessionId:'test-session'});
reconciliation.runtime.syncLanEncounter();
await reconciliation.settle();
reconciliation.event('SnapshotAvailable');
await reconciliation.settle();
const previous={...firstDraft.sheet,title:'Ranger',currentHp:37,maxHp:43,stats:{hp:10,attack:13}};
const original={v:1,revision:'e'.repeat(32),receivedAt:'2026-11-30T12:00:00.000Z',sheet:previous};
reconciliation.setSheetReview(original);
await reconciliation.runtime.sendLanTrainerSheet(false);
assert.match(reconciliation.screen(),/Keep shared · Ranger/);
assert.match(reconciliation.screen(),/Keep shared · 37 \/ 43/);
reconciliation.runtime.selectLanSharedSheetValue('health',true);
reconciliation.runtime.selectLanSharedSheetValue('attack',true);
const latest={...original,revision:'f'.repeat(32),sheet:{...previous,title:'Ace',currentHp:5}};
reconciliation.setConfirmation(submission=>({v:1,commandId:submission.commandId,outcome:'conflict',current:latest}));
await reconciliation.runtime.confirmLanSheetReview();
const sent=reconciliation.shared[0];
assert.equal(sent.sheet.title,'Scout');
assert.equal(sent.sheet.maxHp,43);
assert.equal(sent.sheet.currentHp,37);
assert.equal(sent.sheet.stats.attack,13);
assert.match(reconciliation.screen(),/shared copy changed while you were reviewing/);
assert.match(reconciliation.screen(),/Keep shared · Ace/);
assert.match(reconciliation.screen(),/Keep shared · 5 \/ 43/);
reconciliation.runtime.selectLanSharedSheetValue('title',true);
reconciliation.setConfirmation(new Error('Socket disconnected after the host applied the sheet'));
await reconciliation.runtime.confirmLanSheetReview();
assert.match(reconciliation.screen(),/Retry confirmation/);
await reconciliation.runtime.confirmLanSheetReview();
assert.deepEqual(reconciliation.shared[1],reconciliation.shared[2]);
assert.notEqual(reconciliation.shared[2].commandId,sent.commandId);
assert.equal(reconciliation.shared[2].expectedRevision,latest.revision);
assert.equal(reconciliation.shared[2].sheet.title,'Ace');
assert.equal(reconciliation.shared[2].sheet.currentHp,35);
assert.equal(reconciliation.shared[2].sheet.stats.attack,6);
assert.match(reconciliation.screen(),/Trainer sheet shared with the GM/);
reconciliation.setSheetReview(original);
await reconciliation.runtime.sendLanTrainerSheet(false);
reconciliation.state.activeProfileId='different-profile';
await reconciliation.runtime.confirmLanSheetReview();
assert.equal(reconciliation.shared.length,3);
reconciliation.state.activeProfileId='profile-fixture';
reconciliation.runtime.cancelLanSheetReview();
assert.doesNotMatch(reconciliation.screen(),/Confirm shared copy/);
reconciliation.setSheetReview(new Error('Tactical LAN host returned HTTP 404.'));
await reconciliation.runtime.sendLanTrainerSheet(false);
assert.match(reconciliation.screen(),/This host supports direct sharing/);
assert.equal(reconciliation.shared.length,3);
await reconciliation.runtime.confirmLanSheetReview();
assert.deepEqual(reconciliation.shared[3],firstDraft);
console.log('Android reconciliation: field choices, concurrent revision, same receipt retry, profile guard and legacy confirmation passed.');

const incremental=loadScreen({sessionId:'test-session'});
const base={
  v:1,sessionId:'test-session',player:{name:'Fixture',unitId:'sableye'},
  canMove:true,revision:'A'.repeat(43),viewDigest:'D'.repeat(43),
  encounter:{id:'table',name:'Amber station',units:[{id:'sableye',name:'Sableye',anchor:{q:0,r:0}}],combat:null}
};
incremental.setSnapshot(base);
incremental.runtime.syncLanEncounter();
await incremental.settle();
incremental.event('SnapshotAvailable');
await incremental.settle();
assert.equal(incremental.count(),1);
const combat={
  round:1,turnIndex:0,order:[{unitId:'sableye',speed:8}],positions:{sableye:{q:1,r:0}},events:[]
};
const ack={v:1,type:'Ack',commandId:'move-fixture',outcome:'accepted',revision:'B'.repeat(43)};
incremental.event(ack);
const step={
  v:1,type:'ViewDelta',sessionId:'test-session',sequence:1,baseView:base.viewDigest,view:'E'.repeat(43),
  revision:ack.revision,changes:{combat,canMove:false,lastMove:{destination:{q:1,r:0,altitude:0},reply:ack}}
};
incremental.event(step);
await incremental.settle();
assert.equal(incremental.count(),1,'ACK and matching delta should not fetch a snapshot');
assert.match(incremental.screen(),/Sableye · 1, 0/);
assert.match(incremental.screen(),/Move approved/);
assert.doesNotMatch(incremental.screen(),/Request Overland move/);
incremental.event({...step,sequence:2,baseView:step.view,view:'F'.repeat(43),changes:{units:[],combat:null}});
assert.doesNotMatch(incremental.screen(),/Visible units/);
assert.equal(incremental.count(),1);

const rebase={...base,viewDigest:'G'.repeat(43),encounter:{...base.encounter,combat:{...combat,round:2}}};
incremental.setSnapshot(rebase);
incremental.event({...step,sequence:4,baseView:'F'.repeat(43),view:'H'.repeat(43),changes:{canMove:true}});
await incremental.settle();
assert.equal(incremental.count(),2,'a gap should recover from a full snapshot even if the digest matches');
assert.match(incremental.screen(),/Round 2/);
incremental.event({...step,sequence:6,baseView:rebase.viewDigest,view:'I'.repeat(43),changes:{canMove:false}});
assert.equal(incremental.count(),2,'fresh snapshot accepts the next matching sequence');
incremental.event({...step,sequence:7,baseView:'F'.repeat(43),view:'J'.repeat(43),changes:{canMove:true}});
await incremental.settle();
assert.equal(incremental.count(),3,'incorrect base must fetch a fresh snapshot');
incremental.event({...step,sequence:8,baseView:rebase.viewDigest,changes:{privateHp:10}});
await incremental.settle();
assert.equal(incremental.count(),4,'unsupported properties must be discarded and recovered');

incremental.event('SnapshotAvailable');
incremental.event({...step,sequence:9,baseView:rebase.viewDigest,view:'K'.repeat(43),changes:{canMove:false}});
await incremental.settle();
assert.equal(incremental.count(),6,'a delta racing an HTTPS refresh should schedule a second refresh');
console.log('Android LAN deltas: matching, private ACK, conceal, sequence gap, bad base, malformed changes and refresh race passed.');
