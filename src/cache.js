/* Finds where a prompt stops matching the one before it, and what that costs. No page code. */
(function (root) {
  'use strict';
  const LAYERS = ['tools', 'instructions', 'messages'];
  const MIN5 = 300000, HOUR = 3600000;
  // Read from Anthropic's prompt caching page on December 24, 2026. Prices are dollars per million input tokens.
  const PRICES = {
    'claude-fable-5-2': { base: 8, read: 0.2 }, 'claude-opus-5-6': { base: 4, read: 0.2 }, 'claude-sonnet-5-6': { base: 2, read: 0.1 }, 'claude-haiku-5-5': { base: 0.1, read: 0.01 },
  };
  const priceOf = (model, table = PRICES) => table[model] || table[Object.keys(table).find((k) => String(model).startsWith(k))] || null;
  const MINIMUM = 512, LOOKBACK = 20;

  const count = (s) => Math.ceil(s.length / 3.8); // a rough token count, scaled to the bill when the log has usage
  const textOf = (c) => (typeof c === 'string' ? c : JSON.stringify(c));

  // One request becomes an ordered list of blocks, in the order the model reads them.
  function blocks(q) {
    const out = [], put = (layer, label, text, mark) => out.push({ layer, label, text, mark: mark ? (mark.ttl === '1h' ? HOUR : MIN5) : 0, tokens: count(text) });
    const strip = (o) => { if (!o || typeof o !== 'object' || Array.isArray(o)) return o; const { cache_control, ...rest } = o; return rest; };
    for (const t of q.tools || []) put('tools', (t.function && t.function.name) || t.name || 'tool', JSON.stringify(strip(t)), t.cache_control);
    const parts = (c) => (Array.isArray(c) ? c : c === undefined || c === null ? [] : [{ type: 'text', text: c }]);
    const add = (layer, label, list) => list.forEach((b) => put(layer, label, b.type === 'text' ? b.text : JSON.stringify(strip(b)), b.cache_control));
    add('instructions', 'instructions', parts(q.system));
    (q.messages || []).forEach((m, i) => add(m.role === 'system' || m.role === 'developer' ? 'instructions' : 'messages', m.role === 'system' || m.role === 'developer' ? 'instructions' : `message ${i + 1}, ${m.role}`, parts(m.content)));
    if (q.cache_control && out.length) out[out.length - 1].mark = q.cache_control.ttl === '1h' ? HOUR : MIN5;
    return out;
  }

  function parse(text) {
    const s = text.trim(); let rows;
    if (s[0] === '[') rows = JSON.parse(s);
    else rows = s.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => { try { return JSON.parse(l); } catch { throw new Error(`Line ${i + 1} is not valid JSON.`); } });
    const out = rows.map((r, i) => {
      const q = r.request || r.body || r.params || r, usage = r.usage || (r.response && r.response.usage) || null;
      const t = r.time || r.timestamp || r.created_at || null, ms = t === null ? null : typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : Date.parse(t);
      if (!q.messages && !q.system && !q.tools) throw new Error(`Request ${i + 1} has no messages, system or tools.`);
      return { i, app: r.app || r.service || (q.metadata && q.metadata.app) || '', q, time: ms, usage };
    });
    // Without a name, requests that share a model and the shape of their instructions are treated as one app.
    for (const r of out) if (!r.app) r.app = `${r.q.model || 'model'}: ${(blocks(r.q).find((b) => b.layer === 'instructions') || { text: 'no instructions' }).text.replace(/[\d:-]+/g, '').trim().slice(0, 40)}`;
    return out;
  }

  const VOLATILE = [
    ['time', /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?|\b\d{1,2}:\d{2}(?::\d{2})?\s?(?:AM|PM|UTC)?\b/gi],
    ['id', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?:req|sess|session|trace|run|conv|user|usr)[_-][A-Za-z0-9]{6,}\b/gi],
    ['date', /\b\d{4}-\d{2}-\d{2}\b/g],
    ['number', /\b\d+(?:\.\d+)?\b/g],
  ];
  const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);
  const canon = (s) => { try { return JSON.stringify(stable(JSON.parse(s))); } catch { return s; } };

  const firstDiff = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };

  // Which kind of changing text sits where two versions of a block first differ.
  function volatileAt(a, b) {
    const at = firstDiff(a, b);
    for (const [kind, re] of VOLATILE) for (const m of b.matchAll(re)) if (m.index <= at && m.index + m[0].length >= at) {
      const same = a.replace(re, '') === b.replace(re, ''); return { kind, text: m[0], at: m.index, only: same };
    }
    return null;
  }

  const CAUSES = {
    first: ['First call', 'Nothing was saved yet.'], ok: ['Match', 'Only new messages were added.'],
    model: ['The model changed', 'A saved prompt belongs to one model.'],
    order: ['The tools changed order', 'Same tools in a different order. Sort them by name before sending.'],
    keys: ['The same tool was written differently', 'Same content with its fields in a different order. Sort the keys when writing JSON.'],
    tools: ['The list of tools changed', 'Tools are read first, so one added or removed tool resets everything. Send the same list every time.'],
    time: ['A clock in the instructions', 'The time changes on every call. Move it to the newest message.'],
    id: ['An ID in the instructions', 'The ID changes on every call. Move it to the newest message.'],
    date: ['A date in the instructions', 'This breaks once a day. Move it to the newest message if calls run past midnight.'],
    number: ['A changing number in the instructions', 'Move the number to the newest message.'],
    words: ['The instructions changed', 'Part of the text is different. Put the part that varies last.'],
    history: ['An old message was rewritten', 'Editing or trimming history resets everything after it. Add to the end instead.'],
    marker: ['Saving was never asked for', 'Nothing marks where to save. Add cache_control to the last fixed block.'],
    short: ['Too short to save', `The fixed part is under ${MINIMUM} tokens.`],
    expired: ['The saved copy ran out', 'More than five minutes passed. Ask for the one-hour copy.'],
  };

  function compare(prev, now) {
    const a = prev.blocks, b = now.blocks;
    if (prev.q.model !== now.q.model) return { cause: 'model', at: 0 };
    let i = 0; while (i < a.length && i < b.length && a[i].text === b[i].text && a[i].layer === b[i].layer) i++;
    if (i >= a.length) return { cause: 'ok', at: i };
    // A new final turn that replaces the old one is normal for single-shot calls.
    if (i >= b.length) return { cause: 'history', at: i, was: a[i].text, is: '' };
    const x = a[i], y = b[i], out = (cause, more) => ({ cause, at: i, was: x.text, is: y.text, char: firstDiff(x.text, y.text), ...more });
    if (x.layer === 'tools' || y.layer === 'tools') {
      const ta = a.filter((k) => k.layer === 'tools'), tb = b.filter((k) => k.layer === 'tools'), names = (l) => l.map((k) => k.label).sort().join();
      if (names(ta) !== names(tb)) return out('tools', { added: tb.filter((k) => !ta.some((j) => j.label === k.label)).map((k) => k.label), removed: ta.filter((k) => !tb.some((j) => j.label === k.label)).map((k) => k.label) });
      if (x.label !== y.label) return out('order');
      return out(canon(x.text) === canon(y.text) ? 'keys' : 'tools', { added: [], removed: [] });
    }
    if (x.layer === 'instructions') { const v = volatileAt(x.text, y.text); return out(v ? v.kind : 'words', { v }); }
    const firstTurn = b.findIndex((k) => k.layer === 'messages');
    return i === firstTurn ? { cause: 'ok', at: i } : out('history');
  }

  const hash = (h, s) => { for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

  /* Replays the log against the published rules: tools, then instructions, then messages; an exact match up to a marker;
     twenty blocks of look-back; five minutes or an hour of life, renewed on use. */
  function replay(list, prices) {
    const saved = new Map(); let clock = 0;
    return list.map((r) => {
      const t = r.time ?? (clock += 1000); clock = t;
      const p = priceOf(r.q.model, prices) || { base: 0, read: 0 };
      let h = hash(2166136261, r.q.model || ''), sum = 0; const at = r.blocks.map((b) => { h = hash(h, `${b.layer}\u0000${b.text}`); sum += b.tokens; return { h: `${h}:${sum}`, sum }; });
      const marks = r.blocks.map((b, i) => (b.mark ? i : -1)).filter((i) => i >= 0).slice(-4);
      let hit = -1, expired = false;
      for (const m of marks) for (let i = m; i >= 0 && i > m - LOOKBACK; i--) {
        const s = saved.get(at[i].h); if (!s) continue;
        if (s.until >= t) { if (i > hit) hit = i; break; } expired = true;
      }
      const last = marks.length ? marks[marks.length - 1] : -1, total = sum;
      const read = hit >= 0 ? at[hit].sum : 0, long = last >= 0 && at[last].sum >= MINIMUM;
      const write = long ? Math.max(0, at[last].sum - read) : 0, life = last >= 0 ? r.blocks[last].mark : MIN5;
      if (hit >= 0) { const s = saved.get(at[hit].h); s.until = t + s.life; }
      for (const m of marks) if (at[m].sum >= MINIMUM) { const l = r.blocks[m].mark; saved.set(at[m].h, { until: t + l, life: l }); }
      const plain = total - read - write, scale = r.scale || 1;
      return { read: read * scale, write: write * scale, plain: plain * scale, total: total * scale, marked: marks.length > 0, long, expired: expired && hit < 0,
        cost: ((read * p.read + write * p.base * (life === HOUR ? 2 : 1.25) + plain * p.base) * scale) / 1e6, bare: (total * p.base * scale) / 1e6 };
    });
  }

  function prepare(rows) {
    return rows.map((r) => {
      const b = blocks(r.q), est = b.reduce((t, k) => t + k.tokens, 0), u = r.usage;
      const real = u ? (u.input_tokens ?? u.prompt_tokens ?? 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0;
      return { ...r, blocks: b, scale: real && est ? real / est : 1 };
    });
  }

  // Each repair rewrites the requests the way a developer would, so its saving can be replayed instead of guessed.
  const REPAIRS = {
    volatile: { name: 'Move clocks, dates and IDs to the newest message', run: (list, app) => {
      for (const r of list) {
        const moved = [];
        r.blocks = r.blocks.map((b) => {
          if (b.layer !== 'instructions') return b;
          let text = b.text; for (const [kind, re] of VOLATILE.slice(0, 3)) if (app.kinds.has(kind)) text = text.replace(re, (m) => { moved.push(m); return '[see newest message]'; });
          return { ...b, text, tokens: count(text) };
        });
        if (moved.length) r.blocks.push({ layer: 'messages', label: 'moved here', text: moved.join(' '), mark: 0, tokens: count(moved.join(' ')) });
      } } },
    tools: { name: 'Send the tools in one fixed order, written the same way', run: (list) => {
      for (const r of list) { const t = r.blocks.filter((b) => b.layer === 'tools'), marks = t.map((b) => b.mark), end = Math.max(0, ...marks);
        const s = t.map((b) => ({ ...b, text: canon(b.text), mark: 0 })).sort((a, b) => (a.label < b.label ? -1 : 1)); if (s.length && end) s[s.length - 1].mark = end;
        r.blocks = [...s, ...r.blocks.filter((b) => b.layer !== 'tools')]; } } },
    marker: { name: 'Mark where to save', run: (list) => {
      for (const r of list) if (!r.blocks.some((b) => b.mark)) { const fixed = r.blocks.map((b) => b.layer).lastIndexOf('instructions'); const i = fixed >= 0 ? fixed : r.blocks.map((b) => b.layer).lastIndexOf('tools'); if (i >= 0) r.blocks[i] = { ...r.blocks[i], mark: MIN5 }; } } },
    hour: { name: 'Keep the saved copy for an hour', run: (list) => { for (const r of list) r.blocks = r.blocks.map((b) => (b.mark ? { ...b, mark: HOUR } : b)); } },
  };
  const NEEDS = { time: 'volatile', id: 'volatile', date: 'volatile', order: 'tools', keys: 'tools', marker: 'marker', expired: 'hour' };
  const sum = (l, k) => l.reduce((t, x) => t + x[k], 0);

  function analyze(rows, prices) {
    const list = prepare(rows), apps = new Map();
    for (const r of list) { if (!apps.has(r.app)) apps.set(r.app, []); apps.get(r.app).push(r); }
    return [...apps].map(([name, reqs]) => {
      reqs.sort((a, b) => (a.time ?? a.i) - (b.time ?? b.i));
      const now = replay(reqs, prices), kinds = new Set(), tally = {};
      const calls = reqs.map((r, i) => {
        let d;
        if (!i) d = { cause: 'first', at: 0 };
        else {
          // Several conversations can share an app, so compare with whichever recent call matches furthest.
          d = null; for (let j = i - 1; j >= Math.max(0, i - 8); j--) { const c = compare(reqs[j], r); if (!d || c.at > d.at || (c.at === d.at && c.cause === 'ok' && d.cause !== 'ok')) d = { ...c, with: j }; }
        }
        if (d.cause === 'ok') { if (!now[i].marked) d = { ...d, cause: 'marker' }; else if (!now[i].long) d = { ...d, cause: 'short' }; else if (now[i].expired) d = { ...d, cause: 'expired' }; }
        if (NEEDS[d.cause] === 'volatile') kinds.add(d.cause);
        tally[d.cause] = (tally[d.cause] || 0) + 1;
        const at = Math.min(d.at, r.blocks.length);
        return { r, ...d, ...now[i], same: d.cause === 'first' ? 0 : r.blocks.slice(0, at).reduce((t, b) => t + b.tokens, 0) * r.scale };
      });
      const cost = sum(now, 'cost'), work = reqs.map((r) => ({ ...r, blocks: r.blocks.map((b) => ({ ...b })) }));
      const steps = []; let before = cost;
      // Repairs run in the order the model reads, because a later one cannot help until an earlier break is gone.
      for (const id of ['tools', 'volatile', 'marker', 'hour']) {
        const trial = work.map((r) => ({ ...r, blocks: r.blocks.map((b) => ({ ...b })) }));
        REPAIRS[id].run(trial, { kinds: kinds.size ? kinds : new Set(['time', 'id']) });
        const c = sum(replay(trial, prices), 'cost');
        const wanted = Object.keys(tally).some((k) => NEEDS[k] === id);
        if (c < before - 1e-12 && (wanted || (before - c) / cost > 0.02)) { steps.push({ id, name: REPAIRS[id].name, saves: before - c }); before = c; trial.forEach((r, i) => { work[i] = r; }); }
      }
      const fixed = replay(work, prices), total = sum(now, 'total'), known = !!priceOf(reqs[0].q.model, prices);
      return { name, calls, tally, cost, bare: sum(now, 'bare'), best: before, steps, fixed, total, known, model: reqs[0].q.model,
        hit: total ? sum(now, 'read') / total : 0, hitFixed: total ? sum(fixed, 'read') / sum(fixed, 'total') : 0,
        main: Object.entries(tally).filter(([k]) => k !== 'ok' && k !== 'first').sort((a, b) => b[1] - a[1]).map(([k]) => k)[0] || 'ok' };
    }).sort((a, b) => (b.cost - b.best) - (a.cost - a.best));
  }

  const api = { blocks, parse, compare, replay, prepare, analyze, volatileAt, canon, CAUSES, PRICES, LAYERS, priceOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Cache = api;
})(typeof window === 'undefined' ? globalThis : window);
