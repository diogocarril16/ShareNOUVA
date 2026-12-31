'use strict';
/* Transferências a decorrer: quem, o quê, quanto falta e a que velocidade. Fica só em memória. */
const LINGER_MS = 4000;   // um upload vai aos bocados: não desaparece da lista entre dois pedidos

function createTransfers() {
  const tasks = new Map();
  let seq = 0;

  /** `key` junta os vários pedidos do mesmo upload numa só linha. */
  function begin(ctx, { kind, name, total, offset = 0, key, username }) {
    const s = ctx.req.socket, base = s.bytesWritten;
    const k = key || `d${++seq}`;
    let t = tasks.get(k);
    if (!t) tasks.set(k, t = { id: ++seq, kind, name, startedAt: Date.now(), speed: 0, at: Date.now(), last: offset });
    Object.assign(t, { total, username: username || ctx.user?.username, ip: ctx.ip, session: ctx.session?.id ?? null, endedAt: 0 });
    let up = 0;
    const read = kind === 'upload' ? () => offset + up : () => offset + s.bytesWritten - base;
    t.read = read; t.done = read();
    ctx.res.once('close', () => {
      if (t.read !== read) return;   // outro pedido já continuou este upload
      t.done = read(); t.read = null; t.endedAt = Date.now();
      if (kind !== 'upload' || t.done >= total) tasks.delete(k);
    });
    return { add: (n) => { up += n; } };
  }

  setInterval(() => {
    const now = Date.now();
    for (const [k, t] of tasks) {
      if (t.read) t.done = t.read();
      else if (now - t.endedAt > LINGER_MS) { tasks.delete(k); continue; }
      const secs = (now - t.at) / 1000;
      if (secs <= 0) continue;
      const v = Math.max(0, t.done - t.last) / secs;
      t.speed = t.speed ? t.speed * 0.6 + v * 0.4 : v;
      t.at = now; t.last = t.done;
    }
  }, 1000).unref();

  const list = () => [...tasks.values()].map((t) => ({
    id: t.id, kind: t.kind, name: t.name, username: t.username, ip: t.ip, startedAt: t.startedAt,
    total: t.total, done: Math.min(t.total, t.read ? t.read() : t.done), speed: Math.round(t.speed),
  }));
  const countFor = (session) => [...tasks.values()].filter((t) => t.session === session).length;
  return { begin, list, countFor };
}

module.exports = { createTransfers };
