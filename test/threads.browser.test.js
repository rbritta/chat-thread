// createThreads in a real browser, on the demo's Threads section (test/browser.js finds the browser
// and pins the language and time zone).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve } from '../scripts/serve-demo.mjs';
import { launch, newContext } from './browser.js';

let browser;
let skip;
let server;
let base;

before(async () => {
  ({ browser, skip } = await launch());
  server = await serve(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function page(width = 1200, height = 900, { colorScheme = 'dark' } = {}) {
  const ctx = await newContext(browser, { viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
  await ctx.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP: ${e.violatedDirective} ${e.blockedURI}`)));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`${base}/demo/`);
  await p.waitForSelector('[data-threads="team"] .ct-th', { state: 'attached' });
  return { p, ctx, errors };
}

const team = '[data-threads="team"]';
const session = '[data-threads="session"]';
const closeAll = async (p) => { while (await p.locator(`${team} .ct-th--open`).count()) await p.locator(`${team} .ct-th--open .ct-th-toggle`).first().click(); };
const visible = (p, sel) => p.locator(sel).evaluateAll((els) => els.filter((e) => e.offsetParent !== null).length);

test('threads keep the order they were opened in, with the resolved ones hidden behind a button on top', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  assert.equal(await p.locator(`${team} .ct-th`).count(), 3);
  assert.equal(await visible(p, `${team} .ct-th`), 2, 'the resolved one is hidden');
  const more = p.locator(`${team} .ct-th-more`);
  assert.equal(await more.textContent(), 'Show 1 resolved');
  const first = await p.locator(`${team} > *`).first().getAttribute('class');
  assert.match(first, /ct-th-more/, 'the button is above the threads');
  await more.click();
  assert.equal(await visible(p, `${team} .ct-th`), 3);
  assert.match(await p.locator(`${team} .ct-th`).first().getAttribute('class'), /ct-th--resolved/, 'the oldest, resolved, is on top');
  assert.equal(await more.textContent(), 'Hide resolved');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('there is one message box: the one of the thread you are in', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  assert.equal(await visible(p, `${team} .ct-composer`), 1);
  // opening the idle thread moves the box there
  await p.locator(`${team} .ct-th:not(.ct-th--open) .ct-th-toggle`).last().click();
  assert.equal(await visible(p, `${team} .ct-composer`), 1);
  assert.match(await p.locator(`${team} .ct-th`).last().getAttribute('class'), /ct-th--active/);
  // closing every open thread leaves the box that starts a new one
  await closeAll(p);
  assert.equal(await visible(p, `${team} .ct-th-new .ct-composer`), 1);
  assert.equal(await visible(p, `${team} .ct-composer`), 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the box at the bottom opens a thread, and the text goes there, not to the box', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  await closeAll(p);
  await p.locator(`${team} .ct-th-new .ct-input`).fill('Who has the keys?');
  await p.keyboard.press('Enter');
  await p.waitForFunction((sel) => document.querySelectorAll(`${sel} .ct-th`).length === 4, team);
  const last = p.locator(`${team} .ct-th`).last();
  assert.equal(await last.locator('.ct-th-tt').textContent(), 'Who has the keys?', 'no title: the first line is the title');
  assert.match(await last.getAttribute('class'), /ct-th--open.*ct-th--active|ct-th--active/);
  assert.equal(await visible(p, `${team} .ct-th-new .ct-msg`), 0);
  assert.equal(await p.locator(`${team} .ct-th-new`).isHidden(), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Ctrl+Shift+Enter or the Branch button opens a thread derived from the one you are in', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  const branch = p.locator(`${team} .ct-th--active .ct-th-branch`);
  assert.equal(await branch.isDisabled(), true, 'nothing typed, nothing to branch');
  const input = p.locator(`${team} .ct-th--active .ct-input`);
  await input.fill('And the domain renewal?');
  assert.equal(await branch.isDisabled(), false);
  // Send's twin: the same box on the same line, the colors swapped (once Send's own transition is over)
  await p.waitForTimeout(250);
  const look = await p.evaluate((sel) => {
    const send = document.querySelector(`${sel} .ct-th--active .ct-send`);
    const b = document.querySelector(`${sel} .ct-th--active .ct-th-branch`);
    const r = (n) => n.getBoundingClientRect();
    const cs = (n) => getComputedStyle(n);
    return { w: [r(send).width, r(b).width], bottom: [r(send).bottom, r(b).bottom], face: [cs(b).backgroundColor, cs(send).getPropertyValue('--ct-send-icon').trim()], ink: [cs(b).color, cs(send).backgroundColor] };
  }, team);
  assert.equal(look.w[0], look.w[1]);
  assert.equal(look.bottom[0], look.bottom[1]);
  assert.equal(look.ink[0], look.ink[1], 'the arrows in Send\'s color');
  const before =await p.locator(`${team} .ct-th--active .ct-msg`).count();
  await p.keyboard.press('Control+Shift+Enter');
  await p.waitForFunction((sel) => document.querySelectorAll(`${sel} .ct-th`).length === 4, team);
  const derived = p.locator(`${team} .ct-th`).last();
  assert.match(await derived.locator('.ct-th-from').textContent(), /from Invoice for the October hosting/);
  assert.match(await derived.getAttribute('class'), /ct-th--active/);
  assert.equal(await p.locator(`${team} .ct-th`).nth(1).locator('.ct-msg').count(), before, 'the text did not go to the old thread');
  // the button does the same
  await p.locator(`${team} .ct-th--active .ct-input`).fill('One more');
  await p.locator(`${team} .ct-th--active .ct-th-branch`).click();
  await p.waitForFunction((sel) => document.querySelectorAll(`${sel} .ct-th`).length === 5, team);
  assert.match(await p.locator(`${team} .ct-th`).last().locator('.ct-th-from').textContent(), /from And the domain renewal\?/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('resolving folds a thread into one line; reopening brings it back', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  const th = p.locator(`${team} .ct-th`).nth(1);
  await th.locator('.ct-th-resolve').click();
  assert.match(await th.getAttribute('class'), /ct-th--resolved/);
  assert.equal(await th.isHidden(), true, 'hidden with the other resolved ones');
  assert.equal(await p.locator(`${team} .ct-th-more`).textContent(), 'Show 2 resolved');
  await p.locator(`${team} .ct-th-more`).click();
  assert.match(await th.locator('.ct-th-meta').textContent(), /^Resolved/);
  await th.locator('.ct-th-reopen').click();
  assert.doesNotMatch(await th.getAttribute('class'), /ct-th--resolved/);
  // from outside, through the API
  await p.evaluate(() => window.demoThreads.team.resolve('t2', 'Ana'));
  assert.match(await th.locator('.ct-th-meta').textContent(), /Resolved by Ana/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a title someone gives wins over the first line; an AI title carries its mark', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  const th = p.locator(`${team} .ct-th`).nth(1);
  assert.match(await th.locator('.ct-th-ai').textContent(), /Assistant/);
  await th.locator('.ct-th-rename').click();
  const input = th.locator('.ct-th-rename-input');
  await input.fill('Hosting charged twice');
  await input.press('Enter');
  assert.equal(await th.locator('.ct-th-tt').textContent(), 'Hosting charged twice');
  assert.equal(await th.locator('.ct-th-ai').count(), 0, 'a person renamed it');
  await p.evaluate(() => window.demoThreads.team.rename('t2', 'Duplicate hosting charge', 'Assistant', true));
  assert.equal(await th.locator('.ct-th-tt').textContent(), 'Duplicate hosting charge');
  assert.equal(await th.locator('.ct-th-ai').count(), 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a working thread shows the typing dots and its activity; the questions header shows Qn and the state', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  const q2 = p.locator(`${session} .ct-th`).last();
  assert.equal(await q2.locator('.ct-th-n').textContent(), 'Q2');
  assert.equal(await q2.getAttribute('data-tone'), 'busy');
  assert.match(await q2.locator('.ct-th-st').textContent(), /Working · typed in the IDE/);
  assert.equal(await q2.locator('.ct-typing').count(), 1);
  assert.equal(await q2.locator('.ct-th-activity').textContent(), 'Running the tests…');
  await p.evaluate(() => {
    const box = window.demoThreads.session;
    box.append('q2', { from: 'other', text: 'Yes, same watcher.', at: new Date().toISOString() });
    box.upsert({ id: 'q2', tone: 'wait', activity: '' });
  });
  assert.equal(await q2.locator('.ct-typing').count(), 0);
  assert.match(await q2.locator('.ct-th-st').textContent(), /Waiting for you/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the list follows a new message only when the reader was at the bottom', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page(1200, 900);
  const gap = () => p.evaluate((sel) => { const l = document.querySelector(`${sel} .ct-th--active .ct-list`); return l.scrollHeight - l.scrollTop - l.clientHeight; }, team);
  const add = (n) => p.evaluate((count) => { for (let i = 0; i < count; i++) window.demoThreads.team.append('t2', { from: 'other', author: 'Ana', text: `line ${i}\nmore\nmore`, at: new Date().toISOString() }); }, n);
  await add(30);
  await p.locator(`${team} .ct-th--active .ct-th-earlier`).click();
  await p.evaluate((sel) => { const l = document.querySelector(`${sel} .ct-th--active .ct-list`); l.scrollTop = l.scrollHeight; }, team);
  await add(1);
  assert.ok(await gap() < 2, 'at the bottom, it follows');
  await p.evaluate((sel) => { document.querySelector(`${sel} .ct-th--active .ct-list`).scrollTop = 0; }, team);
  await add(1);
  assert.ok(await gap() > 100, 'scrolled up, it stays');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('typing in a thread keeps the focus and the text while messages arrive', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  const input = p.locator(`${team} .ct-th--active .ct-input`);
  await input.click();
  await p.keyboard.type('half a sen');
  const blurs = await p.evaluate(() => {
    let n = 0;
    document.activeElement.addEventListener('blur', () => n++);
    const box = window.demoThreads.team;
    box.append('t2', { from: 'other', author: 'Ana', text: 'new', at: new Date().toISOString() });
    box.upsert({ id: 't2', tone: 'busy' });
    box.upsert({ id: 't2', tone: 'wait' });
    // a page that polls sends the whole header again, its `at` included: the thread is already in place
    for (const t of box.threads()) box.upsert({ id: t.id, at: t.at, activity: 'Reading' });
    return n;
  });
  await p.keyboard.type('tence');
  assert.equal(await input.inputValue(), 'half a sentence');
  assert.equal(await p.evaluate(() => document.activeElement.classList.contains('ct-input')), true);
  assert.equal(blurs, 0, 'the box never lost the focus (a phone would close its keyboard)');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('threads fit a phone and a light page', async (t) => {
  if (!browser) return t.skip(skip);
  for (const [w, scheme] of [[360, 'dark'], [1200, 'light']]) {
    const { p, ctx, errors } = await page(w, 800, { colorScheme: scheme });
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `no sideways scroll at ${w}`);
    const card = await p.locator(`${team} .ct-th`).nth(1).evaluate((e) => getComputedStyle(e).backgroundColor);
    assert.equal(card, scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(26, 31, 36)');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('threads a page adds after createThreads get the box', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  const r = await p.evaluate(async () => {
    const { createThreads } = await import('/src/chat-thread.js');
    const host = document.createElement('div');
    document.body.append(host);
    const box = createThreads(host, { mode: 'questions' });
    const before = host.querySelector('.ct-th-new').hidden;
    box.upsert({ id: 'q1', n: 1, title: 'Fetched later', status: 'open', tone: 'wait', messages: [{ from: 'other', text: 'Hi' }] });
    return { before, active: box.active, fresh: host.querySelector('.ct-th-new').hidden };
  });
  assert.deepEqual(r, { before: false, active: 'q1', fresh: true });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('a long thread shows its latest messages, the earlier ones behind a button', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  await p.evaluate(() => { for (let i = 0; i < 5; i++) window.demoThreads.team.append('t2', { from: 'other', author: 'Ana', text: `n${i}`, at: new Date().toISOString() }); });
  const th = p.locator(`${team} .ct-th--active`);
  const shown = () => visible(p, `${team} .ct-th--active .ct-msg`);
  assert.equal(await shown(), 2);
  const all = await th.locator('.ct-msg').count();
  const bt = th.locator('.ct-th-earlier');
  assert.equal(await bt.textContent(), `Show ${all - 2} earlier messages`);
  await bt.click();
  assert.equal(await shown(), all);
  assert.equal(await bt.textContent(), 'Show only the latest');
  await bt.click();
  assert.equal(await shown(), 2);
  assert.equal(await visible(p, `${team} .ct-th--active .ct-day`) <= 1, true, 'no separator above nothing');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('showing earlier messages rises them in; folding back fades them out first', async (t) => {
  if (!browser) return t.skip(skip);
  const ctx = await newContext(browser, { viewport: { width: 1200, height: 900 }, reducedMotion: 'no-preference' });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${base}/demo/`);
  await p.waitForSelector(`${team} .ct-th`, { state: 'attached' });
  await p.evaluate(() => { for (let i = 0; i < 4; i++) window.demoThreads.team.append('t2', { from: 'other', author: 'Ana', text: `n${i}`, at: new Date().toISOString() }); });
  const bt = p.locator(`${team} .ct-th--active .ct-th-earlier`);
  await bt.click();
  assert.ok(await p.locator(`${team} .ct-th--active .ct-th-in`).count() > 0, 'rising in');
  await bt.click();
  const out = await p.locator(`${team} .ct-th--active .ct-msg.ct-th-out`).count();
  assert.ok(out > 0, 'fading out');
  assert.equal(await visible(p, `${team} .ct-th--active .ct-msg`), out + 2, 'still on screen while fading');
  await p.waitForFunction((sel) => !document.querySelector(`${sel} .ct-th-out`), team);
  assert.equal(await visible(p, `${team} .ct-th--active .ct-msg`), 2);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('newThreads: false leaves out every way to start a thread, and rename: false the pencil', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  const out = await p.evaluate(async () => {
    const { createThreads } = await import('/src/chat-thread.js');
    const el = document.createElement('div');
    document.querySelector('[data-threads="team"]').after(el);
    const at = new Date().toISOString();
    const started = [];
    const box = createThreads(el, {
      mode: 'questions', newThreads: false, rename: false, showResolved: true,
      threads: [{ id: 'q', n: 2, title: 'Authorization', at, tone: 'wait', open: true, messages: [{ id: 1, from: 'other', author: 'env3', text: 'May I?', at }] }],
      onNewThread: (text) => { started.push(text); return { id: `n${started.length}`, at, messages: [] }; },
    });
    const visibleIn = (sel) => [...el.querySelectorAll(sel)].filter((n) => n.offsetParent !== null).length;
    const input = el.querySelector('.ct-th--active .ct-input');
    input.value = 'Go ahead';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 50));
    const open = {
      branch: el.querySelectorAll('.ct-th-branch').length,
      pencil: el.querySelectorAll('.ct-th-rename').length,
      resolve: el.querySelectorAll('.ct-th-resolve').length,
      boxes: visibleIn('.ct-composer'),
    };
    // with the only thread closed there is no box at the bottom to start one
    el.querySelector('.ct-th-toggle').click();
    const closed = { boxes: visibleIn('.ct-composer'), bottom: el.querySelector('.ct-th-new').hidden, threads: el.querySelectorAll('.ct-th').length };
    box.destroy();
    el.remove();
    return { open, closed, started };
  });
  assert.deepEqual(out.open, { branch: 0, pencil: 0, resolve: 1, boxes: 1 }, 'the box to answer stays; Branch and the pencil do not');
  assert.deepEqual(out.closed, { boxes: 0, bottom: true, threads: 1 });
  assert.deepEqual(out.started, [], 'Ctrl+Shift+Enter did not start a thread');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('resize: true puts a grip under an open thread: dragged, keyed or given, it sets the height of its list', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  assert.equal(await p.locator(`${team} .ct-th-grip`).count(), 0, 'no grip without the option');
  await p.evaluate(async () => {
    const { createThreads } = await import('/src/chat-thread.js');
    const el = document.createElement('div');
    el.id = 'sized';
    document.body.prepend(el);
    const at = new Date().toISOString();
    const messages = Array.from({ length: 14 }, (_, i) => ({ id: `m${i}`, from: i % 2 ? 'other' : 'me', author: 'Session', text: `Message ${i + 1}`, at, state: 'read' }));
    window.sizes = [];
    window.sized = createThreads(el, {
      mode: 'questions', resize: true,
      threads: [{ id: 'q1', n: 1, title: 'Long one', at, tone: 'wait', open: true, messages }],
      onResize: (id, h) => window.sizes.push([id, h]),
    });
    window.scrollTo(0, 0);
  });
  const grip = p.locator('#sized .ct-th-grip');
  assert.equal(await grip.getAttribute('role'), 'separator');
  const list = () => p.evaluate(() => {
    const l = document.querySelector('#sized .ct-list');
    const shown = [...l.querySelectorAll('.ct-msg')].filter((n) => n.offsetParent !== null).length;
    return { h: l.offsetHeight, max: l.style.maxHeight, shown, atEnd: l.scrollHeight - l.scrollTop - l.clientHeight < 2, room: l.scrollHeight - l.clientHeight };
  });
  const sizes = () => p.evaluate(() => window.sizes);
  const before = await list();
  assert.equal(before.shown, 2, 'folded to the latest two');

  // a press without a move changes nothing
  let box = await grip.boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.mouse.down();
  await p.mouse.up();
  assert.deepEqual(await sizes(), []);
  assert.equal((await list()).shown, 2);

  // pulled down 150 px: the list grows by as much, the earlier messages come in above, the latest stays at the bottom
  await p.mouse.down();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 150, { steps: 6 });
  await p.mouse.up();
  const down = await list();
  assert.ok(Math.abs(down.h - (before.h + 150)) <= 2, `grew by 150 (${before.h} -> ${down.h})`);
  assert.equal(down.shown, 14, 'every message is in the list');
  assert.ok(down.atEnd, 'the latest at the bottom');
  assert.equal(await p.locator('#sized .ct-th-earlier').textContent(), 'Show only the latest');
  assert.deepEqual(await sizes(), [['q1', down.h]]);
  assert.equal(await p.evaluate(() => window.sized.get('q1').height), down.h, 'kept in the thread');

  // pushed far up: no shorter than 80 px
  box = await grip.boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width / 2, 5, { steps: 6 });
  await p.mouse.up();
  assert.equal((await list()).h, 80);

  // keys on the focused grip: Down 40 more, End all of it (no scrolling left), Home the shortest
  await grip.focus();
  await p.keyboard.press('ArrowDown');
  assert.equal((await list()).h, 120);
  await p.keyboard.press('End');
  const all = await list();
  assert.equal(all.room, 0, 'all of it, nothing to scroll');
  assert.equal(await grip.getAttribute('aria-valuenow'), String(all.h));
  await p.keyboard.press('Home');
  assert.equal((await list()).h, 80);

  // folding back to the latest leaves no gap: the height is a ceiling
  await p.locator('#sized .ct-th-earlier').click();
  const folded = await list();
  assert.equal(folded.shown, 2);
  assert.ok(folded.h <= 80);

  // a double-click gives back the usual height
  await grip.dblclick();
  assert.equal((await list()).max, '');
  assert.deepEqual((await sizes()).at(-1), ['q1', 0]);
  assert.equal(await p.evaluate(() => window.sized.get('q1').height), 0);

  // the app gives a height back (the one it kept from onResize): the whole conversation in it, through a redraw of the messages
  await p.evaluate(() => {
    window.sized.upsert({ id: 'q1', height: 200 });
    window.sized.append('q1', { from: 'other', author: 'Session', text: 'One more', at: new Date().toISOString() });
  });
  const given = await list();
  assert.equal(given.max, '200px');
  assert.equal(given.shown, 15, 'unfolded');
  assert.ok(given.atEnd, 'the latest at the bottom');
  // and a thread that starts with a height starts unfolded
  const fresh = await p.evaluate(async () => {
    const { createThreads } = await import('/src/chat-thread.js');
    const el = document.createElement('div');
    document.body.prepend(el);
    const at = new Date().toISOString();
    const messages = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, from: 'other', author: 'Session', text: `Note ${i + 1}`, at }));
    const box = createThreads(el, { mode: 'questions', resize: true, threads: [{ id: 'q9', n: 9, at, tone: 'wait', open: true, height: 150, messages }] });
    const l = el.querySelector('.ct-list');
    const out = { max: l.style.maxHeight, shown: [...l.querySelectorAll('.ct-msg')].filter((n) => n.offsetParent !== null).length };
    box.destroy();
    el.remove();
    return out;
  });
  assert.deepEqual(fresh, { max: '150px', shown: 9 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('lock: the red padlock takes the place of Resolve until it is unlocked, and resolve() refuses it', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  const q2 = p.locator(`${session} .ct-th`).last();
  const focused = () => p.evaluate(() => [...(document.activeElement?.classList || [])].find((c) => c === 'ct-th-lock' || c === 'ct-th-unlock') || '');
  assert.equal(await p.locator(`${team} .ct-th-lock`).count(), 0, 'no padlock without lock: true');
  await q2.locator('.ct-th-lock').click();
  assert.match(await q2.getAttribute('class'), /ct-th--locked/);
  assert.equal(await q2.locator('.ct-th-resolve').count(), 0, 'no Resolve while locked');
  assert.equal(await q2.locator('.ct-th-unlock').getAttribute('aria-label'), 'Locked: unlock to resolve it');
  assert.equal(await focused(), 'ct-th-unlock', 'the focus moves to the red padlock');
  const look = await q2.locator('.ct-th-unlock').evaluate((b) => [getComputedStyle(b).color, getComputedStyle(b).boxShadow]);
  assert.equal(look[0], 'rgb(209, 73, 91)', 'red on the dark theme');
  assert.match(look[1], /inset/, 'the thin red frame');
  // from outside: resolve() refuses it, a message keeps it locked
  const kept = await p.evaluate(() => {
    const box = window.demoThreads.session;
    const r = box.resolve('q2');
    box.append('q2', { from: 'other', author: 'Session 2', text: 'Still here.', at: new Date().toISOString() });
    return [r, box.get('q2').status === 'resolved', box.get('q2').locked];
  });
  assert.deepEqual(kept, [false, false, true]);
  await q2.locator('.ct-th-unlock').click();
  assert.doesNotMatch(await q2.getAttribute('class'), /ct-th--locked/);
  assert.equal(await q2.locator('.ct-th-resolve').count(), 1, 'Resolve is back');
  assert.equal(await focused(), 'ct-th-lock', 'the focus goes back to the padlock');
  // from the keyboard: Enter locks, Space unlocks
  await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(() => window.demoThreads.session.get('q2').locked), true, 'Enter on the padlock locks');
  assert.equal(await focused(), 'ct-th-unlock');
  await p.keyboard.press(' ');
  assert.equal(await p.evaluate(() => window.demoThreads.session.get('q2').locked), false, 'Space on the red padlock unlocks');
  assert.equal(await p.evaluate(() => window.demoThreads.session.resolve('q2')), true);
  assert.deepEqual(errors, []);
  await ctx.close();

  const light = await page(1200, 900, { colorScheme: 'light' });
  await light.p.locator(`${session} .ct-th`).last().locator('.ct-th-lock').click();
  assert.equal(await light.p.locator(`${session} .ct-th-unlock`).evaluate((b) => getComputedStyle(b).color), 'rgb(207, 34, 46)', 'red on the light theme');
  assert.deepEqual(light.errors, []);
  await light.ctx.close();
});

test('lock from code: reply buttons wait for the unlock, fill ones do not; a resolved thread is not locked; without lock: true only the mark', async (t) => {
  if (!browser) return t.skip(skip);
  const { p, ctx, errors } = await page();
  const out = await p.evaluate(async () => {
    const { createThreads } = await import('/src/chat-thread.js');
    const at = new Date().toISOString();
    const make = (opts) => { const el = document.createElement('div'); document.body.prepend(el); return [el, createThreads(el, { mode: 'questions', newThreads: false, ...opts })]; };
    const calls = [];
    const sent = [];
    const table = ['| Q | Answer |', '|---|---|', '| #1 | [OK](reply:OK) [Edit](fill:Change it) |'].join('\n');
    const [el, box] = make({
      threads: [{ id: 'q5', n: 5, at, tone: 'wait', messages: [{ id: 'm1', from: 'other', author: 'Session', text: table, pinned: true, at }] }],
      lock: true, onLock: (id) => calls.push(`lock ${id}`), onUnlock: (id) => calls.push(`unlock ${id}`), onSend: (id, text) => { sent.push(text); },
    });
    box.open('q5');
    const isLocked = () => el.querySelector('.ct-th').classList.contains('ct-th--locked');
    const r = {};
    el.querySelector('.ct-th-lock').click();
    r.chip = el.querySelectorAll('.ct-reply:not(.ct-reply--off):not([data-fill])').length;
    el.querySelector('.ct-reply:not([data-fill])').click();
    r.whileLocked = sent.length;
    el.querySelector('.ct-reply[data-fill]').click();
    r.filled = el.querySelector('.ct-input').value;
    el.querySelector('.ct-th-unlock').click();
    el.querySelector('.ct-reply:not([data-fill])').click();
    r.afterUnlock = [...sent];
    r.calls = calls;
    // lock(), unlock() and upsert from code: no callbacks, the same screen
    r.api = [box.lock('q5'), isLocked(), box.resolve('q5'), (box.unlock('q5'), isLocked())];
    box.upsert({ id: 'q5', locked: true });
    r.upsert = [isLocked(), box.resolve('q5')];
    box.upsert({ id: 'q5', locked: false });
    r.resolved = [box.resolve('q5'), box.lock('q5'), box.get('q5').locked];
    // a resolved thread with locked: true from the app's data shows Reopen; reopened, it is locked again
    box.upsert({ id: 'q5', locked: true });
    r.resolvedLocked = [isLocked(), el.querySelectorAll('.ct-th-reopen').length];
    box.reopen('q5');
    r.reopened = [isLocked(), el.querySelectorAll('button.ct-th-unlock').length];
    r.callsAfterCode = calls.length;
    box.destroy(); el.remove();

    // onLock that undoes the lock (the server said no): the focus stays on the padlock that is there
    let undo;
    const [el3, box3] = make({ threads: [{ id: 'q7', n: 7, at, tone: 'wait', messages: [] }], lock: true, onLock: (id) => undo(id) });
    undo = (id) => box3.unlock(id);
    el3.querySelector('.ct-th-lock').focus();
    el3.querySelector('.ct-th-lock').click();
    r.undone = [box3.get('q7').locked, document.activeElement === el3.querySelector('.ct-th-lock')];
    box3.destroy(); el3.remove();

    // without lock: true, a locked thread only shows the mark, which neither unlocks nor opens it
    const [el2, box2] = make({ threads: [{ id: 'q6', n: 6, at, tone: 'wait', locked: true, messages: [] }] });
    const mark = el2.querySelector('.ct-th-unlock--off');
    const expanded = el2.querySelector('.ct-th-toggle').getAttribute('aria-expanded');
    mark.click();
    r.off = {
      resolve: el2.querySelectorAll('.ct-th-resolve').length, button: el2.querySelectorAll('button.ct-th-unlock').length,
      role: mark.getAttribute('role'), label: mark.getAttribute('aria-label'),
      toggled: el2.querySelector('.ct-th-toggle').getAttribute('aria-expanded') !== expanded, locked: box2.get('q6').locked, resolves: box2.resolve('q6'),
    };
    box2.destroy(); el2.remove();
    return r;
  });
  assert.equal(out.chip, 1, 'the reply button is there');
  assert.equal(out.whileLocked, 0, "a locked thread's reply button sends nothing");
  assert.equal(out.filled.trimEnd(), 'Change it', 'a fill button still fills the box: the thread takes messages');
  assert.deepEqual(out.afterUnlock, ['OK'], 'unlocked, the same button sends');
  assert.deepEqual(out.calls, ['lock q5', 'unlock q5']);
  assert.deepEqual(out.api, [true, true, false, false]);
  assert.deepEqual(out.upsert, [true, false], 'locked: true in upsert locks it');
  assert.deepEqual(out.resolved, [true, false, false], 'a resolved thread is not locked');
  assert.deepEqual(out.resolvedLocked, [false, 1], 'resolved, the lock does not show: Reopen does');
  assert.deepEqual(out.reopened, [true, 1], 'reopened, it is locked again');
  assert.equal(out.callsAfterCode, 2, 'lock() and unlock() from code call no callback');
  assert.deepEqual(out.undone, [false, true]);
  assert.deepEqual(out.off, { resolve: 0, button: 0, role: 'img', label: 'Locked', toggled: false, locked: true, resolves: false }, 'without lock: true, a locked thread only shows the padlock');
  assert.deepEqual(errors, []);
  await ctx.close();
});
