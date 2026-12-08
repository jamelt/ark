// drill.mjs <page url> [toast hotkey]: drives the six controls in src/controls.tsx with the keyboard in headless
// Chrome, after SSR and hydration. Prints one line per check and exits 1 on any failure.
import { chromium } from 'playwright-core';

const [url, toastHotkey = 'Alt+T'] = process.argv.slice(2);
const chrome = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const results = [];
const consoleMessages = [];

function check(group, name, ok, detail = '') {
  results.push({ group, name, ok: Boolean(ok), detail });
}

const frames = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

async function fresh(page) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('html[data-hydrated="true"]', { timeout: 15_000 });
  await frames(page);
}

// Blur, then Tab until the predicate holds for document.activeElement.
async function tabTo(page, predicateSource, max = 25) {
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 1; i <= max; i++) {
    await page.keyboard.press('Tab');
    await frames(page);
    const hit = await page.evaluate(`(${predicateSource})(document.activeElement)`);
    if (hit) return i;
  }
  return 0;
}

const active = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return {
      tag: el?.tagName,
      name: el?.getAttribute('name'),
      text: el?.textContent?.trim(),
      connected: el?.isConnected,
    };
  });

// Exit animations keep a part mounted until they end; wait for it to hide (Ark presence), up to 2 s.
async function waitHidden(page, selector) {
  await page
    .waitForFunction((s) => { const el = document.querySelector(s); return !el || !el.checkVisibility(); }, selector, { timeout: 2000 })
    .catch(() => {});
  await frames(page);
}

const visible = (page, selector) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    return Boolean(el && el.checkVisibility({ visibilityProperty: true, opacityProperty: false }));
  }, selector);

async function ssr() {
  const html = await (await fetch(url)).text();
  const labels = ['Email notifications', 'Open details', 'Email', 'Save draft', 'Priority', 'Actions'];
  const missing = labels.filter((l) => !html.includes(l));
  const hk = (html.match(/_hk=/g) ?? []).length;
  check('ssr', 'labels in HTML', missing.length === 0, missing.join(', '));
  check('ssr', '_hk keys and _$HY script', hk > 0 && html.includes('_$HY'), `${hk} _hk`);
}

async function hydration(page) {
  await fresh(page);
  check('hydration', 'flag set', await page.evaluate(() => document.documentElement.dataset.hydrated === 'true'));
}

async function switchDrill(page) {
  await fresh(page);
  const presses = await tabTo(page, `(el) => el?.tagName === 'INPUT' && !!el.closest('[data-testid=switch-root]')`);
  check('switch', 'Tab reaches', presses > 0, `${presses} press(es)`);
  if (!presses) return;
  await page.keyboard.press('Space');
  await frames(page);
  const on = await page.evaluate(() => {
    const root = document.querySelector('[data-testid=switch-root]');
    const input = root.querySelector('input');
    return { checked: input.checked, state: root.getAttribute('data-state'), still: document.activeElement === input };
  });
  check('switch', 'Space checks; root reports checked', on.checked && on.state === 'checked', JSON.stringify(on));
  const focusState = await page.evaluate(() => {
    const root = document.querySelector('[data-testid=switch-root]');
    return [root, ...root.querySelectorAll('*')]
      .filter((el) => el.hasAttribute('data-focus-visible') || el.hasAttribute('data-focus'))
      .map((el) => `${el.tagName.toLowerCase()}${el.hasAttribute('data-focus-visible') ? '[data-focus-visible]' : '[data-focus]'}`);
  });
  check('switch', 'keyboard focus state exposed', focusState.length > 0, focusState.join(' '));
  check('switch', 'focus kept on the input', on.still, JSON.stringify(await active(page)));
  await page.keyboard.press('Space');
  await frames(page);
  const off = await page.evaluate(() => document.querySelector('[data-testid=switch-root] input').checked);
  check('switch', 'Space unchecks', !off);
}

async function dialogDrill(page, key) {
  const g = `dialog (${key})`;
  await fresh(page);
  const trigger = `(el) => el?.tagName === 'BUTTON' && el.textContent.trim() === 'Open details'`;
  const before = await page.evaluate(() => {
    const t = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open details');
    return { popup: t.getAttribute('aria-haspopup'), expanded: t.getAttribute('aria-expanded') };
  });
  check(g, 'aria-haspopup=dialog, aria-expanded=false', before.popup === 'dialog' && before.expanded === 'false', JSON.stringify(before));
  const presses = await tabTo(page, trigger);
  check(g, 'Tab reaches trigger', presses > 0, `${presses} press(es)`);
  if (!presses) return;
  await page.keyboard.press(key);
  await page.waitForTimeout(150);
  await frames(page);
  const open = await page.evaluate(() => {
    const d = document.querySelector('[role=dialog]');
    const t = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open details');
    const labelled = d?.getAttribute('aria-labelledby');
    const name = labelled ? document.getElementById(labelled)?.textContent.trim() : d?.getAttribute('aria-label');
    return {
      present: Boolean(d && d.checkVisibility()),
      name,
      expanded: t.getAttribute('aria-expanded'),
      inside: Boolean(d && d.contains(document.activeElement)),
    };
  });
  check(g, `${key} opens dialog named "Details"`, open.present && open.name === 'Details', JSON.stringify(open));
  check(g, 'aria-expanded=true and focus inside', open.expanded === 'true' && open.inside, JSON.stringify(open));
  const visited = [];
  let escaped = false;
  for (const k of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(k);
    await frames(page);
    const s = await page.evaluate(() => {
      const d = document.querySelector('[role=dialog]');
      const el = document.activeElement;
      return { inside: Boolean(d?.contains(el)), id: el?.getAttribute('name') ?? el?.textContent.trim() };
    });
    if (!s.inside) escaped = true;
    visited.push(s.id);
  }
  const set = [...new Set(visited)].sort();
  check(g, 'focus trapped: 6 Tab + 3 Shift+Tab visit only Note and Close', !escaped && set.join(',') === 'Close,note', visited.join(','));
  const layer = await page.evaluate(() =>
    [...document.querySelectorAll('body *')].some((el) => {
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed') return false;
      const r = el.getBoundingClientRect();
      return r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight;
    }),
  );
  check(g, 'fixed layer covers the viewport', layer);
  await page.keyboard.press('Escape');
  await waitHidden(page, '[role=dialog]');
  const closed = await page.evaluate(() => {
    const d = document.querySelector('[role=dialog]');
    const t = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open details');
    return { gone: !d || !d.checkVisibility(), focusOnTrigger: document.activeElement === t, expanded: t.getAttribute('aria-expanded') };
  });
  check(g, 'Escape closes, focus returns, aria-expanded=false', closed.gone && closed.focusOnTrigger && closed.expanded === 'false', JSON.stringify(closed));
}

async function fieldDrill(page) {
  await fresh(page);
  const presses = await tabTo(page, `(el) => el?.getAttribute('name') === 'email'`);
  check('field', 'Tab reaches input', presses > 0, `${presses} press(es)`);
  if (!presses) return;
  const state = () =>
    page.evaluate(() => {
      const i = document.querySelector('input[name=email]');
      const err = [...document.querySelectorAll('body *')].find(
        (el) => el.children.length === 0 && el.textContent.trim() === 'Enter a valid email address.',
      );
      const errVisible = Boolean(err && err.checkVisibility());
      const described = (i.getAttribute('aria-describedby') ?? '').split(/\s+/);
      return { errVisible, invalid: i.getAttribute('aria-invalid'), linked: Boolean(err?.id && described.includes(err.id)), connected: i.isConnected };
    });
  await page.keyboard.type('bad');
  await page.keyboard.press('Tab');
  await frames(page);
  const bad = await state();
  check('field', 'invalid: error shown, aria-invalid, describedby', bad.errVisible && bad.invalid === 'true' && bad.linked, JSON.stringify(bad));
  await page.locator('input[name=email]').focus();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('ana@example.com');
  await page.keyboard.press('Tab');
  await frames(page);
  const good = await state();
  check('field', 'valid: all three reset', !good.errVisible && good.invalid !== 'true' && !good.linked, JSON.stringify(good));
}

async function toastDrill(page) {
  await fresh(page);
  const presses = await tabTo(page, `(el) => el?.tagName === 'BUTTON' && el.textContent.trim() === 'Save draft'`);
  check('toast', 'Tab reaches Save draft', presses > 0, `${presses} press(es)`);
  if (!presses) return;
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const shown = await page.evaluate(() => {
    const title = [...document.querySelectorAll('body *')].find((el) => el.children.length === 0 && el.textContent.trim() === 'Draft saved');
    const live = title?.closest('[aria-live],[role=status],[role=alert],[role=log]');
    return { shown: Boolean(title?.checkVisibility()), live: live ? `${live.tagName.toLowerCase()}[${live.getAttribute('role') ?? ''}|${live.getAttribute('aria-live') ?? ''}]` : null };
  });
  check('toast', 'Enter shows toast in a live region', shown.shown && shown.live, JSON.stringify(shown));
  await page.keyboard.press(toastHotkey);
  await frames(page);
  const region = await page.evaluate(() => {
    const title = [...document.querySelectorAll('body *')].find((el) => el.children.length === 0 && el.textContent.trim() === 'Draft saved');
    const group = title?.closest('[role=region]') ?? title?.parentElement?.parentElement;
    return { inside: Boolean(group && (group === document.activeElement || group.contains(document.activeElement))), active: document.activeElement?.tagName };
  });
  check('toast', `${toastHotkey} moves focus into the toast region`, region.inside, JSON.stringify(region));
  let reached = 0;
  for (let i = 1; i <= 4 && !reached; i++) {
    await page.keyboard.press('Tab');
    await frames(page);
    if (await page.evaluate(() => document.activeElement?.textContent.trim() === 'Dismiss')) reached = i;
  }
  check('toast', 'Tab reaches Dismiss', reached > 0, `${reached} press(es)`);
  if (!reached) return;
  await page.keyboard.press('Enter');
  let gone = false;
  for (let i = 0; i < 30 && !gone; i++) {
    await page.waitForTimeout(100);
    gone = await page.evaluate(
      () => ![...document.querySelectorAll('body *')].some((el) => el.children.length === 0 && el.textContent.trim() === 'Draft saved' && el.checkVisibility()),
    );
  }
  check('toast', 'Enter removes the toast', gone);
}

async function selectDrill(page) {
  await fresh(page);
  const info = () =>
    page.evaluate(() => {
      const t = document.querySelector('[data-testid=select-trigger]');
      const names = (t.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent.trim()).filter(Boolean);
      const lb = document.querySelector('[role=listbox]');
      const hl = document.querySelector('[role=option][data-highlighted]');
      return {
        name: names.join(' '),
        expanded: t.getAttribute('aria-expanded'),
        listbox: Boolean(lb && lb.checkVisibility()),
        highlighted: hl?.textContent.trim() ?? null,
        value: t.textContent.trim(),
        output: document.querySelector('[data-testid=priority]').textContent,
        focusOnTrigger: document.activeElement === t,
      };
    });
  const named = await info();
  check('select', 'trigger named by "Priority"', named.name.includes('Priority'), named.name);
  const presses = await tabTo(page, `(el) => el?.getAttribute('data-testid') === 'select-trigger'`);
  check('select', 'Tab reaches trigger', presses > 0, `${presses} press(es)`);
  if (!presses) return;
  await page.keyboard.press('Enter');
  await frames(page);
  const opened = await info();
  check('select', 'Enter opens a visible listbox, aria-expanded=true', opened.listbox && opened.expanded === 'true', JSON.stringify(opened));
  let s = opened;
  for (let i = 0; i < 3 && s.highlighted !== 'Medium'; i++) {
    await page.keyboard.press('ArrowDown');
    await frames(page);
    s = await info();
  }
  check('select', 'ArrowDown reaches "Medium"', s.highlighted === 'Medium', JSON.stringify(s));
  await page.keyboard.press('Enter');
  await waitHidden(page, '[role=listbox]');
  const picked = await info();
  check(
    'select',
    'Enter selects, closes, shows value, onChange, focus back',
    !picked.listbox && picked.value.includes('Medium') && picked.output === 'medium' && picked.focusOnTrigger,
    JSON.stringify(picked),
  );
  await page.keyboard.press('Enter');
  await frames(page);
  await page.keyboard.press('Escape');
  await waitHidden(page, '[role=listbox]');
  const esc = await info();
  check('select', 'Escape closes, keeps value, returns focus', !esc.listbox && esc.value.includes('Medium') && esc.focusOnTrigger, JSON.stringify(esc));
}

async function menuDrill(page) {
  await fresh(page);
  const info = () =>
    page.evaluate(() => {
      const t = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Actions');
      const m = document.querySelector('[role=menu]');
      const hl = document.querySelector('[role=menuitem][data-highlighted]');
      return {
        popup: t.getAttribute('aria-haspopup'),
        menu: Boolean(m && m.checkVisibility()),
        highlighted: hl?.textContent.trim() ?? null,
        output: document.querySelector('[data-testid=action]').textContent,
        focusOnTrigger: document.activeElement === t,
      };
    });
  const first = await info();
  check('menu', 'aria-haspopup is menu or true', ['menu', 'true'].includes(first.popup), first.popup);
  const presses = await tabTo(page, `(el) => el?.tagName === 'BUTTON' && el.textContent.trim() === 'Actions'`);
  check('menu', 'Tab reaches trigger', presses > 0, `${presses} press(es)`);
  if (!presses) return;
  await page.keyboard.press('Enter');
  await frames(page);
  const opened = await info();
  check('menu', 'Enter opens role=menu with "Edit" highlighted', opened.menu && opened.highlighted === 'Edit', JSON.stringify(opened));
  await page.keyboard.press('ArrowDown');
  await frames(page);
  const down = await info();
  check('menu', 'ArrowDown highlights "Duplicate"', down.highlighted === 'Duplicate', JSON.stringify(down));
  await page.keyboard.press('Enter');
  await waitHidden(page, '[role=menu]');
  const picked = await info();
  check('menu', 'Enter fires onSelect, closes, returns focus', picked.output === 'duplicate' && !picked.menu && picked.focusOnTrigger, JSON.stringify(picked));
  await page.keyboard.press('Enter');
  await frames(page);
  await page.keyboard.press('Escape');
  await waitHidden(page, '[role=menu]');
  const esc = await info();
  check('menu', 'Escape closes and returns focus', !esc.menu && esc.focusOnTrigger, JSON.stringify(esc));
}

const browser = await chromium.launch({
  executablePath: chrome,
  headless: true,
  args: ['--use-mock-keychain', '--password-store=basic'],
});
try {
  const page = await browser.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleMessages.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleMessages.push(`pageerror: ${e.message}`));
  await ssr();
  await hydration(page);
  await switchDrill(page);
  await dialogDrill(page, 'Enter');
  await dialogDrill(page, 'Space');
  await fieldDrill(page);
  await toastDrill(page);
  await selectDrill(page);
  await menuDrill(page);
  check('hydration', 'no console errors or warnings', consoleMessages.length === 0, consoleMessages.slice(0, 5).join(' | '));
} finally {
  await browser.close();
}

const groups = [...new Set(results.map((r) => r.group))];
for (const g of groups) {
  const rs = results.filter((r) => r.group === g);
  console.log(`${rs.every((r) => r.ok) ? 'PASS' : 'FAIL'}  ${g}`);
  for (const r of rs) console.log(`   ${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.detail ? `  — ${r.detail}` : ''}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
