(() => {
  const { parse, analyze, CAUSES, PRICES, priceOf } = Cache;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const num = (n) => Math.round(n).toLocaleString('en-US');
  const cash = (n) => `$${n >= 100 ? num(n) : n.toFixed(n >= 1 ? 2 : 4)}`;
  const pct = (n) => `${Math.round(n * 100)}%`;
  let rows = parse(SAMPLE), prices = { ...PRICES }, apps, at = 0, call = null, mended = false;

  function load(fresh) { apps = analyze(rows, prices); if (fresh) { at = 0; mended = false; } call = null; draw(); }
  const HEAD = {
    time: 'A clock at the top of the prompt', id: 'An ID at the top of the prompt', date: 'A date at the top of the prompt', number: 'A changing number', words: 'Changing instructions',
    order: 'Shuffled tools', keys: 'Reordered tool fields', tools: 'A changing tool list', history: 'Rewritten history', model: 'Switching models', marker: 'One missing setting', expired: 'Long gaps between calls', short: 'A short prompt',
  };

  function draw() {
    const a = apps[at], times = a.known && a.best ? a.cost / a.best : 0;
    const gain = a.main !== 'ok' && a.steps.length;
    $('headline').textContent = a.main === 'ok' ? `${a.name} is reusing its prompt.` : gain && times >= 1.5 ? `${HEAD[a.main]} ${/^(Shuffled|Long gaps|Reordered|Changing instr)/.test(HEAD[a.main]) ? 'make' : 'makes'} ${a.name} cost ${times >= 3 ? Math.round(times) : times.toFixed(1)} times as much to read.` : `${HEAD[a.main]} ${/^(Shuffled|Long gaps|Reordered|Changing instr)/.test(HEAD[a.main]) ? 'break' : 'breaks'} the cache for ${a.name}.`;
    $('sub').textContent = `${a.calls.length} calls. ${pct(a.hit)} of the prompt was read from cache.${gain ? ` With the repair it would be ${pct(a.hitFixed)}.` : ''}`;
    $('apps').innerHTML = apps.map((x, i) => `<button type="button" data-a="${i}" aria-pressed="${i === at}"><b>${esc(x.name)}</b><span>${pct(x.hit)} from cache</span></button>`).join('');
    const layers = [...new Set(a.calls.flatMap((c) => c.r.blocks.map((b) => b.layer)))];
    $('legend').innerHTML = `Each layer is one call, read from left to right. ${layers.map((l) => `<span class="${l}"><i></i>${l[0].toUpperCase() + l.slice(1)}</span>`).join('')}<span class="old"><i></i>Read from cache</span>`;
    $('mend').hidden = !a.steps.length; $('mend').setAttribute('aria-pressed', mended); $('mend').textContent = mended ? 'Show it broken' : 'Show it repaired';
    if (call === null) call = Math.max(1, a.calls.findIndex((c) => c.cause === a.main)); if (call >= a.calls.length) call = 0;
    strata(a); why(a); steps(a);
    $('price').hidden = a.known;
  }

  // Solid ground is paid for at full price. Faded ground came from the cache. The crack is where the text stopped matching.
  function strata(a) {
    const shown = a.calls.slice(0, 40), most = Math.max(...shown.map((c) => c.total));
    $('strata').innerHTML = shown.map((c, i) => {
      const f = mended ? a.fixed[i] : c, read = f.read / f.total, w = (100 * f.total) / most; let x = 0;
      const total = c.r.blocks.reduce((t, b) => t + b.tokens, 0), bands = []; for (const b of c.r.blocks) { const l = bands[bands.length - 1]; if (l && l[0] === b.layer) l[1] += b.tokens; else bands.push([b.layer, b.tokens]); }
      const crack = !mended && !['first', 'ok', 'marker', 'expired', 'short'].includes(c.cause) ? Math.max(0.6, (100 * c.same) / c.total) : 0;
      const say = mended ? `${pct(read)} from cache` : `${CAUSES[c.cause][0]}`;
      return `<button type="button" data-c="${i}" class="${read > 0 ? 'held' : 'lost'}" aria-pressed="${i === call}" aria-label="Call ${i + 1}. ${say}. ${num(f.read)} of ${num(f.total)} tokens from cache."><span class="bar" style="width:${w}%">${bands.map(([l, t]) => { const p = (100 * t) / total, s = x; x += p; const r = Math.max(0, Math.min(p, read * 100 - s)); return `<i class="${l}" style="width:${p}%">${r > 0 ? `<u style="width:${(100 * r) / p}%"></u>` : ''}</i>`; }).join('')}${crack ? `<s style="left:${crack}%"></s>` : ''}</span><em>${esc(say)}</em></button>`;
    }).join('');
  }

  const around = (s, i, n = 34) => `${i > n ? '…' : ''}${esc(s.slice(Math.max(0, i - n), i))}`;
  function why(a) {
    const c = a.calls[call], [name, fix] = CAUSES[c.cause];
    $('whyhead').textContent = `Call ${call + 1}: ${name[0].toLowerCase()}${name.slice(1)}`;
    let html = `<p>${esc(fix)}</p>`;
    if (c.with !== undefined && c.was !== undefined && c.cause !== 'ok' && c.cause !== 'marker' && c.cause !== 'expired') {
      if (c.cause === 'order' || c.cause === 'tools') {
        const list = (r) => r.blocks.filter((b) => b.layer === 'tools').map((b) => b.label), x = list(a.calls[c.with].r), y = list(c.r);
        html += `<div class="pair"><div><h3>Call ${c.with + 1}</h3><ol>${x.map((t, i) => `<li class="${t === y[i] ? '' : 'off'}">${esc(t)}</li>`).join('')}</ol></div><div><h3>Call ${call + 1}</h3><ol>${y.map((t, i) => `<li class="${t === x[i] ? '' : 'off'}">${esc(t)}</li>`).join('')}</ol></div></div>`;
      } else {
        const v = c.v, from = v ? v.at : c.char, len = v ? v.text.length : 26;
        html += `<div class="diff"><p><b>Call ${c.with + 1}</b><code>${around(c.was, from)}<mark>${esc(c.was.slice(from, from + len))}</mark>${esc(c.was.slice(from + len, from + len + 40))}</code></p><p><b>Call ${call + 1}</b><code>${around(c.is, from)}<mark>${esc(c.is.slice(from, from + len))}</mark>${esc(c.is.slice(from + len, from + len + 40))}</code></p></div>`;
      }
      html += `<p>${num(c.same)} tokens matched before the break. The ${num(c.total - c.same)} after it were paid for again.</p>`;
    } else if (c.cause === 'expired') { const gap = (c.r.time - a.calls[call - 1].r.time) / 60000; html += `<p>This call came ${num(gap)} minutes after the last one. The text matched, but the saved copy lives for five minutes.</p>`; }
    else if (c.cause === 'marker') html += `<p>${num(c.same)} tokens were identical to call ${c.with + 1} and none were saved.</p>`;
    $('why').innerHTML = html;
  }

  function steps(a) {
    $('steps').innerHTML = a.steps.map((s) => `<li><b>${esc(s.name)}</b>${a.known ? `<span>saves ${pct(s.saves / a.cost)}</span>` : ''}</li>`).join('') || '<li><b>Nothing to fix here.</b></li>';
    const n = Math.max(1, +$('calls').value || 1), per = (x) => (x / a.calls.length) * n;
    $('money').innerHTML = !a.known ? '' : a.steps.length ? `At this pace ${esc(a.name)} spends <b>${cash(per(a.cost))}</b> a month on input. Repaired, it would spend <b>${cash(per(a.best))}</b>.` : `At this pace ${esc(a.name)} spends <b>${cash(per(a.cost))}</b> a month on input. Without a cache it would be ${cash(per(a.bare))}.`;
  }

  $('apps').onclick = (e) => { const b = e.target.closest('[data-a]'); if (!b) return; at = +b.dataset.a; mended = false; call = null; draw(); document.querySelector(`[data-a="${at}"]`).focus({ preventScroll: true }); };
  $('strata').onclick = (e) => { const b = e.target.closest('[data-c]'); if (!b) return; call = +b.dataset.c; draw(); document.querySelector(`[data-c="${call}"]`).focus({ preventScroll: true }); };
  $('mend').onclick = () => { mended = !mended; draw(); };
  $('calls').oninput = () => steps(apps[at]);
  const read = (t) => { try { const r = parse(t); if (r.length < 2) throw new Error('Two or more requests are needed to compare.'); rows = r; $('error').textContent = ''; $('reset').hidden = false; load(true); scrollTo({ top: 0 }); } catch (e) { $('error').textContent = e.message; } };
  $('file').onchange = async (e) => { const f = e.target.files[0]; if (f) read(await f.text()); };
  $('go').onclick = () => { $('paste').value.trim() ? read($('paste').value) : ($('error').textContent = 'Paste at least two requests.'); };
  $('reset').onclick = () => { rows = parse(SAMPLE); $('file').value = ''; $('reset').hidden = true; load(true); scrollTo({ top: 0 }); };
  for (const id of ['base', 'readp']) $(id).onchange = () => { const b = +$('base').value, r = +$('readp').value; if (b > 0) { const keep = at; prices[apps[at].model] = { base: b, read: r }; load(false); at = keep; draw(); } };
  load(true);
})();
