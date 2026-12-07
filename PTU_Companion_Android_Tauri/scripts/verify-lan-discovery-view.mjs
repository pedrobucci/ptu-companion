import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';

const source=await readFile(new URL('../www/tactical-lan-discovery.js',import.meta.url),'utf8');
const calls=[];
let visible=true,pairArgs,reply;
const good={sessionId:'00112233-4455-6677-8899-aabbccddeeff',origin:'https://192.168.4.10:47821'};
const encounter={access:'allowed',connection:null,busy:false,live:false,watching:false,retry:null,draft:''};
const window={__TAURI__:{core:{async invoke(command,args){
  calls.push([command,args]);
  switch(command){
    case 'tactical_lan_wifi_status':
      return {selected:'',networks:[{id:'10',address:'192.168.4.19'},{id:'20',address:'10.0.0.2'}]};
    case 'select_tactical_lan_wifi':
      return {selected:args.id,networks:[{id:args.id,address:'192.168.4.19'}]};
    case 'discover_tactical_lan_tables':
      return new Promise(resolve=>{reply=resolve;});
    case 'stop_tactical_lan_discovery': return null;
    default: assert.fail('Unexpected command '+command);
  }
}}}};
const runtime=createContext({
  window,lanEncounter:encounter,lanScreenVisible:()=>visible,redrawLanEncounter(){},
  clearTimeout(){},esc:value=>String(value).replaceAll('<','&lt;').replaceAll('>','&gt;'),
  pairLanEncounter(form){pairArgs=JSON.parse(form.elements.details.value);}
});
runInContext(source,runtime);
await runtime.openLanDiscovery();
assert.match(window.lanDiscoveryPanel(),/Wi-Fi · 192\.168\.4\.19/);
encounter.access='blocked';
await runtime.findLanTables();
assert.equal(calls.at(-1)[0],'tactical_lan_wifi_status');
encounter.access='allowed';
const search=runtime.findLanTables();
reply({tables:[
  good,{...good,sessionId:'untrusted-markup'},{...good,origin:'https://1.2.3.4:80'},
  {...good,origin:'https://192.168.4.300:47821'},{...good,origin:'https://192.168.4.5:65536'}
]});
await search;
assert.equal(runInContext('lanDiscovery.tables.length',runtime),1);
assert.equal(pairArgs,undefined);
runtime.useDiscoveredLanHost(good.sessionId);
const markup=window.lanDiscoveryPanel();
assert.match(markup,/Certificate fingerprint/);
assert.match(markup,/One-use invitation/);
assert.equal(pairArgs,undefined);
runtime.pairDiscoveredLanHost({elements:{fingerprint:{value:'  00:11  '},invite:{value:' token '}}});
assert.deepEqual(pairArgs,{origin:good.origin,fingerprint:'00:11',invite:'token'});
const interrupted=runtime.findLanTables();
visible=false;
window.lanDiscoveryVisibility();
reply({tables:[good]});
await interrupted;
assert.equal(calls.at(-1)[0],'stop_tactical_lan_discovery');
assert.equal(runInContext('lanDiscovery.tables.length',runtime),0);
encounter.live=encounter.watching=true;
await runtime.chooseLanWifi('10');
assert.equal(encounter.live,false);
assert.equal(encounter.watching,false);
assert.match(window.lanDiscoveryPanel(),/value="10"\s+selected/);
console.log('Android LAN discovery: Wi-Fi selection, private endpoints, invitation confirmation and lifecycle cancellation passed.');
