// The channel of one game: play:<game id>. Same shape for Supabase Realtime and for the test bus:
//   open({ meta, onMsg(evt, payload), onPresence(list), onStatus(status) }), send(evt, payload), close()
// status: 'connecting' | 'online' | 'offline' | 'denied'; 'online' is reported again after every
// reconnection, so the game can be read from the server again (moves missed while offline).

/**
 * Supabase Realtime: a PRIVATE channel. Who may join, read and send is decided by the policies on
 * realtime.messages (play_topic_ok in migration 20261126000001); the app cannot widen it.
 */
export function createSupabaseChannel(client, topic) {
  var ch = null, h = null, closed = false, denied = false;
  function presenceList() {
    var st = ch ? ch.presenceState() : {}, out = [];
    Object.keys(st).forEach(function (k) { (st[k] || []).forEach(function (m) { out.push(m); }); });
    return out;
  }
  return {
    open: async function (o) {
      h = o;
      try { if (client.realtime && client.realtime.setAuth) await client.realtime.setAuth(); } catch (e) { /* set by supabase-js anyway */ }
      ch = client.channel(topic, { config: { private: true, broadcast: { self: false, ack: false }, presence: { key: (o.meta && o.meta.k) || '' } } });
      ch.on('broadcast', { event: '*' }, function (m) { if (!closed) h.onMsg(m.event, m.payload); });
      ch.on('presence', { event: 'sync' }, function () { if (!closed && h.onPresence) h.onPresence(presenceList()); });
      h.onStatus('connecting');
      ch.subscribe(function (s, err) {
        if (closed) return;
        if (err && /unauthori[sz]ed|denied|policy|permission/i.test(String(err.message || err))) denied = true;
        if (s === 'SUBSCRIBED') { if (o.meta && o.meta.track !== false) ch.track(o.meta).catch(function () {}); h.onStatus('online'); }
        else if (denied) h.onStatus('denied');
        else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') h.onStatus('offline');
      });
    },
    send: function (evt, payload) { if (ch && !closed) ch.send({ type: 'broadcast', event: evt, payload: payload }).catch(function () {}); },
    close: function () {
      closed = true;
      if (ch) { try { client.removeChannel(ch); } catch (e) { /* already gone */ } }
      ch = null;
    }
  };
}

/**
 * Channel over a message bus { post(msg), subscribe(cb) -> unsubscribe } (unit tests: createPlayBus;
 * end-to-end tests: the test runner relays messages between browsers and checks the topic rules).
 * Presence is emulated with join / here / leave messages.
 */
export function createBusChannel(bus, topic) {
  var h = null, me = null, closed = false, unsub = null, peers = {};
  function presence() { if (h.onPresence) h.onPresence(Object.keys(peers).map(function (k) { return peers[k]; }).concat(me.meta ? [me.meta] : [])); }
  function onMsg(msg) {
    if (closed || !msg || msg.topic !== topic || msg.from === me.id) return;
    if (msg.kind === 'presence') {
      if (msg.op === 'leave') delete peers[msg.from]; else if (msg.meta) peers[msg.from] = msg.meta;
      if (msg.op === 'join' && me.meta) bus.post({ topic: topic, kind: 'presence', op: 'here', from: me.id, meta: me.meta });
      presence();
      return;
    }
    h.onMsg(msg.evt, msg.payload);
  }
  // a watcher (meta without tracking) only listens: it sends no presence, like an untracked Realtime channel
  function join() { if (me.meta) bus.post({ topic: topic, kind: 'presence', op: 'join', from: me.id, meta: me.meta }); }
  return {
    open: async function (o) {
      h = o; me = { id: Math.random().toString(36).slice(2), meta: o.meta && o.meta.track !== false ? o.meta : null };
      h.onStatus('connecting');
      unsub = bus.subscribe(onMsg, topic);
      join();
      h.onStatus('online');
      presence();
    },
    send: function (evt, payload) { if (!closed) bus.post({ topic: topic, evt: evt, payload: JSON.parse(JSON.stringify(payload || {})), from: me.id }); },
    // tests: a network break and a reconnection
    drop: function () { if (unsub) unsub(); unsub = null; h.onStatus('offline'); },
    restore: function () { unsub = bus.subscribe(onMsg, topic); join(); h.onStatus('online'); },
    close: function () {
      if (closed) return;
      if (me && me.meta) bus.post({ topic: topic, kind: 'presence', op: 'leave', from: me.id });
      closed = true;
      if (unsub) unsub();
    }
  };
}

/** In-memory bus for several channels in one process (unit tests). */
export function createPlayBus() {
  var subs = [];
  return {
    post: function (msg) { subs.slice().forEach(function (cb) { cb(msg); }); },
    subscribe: function (cb) { subs.push(cb); return function () { subs = subs.filter(function (x) { return x !== cb; }); }; }
  };
}
