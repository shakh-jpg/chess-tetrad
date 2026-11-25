// Where «Играть» gets its server: the Supabase cloud (normal use) or a test backend (end-to-end tests
// inject window.__tetradPlayTest = { rpc(fn, args), bus, listStudents() }; the test runner answers
// rpc() with the real SQL of the migration on PGlite and relays the channel messages).
import { createSupabaseChannel, createBusChannel } from './transport.js';

// The cloud has not been updated yet (migration 20261126000001 not run): the functions are missing.
export function playMissing(e) {
  var t = String((e && (e.message || e.code)) || e || '');
  return /my_play|play_get|play_challenge|play_start_hall|play_move|PGRST202|42883|schema cache|Could not find the function/i.test(t);
}

function unwrap(res) {
  if (res && res.error) { var e = new Error(res.error.message || String(res.error)); e.code = res.error.code; throw e; }
  return res ? res.data : null;
}

// cloud: { ready() -> Promise<{api, client}> } (ui/account.js)
export function cloudPlayBackend(cloud) {
  var client = null;
  async function ready() { var r = await cloud.ready(); client = r.client; return r; }
  return {
    kind: 'cloud',
    rpc: async function (fn, args) { var r = await ready(); return unwrap(await r.client.rpc(fn, args || {})); },
    listStudents: async function () { return (await ready()).api.listStudents(); },
    prepare: ready,
    channel: function (topic) { return createSupabaseChannel(client, topic); }
  };
}

export function testPlayBackend(t) {
  return {
    kind: 'test',
    rpc: function (fn, args) { return Promise.resolve(t.rpc(fn, args || {})); },
    listStudents: function () { return Promise.resolve(t.listStudents ? t.listStudents() : (t.students || [])); },
    prepare: function () { return Promise.resolve(); },
    channel: function (topic) { return createBusChannel(t.bus, topic); }
  };
}
