const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), { spawnSync } = require('node:child_process');
const C = require('../src/cache.js');
const long = 'A steady rule that never changes. '.repeat(120), save = { type: 'ephemeral' }, model = 'claude-opus-5-6';
const tool = (name, extra = {}) => ({ name, description: `${name} does one thing. `.repeat(30), ...extra });
const at = (i, gap = 30000) => new Date(1766325600000 + i * gap).toISOString();
const call = (i, o = {}, gap) => ({ app: 'x', time: at(i, gap), request: { model, system: [{ type: 'text', text: long, cache_control: save }], messages: [{ role: 'user', content: `Question ${i}` }], ...o } });
const run = (l) => C.analyze(C.parse(JSON.stringify(l)))[0];

test('a steady prompt is read from cache', () => { const a = run([call(0), call(1), call(2)]); assert.equal(a.main, 'ok'); assert.ok(a.hit > 0.6); assert.equal(a.steps.length, 0); });
test('finds a clock and the repair pays off', () => {
  const a = run([0, 1, 2, 3].map((i) => call(i, { system: [{ type: 'text', text: `Now: ${at(i)}\n${long}`, cache_control: save }] })));
  assert.equal(a.main, 'time'); assert.equal(a.hit, 0); assert.equal(a.steps[0].id, 'volatile'); assert.ok(a.best < a.cost / 2);
});
test('finds an ID, shuffled tools and reordered keys', () => {
  assert.equal(run([0, 1].map((i) => call(i, { system: [{ type: 'text', text: `Session sess_abc${i}def99 ${long}`, cache_control: save }] }))).main, 'id');
  assert.equal(run([call(0, { tools: [tool('a'), tool('b')] }), call(1, { tools: [tool('b'), tool('a')] })]).main, 'order');
  assert.equal(run([call(0, { tools: [{ name: 'a', description: 'd', x: 1 }] }), call(1, { tools: [{ name: 'a', x: 1, description: 'd' }] })]).main, 'keys');
});
test('names the tool that was added', () => { const a = run([call(0, { tools: [tool('a')] }), call(1, { tools: [tool('a'), tool('b')] })]); assert.equal(a.main, 'tools'); assert.deepEqual(a.calls[1].added, ['b']); });
test('finds a missing marker, a short prompt and an expired copy', () => {
  assert.equal(run([0, 1].map((i) => call(i, { system: long }))).main, 'marker');
  assert.equal(run([0, 1].map((i) => call(i, { system: [{ type: 'text', text: 'Be brief.', cache_control: save }] }))).main, 'short');
  const slow = run([0, 1, 2].map((i) => call(i, {}, 600000))); assert.equal(slow.main, 'expired'); assert.equal(slow.steps[0].id, 'hour');
});
test('growing a conversation is fine and rewriting it is not', () => {
  const m = (...t) => t.map((x, i) => ({ role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: x, ...(i === t.length - 1 ? { cache_control: save } : {}) }] }));
  assert.equal(run([call(0, { messages: m('one') }), call(1, { messages: m('one', 'two', 'three') })]).main, 'ok');
  assert.equal(run([call(0, { messages: m('one', 'two', 'three') }), call(1, { messages: m('one', 'two, edited', 'three', 'four', 'five') })]).main, 'history');
});
test('prices match the published multipliers', () => {
  const a = run([call(0), call(1)]), [x, y] = a.calls, p = C.PRICES[model];
  assert.ok(Math.abs(x.cost - (x.write * p.base * 1.25 + x.plain * p.base) / 1e6) < 1e-12); assert.ok(Math.abs(y.cost - (y.read * p.read + y.plain * p.base) / 1e6) < 1e-12);
});
test('counts scale to the usage in the log', () => { const a = run([{ ...call(0), usage: { input_tokens: 10000 } }, call(1)]); assert.equal(Math.round(a.calls[0].total), 10000); });
test('reads OpenAI style requests', () => { const o = (i) => ({ model: 'other-model', messages: [{ role: 'system', content: `Time ${at(i)} ${long}` }, { role: 'user', content: 'hi' }] }); const a = run([o(0), o(1)]); assert.equal(a.main, 'time'); assert.equal(a.known, false); });
test('explains a bad line', () => assert.throws(() => C.parse('{"messages":[]}\nnope'), /Line 2/));
test('the command fails a build when reuse is low', () => {
  const go = (...a) => spawnSync(process.execPath, [path.join(__dirname, '../bin/cache-break.js'), path.join(__dirname, '../data/sample.jsonl'), ...a], { encoding: 'utf8' });
  assert.equal(go('--fail-under', '60').status, 1); assert.equal(go().status, 0); assert.match(go().stdout, /Coding helper: 9\d% read/);
});
