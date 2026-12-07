import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInThisContext} from 'node:vm';

const bundle = readFileSync(new URL('../www/mobile-data.js', import.meta.url), 'utf8');
const storeKey = 'ptu-companion-android-store-v1';
const memory = new Map();
const preferenceKey = id => 'ptu-mobile-shell-v1:' + id;
const ruleset = 'all-provided-material';
const packId = 'stage2-test-pack';
const itemId = 'stage2-test-compass';
const nativePack = {
  manifest: {id: packId, name: 'Kit de continuidade', version: '1.0.0', priority: 999, kind: 'custom'},
  archiveFilename: 'stage2-fixture.ptucp',
  enabledRulesets: [ruleset],
  counts: {items: 1},
  definitions: {items: [{id: itemId, name: 'Bússola de teste', category: 'Accessory',
    price: 1, trainer_usable: true, equipment_slots: ['accessory']}]}
};

globalThis.window = globalThis;
globalThis.location = {href: 'https://app.local/index.html'};
globalThis.localStorage = {
  getItem: key => memory.get(key) ?? null,
  setItem: (key, value) => memory.set(key, String(value))
};
let packReads = 0;
globalThis.__TAURI__ = {core: {invoke: async command => {
  assert.equal(command, 'load_content_packs');
  packReads++;
  return [structuredClone(nativePack)];
}}};

async function openRuntime(phase) {
  runInThisContext(bundle);
  const api = await import('../www/mobile-api.mjs?' + phase);
  await api.installMobileApi();
  return async (path, {method = 'GET', body} = {}) => {
    const response = await api.mobileFetch(path, {method, body});
    const result = await response.json();
    assert.ok(response.ok, method + ' ' + path + ' ' + JSON.stringify(result));
    return result;
  };
}

const firstRun = await openRuntime('stage2-setup');
const {state: demo} = await firstRun('/api/state');
assert.ok(demo.pokemon.length >= 2, 'The bundled fixture needs two Pokémon');
const fixture = ['stage2-lia', 'stage2-caio'].map((id, index) => {
  const state = structuredClone(demo);
  const rosterId = id + '-team';
  const [active, stored] = state.pokemon.slice(0, 2);
  Object.assign(active, {id: id + '-active', storage: false, rosterIds: [rosterId], hp: 5 + index, exp: 12 + index});
  Object.assign(stored, {id: id + '-stored', storage: true, rosterIds: []});
  Object.assign(state, {activeProfileId: id, pokemon: [active, stored], selectedPokemonId: active.id,
    rosters: [{id: rosterId, name: 'Equipe de teste', maxMembers: 6, active: true}],
    selectedRosterId: rosterId});
  Object.assign(state.trainer, {id, name: index ? 'Caio Teste' : 'Lia Teste', exp: 23 + index});
  state.inventory.push({id: itemId, name: 'Bússola de teste', qty: index + 1, equipSlot: 'accessory'});
  state.trainer.equipment = {...state.trainer.equipment, accessory: {
    id: itemId, inventoryItemId: itemId, name: 'Bússola de teste', equippedSlot: 'accessory'
  }};
  return state;
});

for (const state of fixture) await firstRun('/api/state', {method: 'PUT', body: {state}});
const storedFixture = JSON.parse(memory.get(storeKey));
const ids = fixture.map(state => state.activeProfileId);
storedFixture.states = Object.fromEntries(ids.map(id => [id, storedFixture.states[id]]));
storedFixture.revisions = Object.fromEntries(fixture.map((state, index) => [ids[index], [{
  id: index + 1, created_at: '2026-12-05T12:00:00.000Z', state
}]]));
memory.set(storeKey, JSON.stringify(storedFixture));
memory.set(preferenceKey(ids[0]), JSON.stringify({shortcuts: ['trainer', 'library'], reduceMotion: true}));
memory.set(preferenceKey(ids[1]), JSON.stringify({shortcuts: [], reduceMotion: false}));

// Capture what the current Android API exposes from exactly these stored bytes.
const preferencesBefore = ids.map(id => memory.get(preferenceKey(id)));
const capture = async api => {
  const profiles = await api('/api/profiles');
  const profilesInOrder = profiles.profiles.map(({id}) => id).sort();
  assert.deepEqual(profilesInOrder, [...ids].sort());
  const snapshots = [];
  for (const id of ids) {
    await api('/api/profiles/active', {method: 'PUT', body: {id}});
    snapshots.push({state: (await api('/api/state')).state, revisions: await api('/api/revisions')});
  }
  const pack = (await api('/api/content-packs')).packs.find(pack => pack.id === packId);
  assert.ok(pack?.enabled);
  assert.equal(pack.version, nativePack.manifest.version);
  const definition = await api('/api/definitions/items/' + itemId);
  return {snapshots, pack, definition};
};

const before = await capture(await openRuntime('stage2-baseline'));
const lastStoredBytes = memory.get(storeKey);
const after = await capture(await openRuntime('stage2-reopen'));
assert.deepEqual(after, before, 'Reopening changed profile data or its resolved dependency');
assert.equal(memory.get(storeKey), lastStoredBytes);
assert.deepEqual(ids.map(id => memory.get(preferenceKey(id))), preferencesBefore);
assert.equal(packReads, 3);

const edit = await openRuntime('stage2-edit');
await edit('/api/profiles/active', {method: 'PUT', body: {id: ids[0]}});
const {state} = await edit('/api/state');
state.pokemon[0].hp--;
state.inventory.find(item => item.id === itemId).qty++;
await edit('/api/state', {method: 'PUT', body: {state}});

const reopened = await openRuntime('stage2-edit-reopen');
const saved = (await reopened('/api/state')).state;
assert.equal(saved.activeProfileId, ids[0]);
assert.equal(saved.pokemon[0].hp, state.pokemon[0].hp);
assert.equal(saved.inventory.find(item => item.id === itemId).qty, state.inventory.find(item => item.id === itemId).qty);
await reopened('/api/profiles/active', {method: 'PUT', body: {id: ids[1]}});
assert.deepEqual((await reopened('/api/state')).state, before.snapshots[1].state);
console.log('Continuidade Android: dois perfis, revisões, preferências, pack resolvido e edição após reabertura passaram com armazenamento simulado.');
