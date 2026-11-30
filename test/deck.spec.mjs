// End-to-end tests for the engine, run against a deck opened from file://.
// The deck is template.html unless DECK names another one, so the same suite can check any deck built on the engine.
// Every test runs offline: requests that are not file:// are aborted, as on a laptop without Wi-Fi.
import { test as base, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const deck = path.resolve(process.env.DECK || 'template.html');
const url = pathToFileURL(deck).href;
// the name the edit prompt gives the deck
const fileName = path.basename(deck) === 'index.html' ? path.basename(path.dirname(deck)) + '/index.html' : path.basename(deck);

const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route(/^https?:/, r => r.abort());
    await page.goto(url);
    await use(page);
    expect(errors).toEqual([]);
  },
});

// selectors
const HEADING = '.slide.current :is(h1, h2)';
const CUR = '.slide.current';
// the first <h1> on a slide, not in the layouts before them
const FIRST_H1 = /(?<=<div id="stage">[\s\S]*?)<h1>[\s\S]*?<\/h1>/;
const LAYOUTS = /<template data-deck="layouts">[\s\S]*?<\/template>\n/;
const hasLayouts = LAYOUTS.test(readFileSync(deck, 'utf8'));
const hasLangs = /<html[^>]*\bdata-langs="\S+\s+\S/.test(readFileSync(deck, 'utf8'));

// fixtures
// known slides, put in front of the deck under test (openKnown)
const KNOWN = `<section class="slide">
  <h2>Heading here</h2>
  <p class="t">Some <code>inline</code> text
    over two lines</p>
  <ul>
    <li>One</li>
    <li>Two</li>
    <li>Three</li>
  </ul>
  <div class="term">$ <span class="b">make</span> deck</div>
  <div class="cols"><div class="stat"><span class="n">42</span><span class="l">Things</span></div></div>
  <div class="s-notes"><p>Say this</p></div>
</section>
<section class="slide">
  <h2>No notes yet</h2>
</section>
`;
// slides that replace those of the deck under test (openOnly)
const LABELLED = `<!-- first -->
<section class="slide">
  <h2>A</h2>
</section>

<!-- second -->
<section class="slide dark">
  <h2>B</h2>
</section>

<!-- third -->
<section class="slide">
  <h2>C</h2>
</section>`;
// a slide with controls of its own, put in front of the deck under test
const CONTROLS = `<section class="slide">
  <h2>Controls</h2>
  <input type="text">
  <select><option>One</option><option>Two</option></select>
  <details><summary>More</summary><p>Hidden</p></details>
</section>
`;
// the first, the middle and the last slide are skipped
const SKIPPING = ['A', 'B', 'C', 'D', 'E'].map((h, k) => `<section class="slide"${k % 2 ? '' : ' data-skip'}>\n  <h2>${h}</h2>\n</section>`).join('\n\n');
const FOUR = ['A', 'B', 'C', 'D'].map(h => `<section class="slide">\n  <h2>${h}</h2>\n  <p>Text ${h}</p>\n</section>`).join('\n\n');
const firstSlide = (html, section) => html.replace(/<div id="stage">\s*\n/, m => m + section);
const tempFile = html => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'deck-')), path.basename(deck));
  writeFileSync(file, html);
  return file;
};

// reading the deck
const current = page => page.evaluate(() => [...document.querySelectorAll('.slide')].findIndex(s => s.classList.contains('current')));
const builtOn = page => page.locator('.slide.current .build.on').count();
// the slides, and the first slides that exercise manual builds, timed builds and a layout of their own
async function info(page) {
  const slides = await page.evaluate(() => [...document.querySelectorAll('.slide')].map(s => ({
    builds: s.querySelectorAll('.build').length,
    details: s.querySelectorAll('.detail').length,
    auto: s.dataset.auto === undefined ? null : +s.dataset.auto || 500,
    divider: s.classList.contains('divider'),
  })));
  const manual = slides.findIndex((s, k) => k > 0 && s.builds >= 2 && s.auto === null && slides[k + 1] && slides[k + 1].auto === null);
  const auto = slides.findIndex(s => s.builds >= 2 && s.auto !== null);
  // the pages a print gives: one per slide, and one per detail after its slide
  const pages = slides.reduce((sum, s) => sum + 1 + s.details, 0);
  return { slides, n: slides.length, pages, manual, auto, divider: slides.findIndex(s => s.divider) };
}
const heads = page => page.evaluate(() => [...document.querySelectorAll('#stage > .slide')].map(s => s.querySelector('h1, h2')?.textContent));
const items = page => page.locator(`${CUR} li`).allTextContents();
const counts = page => page.locator('.e-thumb-count').evaluateAll(all => all.map(c => c.hidden ? 0 : +c.textContent));
const layoutsIn = page => page.evaluate(() => [...document.querySelector('template[data-deck="layouts"]').content.children].map(s => ({ name: s.dataset.layout, classes: s.className })));
// the slides in a saved file; the engine's tag is also named in a comment in the head, so with its line end
const stageOf = html => html.slice(html.indexOf('<div id="stage">'), html.indexOf('<script data-deck="engine">\n'));
const parsed = (page, html) => page.evaluate(h => new DOMParser().parseFromString(h, 'text/html').documentElement.outerHTML.replace(/\s*<\/body>/, '</body>'), html);
// the buttons of a part of the chrome that lack an icon or a name; A− / A+, the slide labels and the levels are text by design
const unmarked = (page, selector) => page.locator(selector).evaluateAll(all => all
  .filter(b => !b.matches('.p-size button, .e-go, .e-slide, .e-crumb') && !(b.querySelector('svg') && (b.getAttribute('aria-label') || b.textContent.trim())))
  .map(b => b.outerHTML.slice(0, 80)));
const near = (a, b) => { for (const k of ['x', 'y', 'width', 'height']) expect(Math.abs(a[k] - b[k])).toBeLessThan(2); };

// the pointer
async function centre(page, selector) {
  const b = await page.locator(selector).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
// a point on the background of the current slide, in window coordinates
const emptySpot = page => page.evaluate(() => {
  const slide = document.querySelector('.slide.current'), r = slide.getBoundingClientRect();
  for (let y = r.top + 4; y < r.bottom; y += 16) for (let x = r.left + 4; x < r.right; x += 16)
    if (document.elementsFromPoint(x, y).find(e => slide.contains(e)) === slide) return { x, y };
});
const clickOn = async (page, selector) => { const c = await centre(page, selector); await page.mouse.click(c.x, c.y); };
const typeIn = async (page, selector) => {
  const c = await centre(page, selector);
  await page.mouse.dblclick(c.x, c.y);
  await expect(page.locator(selector)).toHaveAttribute('contenteditable', 'plaintext-only');
};
// press a thumbnail and let go on the top or bottom edge of another; `during` runs before letting go
async function dragThumb(page, from, to, edge = 'top', during = async () => {}) {
  const a = await page.locator('.e-thumb-frame').nth(from).boundingBox(), b = await page.locator('.e-thumb-frame').nth(to).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + (edge === 'top' ? 4 : b.height - 4), { steps: 5 });
  await during();
  await page.mouse.up();
}

// opening a deck and its views
// open slide n as a reload lands on it: the engine keeps the current slide in sessionStorage
async function goTo(page, n) {
  await page.evaluate(n => sessionStorage.setItem('deck:' + location.pathname, n), n);
  await page.reload();
  expect(await current(page)).toBe(n);
}
// a stand-in for the Screen Wake Lock API in every window: what is asked for ends up in window.woke
async function fakeWakeLock(page, refuse = false) {
  await page.context().addInitScript(refuse => {
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: type => {
      window.woke = [...window.woke || [], type];
      return refuse ? Promise.reject(new DOMException('refused', 'NotAllowedError')) : Promise.resolve({});
    } } });
  }, refuse);
  await page.reload();
}
// the presenter view, offline like the deck; `open` is what opens it, S unless given
async function openPresenter(page, open = () => page.keyboard.press('s')) {
  const [pv] = await Promise.all([page.waitForEvent('popup'), open()]);
  await pv.route(/^https?:/, r => r.abort());
  return pv;
}
// the edit view, in the mode where a click on the slide suggests a change
async function openSuggest(page) {
  await page.keyboard.press('e');
  await page.locator('.e-mode-suggest').click();
}
async function openKnown(page) {
  await page.goto(pathToFileURL(tempFile(firstSlide(readFileSync(deck, 'utf8'), KNOWN))).href);
  await page.keyboard.press('e');
  await expect(page.locator('#edit')).toBeVisible();
}
async function openOnly(page, slides) {
  const html = readFileSync(deck, 'utf8').replace(/<div id="stage">[\s\S]*?<\/div>\s*<script data-deck="engine">/,
    `<div id="stage">\n\n${slides}\n\n</div>\n\n<script data-deck="engine">`);
  await page.goto(pathToFileURL(tempFile(html)).href);
  await page.keyboard.press('e');
  await expect(page.locator('#edit')).toBeVisible();
}
// reopen the saved suggestions on a changed copy of the deck, as after an agent has edited it
async function reopenChanged(page, change, edit = s => s) {
  const saved = await page.evaluate(() => localStorage.getItem('deck:edit:' + location.pathname));
  const file = tempFile(change(readFileSync(deck, 'utf8')));
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(s => localStorage.setItem('deck:edit:' + location.pathname, s), JSON.stringify(edit(JSON.parse(saved))));
  await page.reload();
  await openSuggest(page);
}

// suggestions
// suggest a change to the element under a selector of the current slide
async function suggest(page, selector, note) {
  await clickOn(page, selector);
  await page.keyboard.type(note);
  await page.keyboard.press('Enter');
}
// a suggestion on an element of the current slide, and back to Edit
async function suggestOn(page, selector, note) {
  await page.locator('.e-mode-suggest').click();
  await suggest(page, selector, note);
  await page.locator('.e-mode-edit').click();
}
const copied = async page => {
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: t => { window.copied = t; return Promise.resolve(); } },
  }));
  await page.locator('.e-copy').click();
  return page.evaluate(() => window.copied);
};

// edits
// type at the end of the heading of the current slide, and keep it
async function retype(page, text) {
  await typeIn(page, `${CUR} h2`);
  await page.keyboard.press('End');
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}
const undoKey = page => page.keyboard.press('ControlOrMeta+z');
// a Clear wants a second click
async function clearEdits(page) {
  await page.locator('.e-clear-edits').click();
  await page.locator('.e-clear-edits').click();
}
const rowsSaid = page => page.locator('.e-change .e-note');
const rowSaying = (page, what) => page.locator('.e-change').filter({ has: page.locator('.e-note', { hasText: new RegExp(`^${what}$`) }) });
// × on a row of the unsaved edits
async function pressRowX(row) {
  await row.hover();
  await row.locator('.e-change-del').click();
}
const removeRow = (page, n) => pressRowX(page.locator('.e-change').nth(n));

// slides and their thumbnails
// New slide, choosing the layout if the deck has more than one
const newSlide = async (page, layout = 'Content') => {
  await page.locator('.e-do-add').click();
  if (await page.locator('#edit-layouts').isVisible()) await page.locator('#edit-layouts').getByRole('button', { name: layout, exact: true }).click();
};
const deleteSlide = async (page, n) => {
  await page.locator('.e-thumb').nth(n).hover();
  await page.locator('.e-thumb').nth(n).locator('.e-thumb-del').click();
};
const thumbSlide = (page, n) => page.frameLocator(`.e-thumb:nth-child(${n + 1}) iframe`).locator('.slide.current');
const previewOf = (page, n) => page.frameLocator(`#edit-layouts button:nth-child(${n + 1}) iframe`).locator('.slide.current');

// saving and leaving
// a stand-in for the browser's file dialog: what is written ends up in window.saved
async function fakeDialog(page) {
  await page.addInitScript(() => {
    window.showSaveFilePicker = async () => {
      window.asked = (window.asked || 0) + 1;
      return { createWritable: async () => ({ write: async t => { window.saved = t; }, close: async () => {} }) };
    };
  });
  await page.reload();
}
// Save opens its menu; Save there writes the deck
async function clickSave(page) {
  await page.locator('.e-save').click();
  await page.locator('.e-save-go').click();
}
async function save(page) {
  await clickSave(page);
  await expect(page.locator('.e-save')).toHaveText('Saved');
  await expect(page.locator('.e-save')).toHaveText('Save', { timeout: 4000 });
  return page.evaluate(() => window.saved);
}
// the dialogs the page opens, each accepted
const recordDialogs = page => {
  const dialogs = [];
  page.on('dialog', d => { dialogs.push(d.type()); d.accept(); });
  return dialogs;
};

test.describe('slide view', () => {
  test('opens on the first slide, numbered', async ({ page }) => {
    const { n } = await info(page);
    expect(await current(page)).toBe(0);
    await expect(page.locator('.slide.current .counter')).toHaveText(`1 / ${n}`);
  });

  test('→ reveals the builds one at a time, then moves to the next slide', async ({ page }) => {
    const { slides, manual } = await info(page);
    expect(manual).toBeGreaterThan(0);
    await goTo(page, manual);
    expect(await builtOn(page)).toBe(0);
    for (let k = 1; k <= slides[manual].builds; k++) {
      await page.keyboard.press('ArrowRight');
      expect(await builtOn(page)).toBe(k);
    }
    await page.keyboard.press('Space');
    expect(await current(page)).toBe(manual + 1);
  });

  test('← undoes builds, then goes back to the previous slide fully built', async ({ page }) => {
    const { slides, manual } = await info(page);
    await goTo(page, manual);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    expect(await builtOn(page)).toBe(1);
    await goTo(page, manual + 1);
    await page.keyboard.press('ArrowLeft');
    expect(await current(page)).toBe(manual);
    expect(await builtOn(page)).toBe(slides[manual].builds);
  });

  test('↓ and ↑ skip whole slides with every build shown; Home and End jump to the ends', async ({ page }) => {
    const { slides, n, manual } = await info(page);
    await goTo(page, manual - 1);
    await page.keyboard.press('ArrowDown');
    expect(await current(page)).toBe(manual);
    expect(await builtOn(page)).toBe(slides[manual].builds);
    await page.keyboard.press('ArrowUp');
    expect(await current(page)).toBe(manual - 1);
    await page.keyboard.press('End');
    expect(await current(page)).toBe(n - 1);
    await page.keyboard.press('Home');
    expect(await current(page)).toBe(0);
  });

  test('data-auto reveals the builds by themselves, and a key takes over', async ({ page }) => {
    const { slides, auto } = await info(page);
    expect(auto).toBeGreaterThanOrEqual(0);
    const { builds, auto: delay } = slides[auto];
    await page.clock.install();
    await goTo(page, auto);
    expect(await builtOn(page)).toBe(0);
    await page.clock.runFor(delay);
    expect(await builtOn(page)).toBe(1);
    await page.clock.runFor(delay * (builds - 1));
    expect(await builtOn(page)).toBe(builds);

    await goTo(page, auto);
    await page.clock.runFor(delay);
    await page.keyboard.press('ArrowLeft');
    expect(await builtOn(page)).toBe(0);
    await page.clock.runFor(delay * builds * 2);
    expect(await builtOn(page)).toBe(0);
  });

  test('a reload lands on the same slide', async ({ page }) => {
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.reload();
    expect(await current(page)).toBe(2);
  });

  test('only the current slide shows, each in its own layout', async ({ page }) => {
    const { n, divider } = await info(page);
    for (let k = 0; k < n; k++) {
      const shown = await page.evaluate(() => [...document.querySelectorAll('.slide')]
        .map((s, k) => getComputedStyle(s).display !== 'none' ? k : -1).filter(k => k >= 0));
      expect(shown).toEqual([k]);
      if (k === divider) expect(await page.locator('.slide.current').evaluate(s => getComputedStyle(s).display)).toBe('flex');
      await page.keyboard.press('ArrowDown');
    }
  });

  test('the slide view has no notes or timer of its own', async ({ page }) => {
    await expect(page.locator('#notes')).toBeHidden();
    await expect(page.locator('#timer')).toHaveCount(0);
  });

  test('a click on the right goes forward, on the left back', async ({ page }) => {
    const vw = page.viewportSize().width;
    await page.mouse.click(vw * 0.9, 200);
    expect(await current(page)).toBe(1);
    await page.mouse.click(vw * 0.1, 200);
    expect(await current(page)).toBe(0);
  });

  test('print shows every slide with all builds, one page per slide and per detail', async ({ page }) => {
    const { pages } = await info(page);
    await page.emulateMedia({ media: 'print' });
    const state = await page.evaluate(() => ({
      hidden: [...document.querySelectorAll('.slide')].filter(s => getComputedStyle(s).display === 'none').length,
      faint: [...document.querySelectorAll('.build')].filter(b => getComputedStyle(b).opacity !== '1').length,
    }));
    expect(state).toEqual({ hidden: 0, faint: 0 });
    const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(pages);
  });

  test('a slide with data-skip is passed over, not counted and not printed', async ({ page }) => {
    await openOnly(page, SKIPPING);
    await page.keyboard.press('Escape');
    // the deck opens on the first slide that is not skipped, also after a reload
    expect(await current(page)).toBe(1);
    await page.reload();
    expect(await current(page)).toBe(1);
    await expect(page.locator('.slide .counter')).toHaveText(['', '1 / 2', '', '2 / 2', '']);
    await page.keyboard.press('ArrowRight');
    expect(await current(page)).toBe(3);
    // the last slide shown is where the deck ends
    await page.keyboard.press('ArrowRight');
    expect(await current(page)).toBe(3);
    await page.keyboard.press('ArrowLeft');
    expect(await current(page)).toBe(1);
    await page.keyboard.press('ArrowLeft');
    expect(await current(page)).toBe(1);
    await page.keyboard.press('ArrowDown');
    expect(await current(page)).toBe(3);
    await page.keyboard.press('ArrowUp');
    expect(await current(page)).toBe(1);
    await page.keyboard.press('End');
    expect(await current(page)).toBe(3);
    await page.keyboard.press('Home');
    expect(await current(page)).toBe(1);

    await page.emulateMedia({ media: 'print' });
    expect(await page.evaluate(() => [...document.querySelectorAll('.slide')].map(s => getComputedStyle(s).display === 'none'))).toEqual([true, false, true, false, true]);
    const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(2);
  });

  test('the only network request is the Google Fonts stylesheet', async ({ page }) => {
    const remote = [];
    page.on('request', r => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:')) remote.push(new URL(r.url()).host); });
    await page.reload();
    await page.keyboard.press('End');
    expect([...new Set(remote)].filter(h => h !== 'fonts.googleapis.com')).toEqual([]);
  });

  test('near the bottom-left corner, the slide view shows buttons with the pencil in the middle', async ({ page }) => {
    const size = page.viewportSize();
    const controls = page.locator('#deck-controls');
    await expect(controls).toHaveCSS('opacity', '0');
    await expect(controls).toHaveCSS('pointer-events', 'none');
    await page.mouse.move(size.width / 2, size.height / 2);
    await expect(controls).toHaveCSS('opacity', '0');

    // close to the corner they appear, in this order, as icons with names
    await page.mouse.move(120, size.height - 60);
    await expect(controls).toHaveCSS('opacity', '1');
    // and Language, in a deck with languages
    const names = ['Back', 'Presenter view', 'Edit view', ...hasLangs ? ['Language'] : [], 'Keyboard shortcuts', 'Forward'];
    await expect(controls.locator('button')).toHaveCount(names.length);
    await expect(controls.locator('button svg')).toHaveCount(names.length);
    expect(await controls.locator('button').evaluateAll(all => all.map(b => b.getAttribute('aria-label')))).toEqual(names);

    // forward and back step like the arrow keys, and leave the slide click alone
    const { slides, manual } = await info(page);
    await goTo(page, manual);
    await page.mouse.move(120, size.height - 60);
    await controls.locator('.c-fwd').click();
    expect(await builtOn(page)).toBe(1);
    expect(await current(page)).toBe(manual);
    await controls.locator('.c-back').click();
    expect(await builtOn(page)).toBe(0);
    expect(slides[manual].builds).toBeGreaterThan(1);
    await page.keyboard.press('ArrowRight');  // the buttons took no focus: the keys still steer
    expect(await builtOn(page)).toBe(1);

    // moving away hides them again
    await page.mouse.move(size.width / 2, size.height / 2);
    await expect(controls).toHaveCSS('opacity', '0');

    // the pencil opens the edit view, where they are gone; leaving brings them back
    await page.mouse.move(120, size.height - 60);
    await controls.locator('.c-edit').click();
    await expect(page.locator('#edit')).toBeVisible();
    await expect(controls).toBeHidden();
    await page.keyboard.press('e');
    await expect(controls).toHaveCSS('opacity', '1');

    const pv = await openPresenter(page, () => controls.locator('.c-present').click());
    expect(pv.url()).toContain('?presenter');
  });

  test('the help button shows the shortcuts until they are dismissed', async ({ page }) => {
    const size = page.viewportSize();
    const controls = page.locator('#deck-controls'), help = page.locator('#deck-help'), button = page.locator('.c-help');
    await expect(help).toBeHidden();
    await page.mouse.move(120, size.height - 60);
    await button.click();
    await expect(help).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    for (const text of ['Next', 'Previous', 'Fullscreen', 'Print to PDF', 'Presenter view', 'Edit view'])
      await expect(help).toContainText(text);
    await expect(help).not.toContainText('Timer');
    await expect(help).not.toContainText('Speaker notes');
    // it fits in the window, and the theme's styling of keys and lists stays out of it
    const b = await help.boundingBox();
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(size.width);

    // it stays when the pointer moves away, and so do the buttons
    await page.mouse.move(size.width / 2, size.height / 2);
    await expect(help).toBeVisible();
    await expect(controls).toHaveCSS('opacity', '1');

    // a click elsewhere only dismisses it: the deck does not advance
    await page.mouse.click(size.width * .9, 200);
    await expect(help).toBeHidden();
    expect(await current(page)).toBe(0);
    await expect(controls).toHaveCSS('opacity', '0');

    // the button toggles it, Esc closes it, and a click on it leaves it open
    await page.mouse.move(120, size.height - 60);
    await button.click();
    await help.click();
    await expect(help).toBeVisible();
    await button.click();
    await expect(help).toBeHidden();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await button.click();
    await page.keyboard.press('Escape');
    await expect(help).toBeHidden();

    // the arrows still steer with it open; the edit view closes it
    await button.click();
    await page.keyboard.press('ArrowDown');
    expect(await current(page)).toBe(1);
    await page.locator('.c-edit').click();
    await expect(help).toBeHidden();
    await page.keyboard.press('e');
    await expect(help).toBeHidden();
  });

  test('the corner buttons are only in the slide view: not in the presenter, its panes or print', async ({ page }) => {
    const pv = await openPresenter(page);
    await expect(pv.locator('.p-fwd')).toBeVisible();
    await expect(pv.locator('#deck-controls')).toHaveCount(0);
    await expect(pv.frameLocator('.p-slide iframe').locator('#deck-controls')).toHaveCount(0);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#deck-controls')).toBeHidden();
  });

  test('the lines of a table revealed row by row appear with their rows', async ({ page }) => {
    const { manual } = await info(page);
    await goTo(page, manual);
    const table = page.locator('.slide.current table');
    test.skip(!await table.locator('tr.build').count(), 'this deck has no table built row by row');
    // before the first press, the slide looks exactly as it does without the table
    const before = await page.screenshot();
    await table.evaluate(t => { t.style.visibility = 'hidden'; });
    expect(before.equals(await page.screenshot())).toBe(true);
  });

  test('the title card animates, except in the edit view, for reduced motion and in print', async ({ page }) => {
    const title = page.locator('.slide.title h1');
    test.skip(!await title.count(), 'this deck has no title card');
    const name = () => title.evaluate(s => getComputedStyle(s).animationName);
    await expect.poll(name).toBe('rise');
    await page.keyboard.press('e');
    await expect.poll(name).toBe('none');
    await page.keyboard.press('e');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(name).toBe('none');
    await page.emulateMedia({ reducedMotion: 'no-preference', media: 'print' });
    await expect.poll(name).toBe('none');
  });

  test('builds appear at once for reduced motion', async ({ page }) => {
    const { manual } = await info(page);
    await goTo(page, manual);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.locator(`${CUR} .build`).first().evaluate(b => getComputedStyle(b).transitionDuration)).toBe('0s');
  });

  test('keys typed in a field or a list on a slide are not the deck\'s', async ({ page }) => {
    await page.goto(pathToFileURL(tempFile(firstSlide(readFileSync(deck, 'utf8'), CONTROLS))).href);
    await page.locator(`${CUR} input`).focus();
    await page.keyboard.type('a f b');
    await expect(page.locator(`${CUR} input`)).toHaveValue('a f b');
    await page.locator(`${CUR} select`).evaluate(s => s.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    expect(await current(page)).toBe(0);
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
  });

  test('a click on a control of a slide does not move the deck', async ({ page }) => {
    await page.goto(pathToFileURL(tempFile(firstSlide(readFileSync(deck, 'utf8'), CONTROLS))).href);
    await page.locator(`${CUR} input`).click();
    await page.locator(`${CUR} summary`).click();
    expect(await current(page)).toBe(0);
    await expect(page.locator(`${CUR} details p`)).toBeVisible();
  });

  test('the deck and the presenter view keep the screen awake, again after the tab was hidden', async ({ page }) => {
    await fakeWakeLock(page);
    const woke = w => w.evaluate(() => window.woke);
    expect(await woke(page)).toEqual(['screen']);
    // the browser drops the lock with the tab hidden: asked for again once it shows
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await woke(page)).toEqual(['screen']);
    await page.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await woke(page)).toEqual(['screen', 'screen']);

    const pv = await openPresenter(page);
    await expect(pv.locator('.p-count')).toBeVisible();
    expect(await woke(pv)).toEqual(['screen']);
    const pane = pv.frames().find(f => f.url().includes('?view'));
    await pane.waitForSelector('.slide.current');
    expect(await woke(pane)).toBeUndefined();
  });

  test('a browser that refuses to keep the screen awake is no error', async ({ page }) => {
    await fakeWakeLock(page, true);
    expect(await page.evaluate(() => window.woke)).toEqual(['screen']);
    await page.keyboard.press('ArrowDown');
    expect(await current(page)).toBe(1);
  });
});

test.describe('presenter view', () => {
  test('S opens the presenter view, which mirrors and steers the deck', async ({ page }) => {
    const { slides, n, manual } = await info(page);
    const pv = await openPresenter(page);
    expect(pv.url()).toContain('?presenter');
    await expect(pv.locator('.p-count')).toHaveText(`Slide 1 of ${n}`);
    await expect(pv.locator('.p-link')).toBeHidden();
    await expect(pv.locator('.p-label')).toHaveText('Next slide');
    for (let k = 0; k < manual; k++) await pv.keyboard.press('ArrowDown');
    await expect(pv.locator('.p-count')).toHaveText(`Slide ${manual + 1} of ${n}`);
    expect(await current(page)).toBe(manual);
    await pv.keyboard.press('ArrowLeft');
    await expect(pv.locator('.p-label')).toHaveText('Next build');
    await expect(pv.locator('.p-left')).toHaveText('1 build left on this slide');
    expect(await builtOn(page)).toBe(slides[manual].builds - 1);
    await expect(pv.locator('#notes')).toBeVisible();
  });

  test('the presenter view counts and previews only the slides that are not skipped', async ({ page }) => {
    await openOnly(page, SKIPPING);
    await page.keyboard.press('Escape');
    const pv = await openPresenter(page);
    const next = pv.frameLocator('.p-next iframe');
    await expect(pv.locator('.p-count')).toHaveText('Slide 1 of 2');
    await expect(next.locator(`${CUR} h2`)).toHaveText('D');
    await expect(pv.locator('.p-end')).toBeHidden();
    await pv.keyboard.press('ArrowRight');
    await expect(pv.locator('.p-count')).toHaveText('Slide 2 of 2');
    await expect(pv.frameLocator('.p-cur iframe').locator(`${CUR} h2`)).toHaveText('D');
    await expect(pv.locator('.p-end')).toBeVisible();
  });

  test('the presenter view has no number for a skipped slide the show started on', async ({ page }) => {
    await openOnly(page, SKIPPING);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('e');
    expect(await current(page)).toBe(0);
    const pv = await openPresenter(page);
    await expect(pv.locator('.p-count')).toHaveText('Skipped slide');
    await pv.keyboard.press('ArrowRight');
    await expect(pv.locator('.p-count')).toHaveText('Slide 1 of 2');
  });

  test('the presenter view shows the notes of the current slide', async ({ page }) => {
    const pv = await openPresenter(page);
    await expect(pv.locator('.p-count')).toBeVisible();
    const own = await page.locator('.slide.current .s-notes').evaluate(n => n.textContent.trim().slice(0, 40));
    await expect(pv.locator('#notes')).toContainText(own);
  });

  test('the presenter view is laid out like PowerPoint, and its buttons steer the deck', async ({ page }) => {
    const { n, manual } = await info(page);
    await goTo(page, manual + 1);
    const pv = await openPresenter(page);
    await expect(pv.locator('.p-count')).toHaveText(`Slide ${manual + 2} of ${n}`);

    // the current slide on the left; the next slide and the notes on the right, one above the other
    const cur = await pv.locator('.p-slide').boundingBox();
    const next = await pv.locator('.p-next').boundingBox();
    const note = await pv.locator('#notes').boundingBox();
    expect(next.x).toBeGreaterThanOrEqual(cur.x + cur.width);
    expect(note.x).toBeGreaterThanOrEqual(cur.x + cur.width);
    expect(note.y).toBeGreaterThanOrEqual(next.y + next.height);
    const size = await pv.viewportSize();
    expect(note.y + note.height).toBeLessThanOrEqual(size.height);

    // slides keep 16:9 inside their panes
    const frame = await pv.locator('.p-slide iframe').boundingBox();
    expect(Math.abs(frame.width / frame.height - 16 / 9)).toBeLessThan(.02);

    await pv.locator('.p-back').click();
    await expect.poll(() => current(page)).toBe(manual);
    await pv.keyboard.press('ArrowUp');  // the button took no focus: the keys still steer
    await expect.poll(() => current(page)).toBe(manual - 1);
    await pv.keyboard.press('ArrowDown');
    await expect.poll(() => current(page)).toBe(manual);
    const on = await builtOn(page);
    await pv.keyboard.press('ArrowLeft');
    await expect.poll(() => builtOn(page)).toBe(on - 1);
    await pv.locator('.p-fwd').click();
    await expect.poll(() => builtOn(page)).toBe(on);
    await expect(pv.locator('.p-link')).toBeHidden();
  });

  test('the bars between the presenter panes resize them, and a double-click resets', async ({ page }) => {
    const pv = await openPresenter(page);
    await expect(pv.locator('.p-count')).toBeVisible();
    const drag = async (selector, dx, dy) => {
      const c = await centre(pv, selector);
      await pv.mouse.move(c.x, c.y);
      await pv.mouse.down();
      await pv.mouse.move(c.x + dx, c.y + dy, { steps: 3 });
      await pv.mouse.up();
    };
    const height = async () => (await pv.locator('.p-next').boundingBox()).height;
    const width = async () => (await pv.locator('.p-slide').boundingBox()).width;

    const h = await height();
    await drag('.p-hbar', 0, 100);
    expect(Math.abs(await height() - h - 100)).toBeLessThan(4);  // the bar follows the pointer
    await expect(pv.locator('#notes')).toBeVisible();
    const frame = await pv.locator('.p-next iframe').boundingBox();
    expect(Math.abs(frame.width / frame.height - 16 / 9)).toBeLessThan(.02);
    await pv.locator('.p-hbar').dblclick();
    expect(Math.abs(await height() - h)).toBeLessThan(2);

    const w = await width();
    await drag('.p-vbar', -100, 0);
    expect(Math.abs(await width() - w + 100)).toBeLessThan(4);
    await pv.locator('.p-vbar').dblclick();
    expect(Math.abs(await width() - w)).toBeLessThan(2);
  });

  test('the presenter timer pauses, resumes and resets', async ({ page }) => {
    const pv = await openPresenter(page);
    const timer = pv.locator('#timer');
    await expect(timer).toHaveText('00:00');
    await pv.locator('.p-pause').click();  // not started yet: this starts it
    await expect(timer).toHaveText('00:01', { timeout: 3000 });
    await pv.locator('.p-pause').click();
    const held = await timer.textContent();
    await pv.waitForTimeout(1600);
    await expect(timer).toHaveText(held);
    await pv.locator('.p-pause').click();
    await expect(timer).not.toHaveText(held, { timeout: 3000 });
    await pv.locator('.p-reset').click();
    await expect(timer).toHaveText('00:00');
  });
});

test.describe('edit view', () => {
  test('the edit view has PowerPoint panes: thumbnails, slide, notes, status', async ({ page }) => {
    const { n } = await info(page);
    await page.keyboard.press('e');
    await expect(page.locator('#edit-bar')).toBeVisible();
    await expect(page.locator('#edit-rail')).toBeVisible();
    await expect(page.locator('.e-thumb')).toHaveCount(n);
    await expect(page.locator('.e-thumb.e-cur')).toHaveCount(1);
    await expect(page.locator('#edit-status')).toContainText(`Slide 1 of ${n}`);

    // a thumbnail shows its own slide, fully built, and a click goes there
    await page.locator('.e-thumb').nth(1).scrollIntoViewIfNeeded();
    const thumb = page.frameLocator('.e-thumb:nth-child(2) iframe');
    await expect.poll(() => thumb.locator('.slide.current .counter').textContent()).toBe(`2 / ${n}`);
    await page.locator('.e-thumb').nth(1).click();
    expect(await current(page)).toBe(1);
    await expect(page.locator('.e-thumb').nth(1)).toHaveClass(/e-cur/);
    await expect(page.locator('#edit-status')).toContainText(`Slide 2 of ${n}`);

    // the notes pane shows this slide's notes, and N or its button folds it
    const text = await page.evaluate(() => document.querySelector('.slide.current .s-notes')?.textContent.trim().slice(0, 20) || 'No notes');
    await expect(page.locator('#notes')).toBeVisible();
    await expect(page.locator('#notes')).toContainText(text);
    const before = await centre(page, '#stage');
    await page.keyboard.press('n');
    await expect(page.locator('#notes')).toBeHidden();
    expect((await centre(page, '#stage')).y).toBeGreaterThan(before.y);  // the slide takes the room the notes left
    await page.locator('.e-notes').click();
    await expect(page.locator('#notes')).toBeVisible();

    // leaving restores the slideshow: no chrome, the slide fills the window again
    await page.locator('.e-show').click();
    for (const id of ['#edit', '#edit-bar', '#edit-rail', '#edit-status', '#edit-layer', '#notes'])
      await expect(page.locator(id)).toBeHidden();
    const size = page.viewportSize(), s = await page.locator('#stage').boundingBox();
    expect(Math.abs(s.x + s.width / 2 - size.width / 2)).toBeLessThan(2);
    expect(Math.abs(s.y + s.height / 2 - size.height / 2)).toBeLessThan(2);
    expect(Math.max(s.width / size.width, s.height / size.height)).toBeCloseTo(1, 2);
  });

  test('in edit mode the slide fits between the panes at 1024x768', async ({ page }) => {
    const width = 1024, height = 768;
    await page.setViewportSize({ width, height });
    await page.keyboard.press('e');
    const box = sel => page.locator(sel).boundingBox();
    const check = async () => {
      const [s, rail, pane, bar, status] = await Promise.all(['#stage', '#edit-rail', '#edit', '#edit-bar', '#edit-status'].map(box));
      const bottom = await page.locator('#notes').isVisible() ? (await box('#notes')).y : status.y;
      expect(s.x).toBeGreaterThanOrEqual(rail.x + rail.width);
      expect(s.x + s.width).toBeLessThanOrEqual(pane.x);
      expect(s.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      expect(s.y + s.height).toBeLessThanOrEqual(bottom);
      expect(Math.abs(s.width / s.height - 16 / 9)).toBeLessThan(.01);
    };
    await check();
    await page.keyboard.press('n');
    await check();
  });

  test('every button of the edit and presenter views has an icon and a name', async ({ page }) => {
    await openSuggest(page);
    await clickOn(page, HEADING);
    await page.keyboard.type('A suggestion, so that its row has a button too');
    await page.keyboard.press('Enter');
    await expect(page.locator('.e-del')).toHaveCount(1);
    expect(await unmarked(page, '#edit-bar button, #edit-status button, #edit button, #edit-ask button')).toEqual([]);
    await expect(page.locator('.e-show svg')).toBeVisible();

    const pv = await openPresenter(page, () => page.locator('.e-present').click());
    await expect(pv.locator('.p-fwd svg')).toBeVisible();
    expect(await unmarked(pv, '#presenter button')).toEqual([]);
  });

  test('the side panes fold away and give the slide their room at 1024x768', async ({ page }) => {
    const width = 1024, height = 768;
    await page.setViewportSize({ width, height });
    await openSuggest(page);
    const box = sel => page.locator(sel).boundingBox();
    const widths = [(await box('#stage')).width];

    await page.locator('.e-toggle-rail').click();
    await expect(page.locator('#edit-rail')).toBeHidden();
    await expect(page.locator('.e-toggle-rail')).toHaveAttribute('aria-pressed', 'false');
    let s = await box('#stage');
    widths.push(s.width);
    expect(s.x).toBeGreaterThanOrEqual(0);
    expect(s.x + s.width).toBeLessThanOrEqual((await box('#edit')).x);

    await page.locator('.e-toggle-pane').click();
    await expect(page.locator('#edit')).toBeHidden();
    s = await box('#stage');
    widths.push(s.width);
    expect(s.x).toBeGreaterThanOrEqual(0);
    expect(s.x + s.width).toBeLessThanOrEqual(width);
    expect(widths[1]).toBeGreaterThan(widths[0]);
    expect(widths[2]).toBeGreaterThanOrEqual(widths[1]);  // the height may be what limits it by now

    // the notes span the room, and the box stays in the window
    const n = await box('#notes');
    expect(n.x).toBe(0);
    expect(n.width).toBe(width);
    await clickOn(page, HEADING);
    const a = await box('#edit-ask');
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.x + a.width).toBeLessThanOrEqual(width);
    await page.keyboard.press('Escape');

    // and they come back
    await page.locator('.e-toggle-rail').click();
    await page.locator('.e-toggle-pane').click();
    await expect(page.locator('#edit-rail')).toBeVisible();
    await expect(page.locator('#edit')).toBeVisible();
    expect(Math.abs((await box('#stage')).width - widths[0])).toBeLessThan(1);
  });

  test('a refresh in the edit view stays in the edit view, until you leave it', async ({ page }) => {
    await goTo(page, 1);
    await openSuggest(page);
    await suggest(page, HEADING, 'Keep me');
    await page.reload();
    await expect(page.locator('#edit')).toBeVisible();
    expect(await current(page)).toBe(1);
    await expect(page.locator('.e-item .e-note')).toHaveText(['Keep me']);

    // a presenter view opened from here is still a presenter view
    const pv = await openPresenter(page, () => page.locator('.e-present').click());
    await expect(pv.locator('.p-count')).toBeVisible();
    await expect(pv.locator('#edit')).toHaveCount(0);
    await pv.close();

    await page.keyboard.press('e');
    await expect(page.locator('#edit')).toBeHidden();
    await page.reload();
    await expect(page.locator('#edit-bar')).toHaveCount(0);
    expect(await current(page)).toBe(1);
  });

  test('edit mode leaves no chrome in print', async ({ page }) => {
    const { pages: n } = await info(page);
    await page.keyboard.press('e');
    await page.emulateMedia({ media: 'print' });
    for (const id of ['#edit', '#edit-bar', '#edit-rail', '#edit-status', '#edit-layer', '#edit-ask', '#notes'])
      await expect(page.locator(id)).toBeHidden();
    await expect.poll(() => page.locator('.slide:visible').count()).toBe(n);
  });

  test('Slide Show starts the slide with its builds still to come; E leaves it as it looks', async ({ page }) => {
    const { slides, manual } = await info(page);
    await goTo(page, manual);
    await page.keyboard.press('e');
    expect(await builtOn(page)).toBe(slides[manual].builds);
    await page.keyboard.press('e');
    expect(await builtOn(page)).toBe(slides[manual].builds);
    await page.keyboard.press('e');
    await page.locator('.e-show').click();
    await expect(page.locator('#edit')).toBeHidden();
    expect(await current(page)).toBe(manual);
    expect(await builtOn(page)).toBe(0);
    await page.keyboard.press('ArrowRight');
    expect(await builtOn(page)).toBe(1);
  });
});

test.describe('suggest', () => {
  test('E selects elements, pins and boxes suggestions, keeps them, and copies them as one prompt', async ({ page }) => {
    await openSuggest(page);
    await expect(page.locator('#edit')).toBeVisible();
    const layer = page.locator('#edit-layer');
    const tag = await page.locator(HEADING).first().evaluate(h => h.tagName.toLowerCase());

    // a click on an element selects it, and the box that opens names it
    await clickOn(page, HEADING);
    await expect(page.locator('#edit-ask')).toBeVisible();
    await expect(page.locator('.e-ask-path')).toContainText(`Slide 1`);
    await expect(page.locator('.e-ask-path')).toContainText(`› ${tag}`);
    await page.keyboard.type('Make the heading shorter');
    await page.keyboard.press('Enter');
    await expect(page.locator('#edit-ask')).toBeHidden();

    // a click on the background pins that spot
    const spot = await emptySpot(page);
    await page.mouse.click(spot.x, spot.y);
    await expect(page.locator('.e-ask-path')).toContainText('› point');
    await page.keyboard.type('Add a logo here');
    await page.keyboard.press('Enter');

    const box = await layer.boundingBox();
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 400, box.y + 300, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.type('Tighten this area');
    await page.keyboard.press('Enter');
    await expect(page.locator('.e-item .e-note')).toHaveCount(3);
    await expect(page.locator('.e-item .e-note')).toContainText(['Make the heading shorter', 'Add a logo here', 'Tighten this area']);
    await expect(page.locator('.e-go')).toHaveText([/^Slide 1 · /]);

    // an empty suggestion is dropped when its box closes
    await clickOn(page, HEADING);
    await page.keyboard.press('Escape');
    await expect(page.locator('.e-item')).toHaveCount(3);

    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: t => { window.copied = t; return Promise.resolve(); } },
    }));
    await page.locator('.e-copy').click();
    await expect(page.locator('.e-copy')).toHaveText('Copied');
    const prompt = await page.evaluate(() => window.copied);
    expect(prompt).toContain('`' + fileName + '`');
    expect(prompt).toContain('## 1. Slide 1');
    expect(prompt).toContain('Suggestion: Make the heading shorter');
    expect(prompt).toMatch(new RegExp('Where: box x \\d+-\\d+, y \\d+-\\d+, on `' + tag));
    expect(prompt).toMatch(/Where: point x \d+, y \d+/);
    expect(prompt).not.toContain('```');  // the selector and the text find it; no copy of its HTML
    expect(prompt).not.toMatch(/e-hover|e-mark|edit-layer/);

    await page.reload();
    await expect(page.locator('.e-item')).toHaveCount(3);
    await page.keyboard.press('e');
    await expect(page.locator('#edit')).toBeHidden();
  });

  test('in edit mode the cursor outlines the element under it, in orange', async ({ page }) => {
    await openSuggest(page);
    await page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)));  // the title card has risen in
    const hover = page.locator('.e-hover');
    await expect(hover).toBeHidden();

    // on an element: the outline sits on that element
    const h = page.locator(HEADING).first();
    const c = await centre(page, HEADING);
    await page.mouse.move(c.x, c.y);
    await expect(hover).toBeVisible();
    const a = await hover.boundingBox(), b = await h.boundingBox();
    for (const k of ['x', 'y', 'width', 'height']) expect(Math.abs(a[k] - b[k])).toBeLessThan(2);
    expect(await hover.evaluate(e => getComputedStyle(e).borderTopColor)).toBe('rgb(255, 149, 0)');
    // the deck's own element is left untouched
    expect(await h.evaluate(e => e.className + (e.getAttribute('style') || ''))).not.toMatch(/e-/);

    // on the background: none
    const spot = await emptySpot(page);
    await page.mouse.move(spot.x, spot.y);
    await expect(hover).toBeHidden();

    // none while the box is open, and the selection keeps its outline
    await page.mouse.click(c.x, c.y);
    await expect(page.locator('#edit-ask')).toBeVisible();
    await page.mouse.move(c.x + 5, c.y);
    await expect(hover).toBeHidden();
    await expect(page.locator('.e-marks .e-box')).toHaveCount(1);
  });

  test('the levels in the suggestion box widen and narrow the selection', async ({ page }) => {
    const { slides } = await info(page);
    const stats = await page.evaluate(() => [...document.querySelectorAll('.slide')].findIndex(s => s.querySelector('.stat .n')));
    test.skip(stats < 0, 'this deck has no stat panels');
    await goTo(page, stats);
    await openSuggest(page);
    await clickOn(page, '.slide.current .stat:first-child .n');
    const crumbs = page.locator('.e-crumb'), at = page.locator('.e-crumb.e-at');
    await expect(at).toHaveText('span.n');
    await expect(crumbs).toHaveText([`Slide ${stats + 1}`, 'div.stats', 'div.stat', 'span.n']);

    // ↑ widens and ↓ narrows while the box is empty
    await page.keyboard.press('ArrowUp');
    await expect(at).toHaveText('div.stat');
    const mark = page.locator('.e-marks .e-box');
    near(await mark.boundingBox(), await page.locator('.slide.current .stat').first().boundingBox());
    await page.keyboard.press('ArrowDown');
    await expect(at).toHaveText('span.n');
    await expect(page.locator('#edit-ask textarea')).toBeFocused();

    // a click on a level selects it and leaves the note and the focus alone
    await page.keyboard.type('Make it bigger');
    await crumbs.filter({ hasText: /^div\.stat$/ }).click();
    await expect(page.locator('#edit-ask textarea')).toHaveValue('Make it bigger');
    await expect(page.locator('#edit-ask textarea')).toBeFocused();

    // once something is typed, ↑ moves the caret and the selection stays
    await page.keyboard.press('ArrowUp');
    await expect(at).toHaveText('div.stat');
    await page.keyboard.press('Enter');
    const prompt = await copied(page);
    expect(prompt).toContain('on `div.stat');
    expect(prompt).toContain('Suggestion: Make it bigger');
    await expect(page.locator('.e-item')).toHaveCount(1);

    // the slide itself is a level too
    await page.locator('.e-item').click();
    await crumbs.first().click();
    near(await mark.boundingBox(), await page.locator('#stage').boundingBox());
    expect(slides.length).toBeGreaterThan(stats);
  });

  test('a suggestion names its element with a selector that finds it', async ({ page }) => {
    await openSuggest(page);
    await suggest(page, HEADING, 'Shorter');
    const prompt = await copied(page);
    const selector = prompt.match(/Element: `([^`]+)`/)[1];
    expect(await page.evaluate(s => document.querySelector(s).tagName.toLowerCase(), selector)).toBe('h1');
    expect(selector).toMatch(/^#stage > section:nth-child\(1\) > /);
    expect(selector).not.toMatch(/current|\.on|e-/);
  });

  test('suggestions follow their element when the deck changes', async ({ page }) => {
    await openSuggest(page);
    await suggest(page, HEADING, 'Shorter');

    // a new slide in front: same element, one slide on
    await reopenChanged(page, html => firstSlide(html, '<section class="slide"><p>A new first slide</p></section>\n'));
    await expect(page.locator('.e-go')).toHaveText([/^Slide 2/]);
    await expect(page.locator('.e-changed')).toHaveCount(0);
    await page.locator('.e-go').click();
    near(await page.locator('.e-marks .e-box').boundingBox(), await page.locator(HEADING).first().boundingBox());
    expect((await copied(page))).toContain('section:nth-child(2)');

    // and something new above it on its slide: the outline stays on the element
    await reopenChanged(page, html => html.replace(FIRST_H1, h1 => '<p>Above it</p><p>And more</p>' + h1));
    await expect(page.locator('.e-changed')).toHaveCount(0);
    near(await page.locator('.e-marks .e-box').boundingBox(), await page.locator(HEADING).first().boundingBox());
  });

  test('a suggestion whose element changed is flagged, not guessed', async ({ page }) => {
    await openSuggest(page);
    await suggest(page, HEADING, 'Shorter');

    // the text is gone: flagged, kept, and the prompt says so
    await reopenChanged(page, html => html.replace(FIRST_H1, '<h1>Something else</h1>'));
    await expect(page.locator('.e-changed')).toHaveCount(1);
    await expect(page.locator('.e-marks .e-stale')).toHaveCount(1);
    await expect(page.locator('.e-item .e-n')).toHaveCSS('background-image', 'none');
    expect(await copied(page)).toContain('has changed since the suggestion was made');
    await page.locator('.e-item').click();
    await expect(page.locator('.e-crumb')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.e-item')).toHaveCount(1);
  });

  test('two elements that both match are flagged, not guessed', async ({ page }) => {
    await openSuggest(page);
    await suggest(page, HEADING, 'Shorter');
    await reopenChanged(page, html => firstSlide(html, `<section class="slide"><div><p>A copy</p>${html.match(FIRST_H1)[0]}</div></section>\n`));
    await expect(page.locator('.e-changed')).toHaveCount(1);
  });

  test('outlines are right at once on a slide with builds', async ({ page }) => {
    const { manual } = await info(page);
    await goTo(page, manual);
    await openSuggest(page);
    const b = await page.locator('.slide.current .build').first().boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.keyboard.type('Reword');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    // read straight away: a build still sliding in would be off by its 14 px
    const [mark, now] = await page.evaluate(([x, y]) => {
      const slide = document.querySelector('.slide.current');
      return [document.querySelector('.e-marks .e-box'), document.elementsFromPoint(x, y).find(e => slide.contains(e))]
        .map(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
    }, [b.x + b.width / 2, b.y + b.height / 2]);
    near(mark, now);
  });

  test('thumbnails count the suggestions of their slide', async ({ page }) => {
    await openSuggest(page);
    const count = page.locator('.e-thumb').first().locator('.e-thumb-count');
    await expect(count).toBeHidden();
    await suggest(page, HEADING, 'One');
    await expect(count).toHaveText('1');
    const spot = await emptySpot(page);
    await page.mouse.click(spot.x, spot.y);
    await page.keyboard.type('Two');
    await page.keyboard.press('Enter');
    await expect(count).toHaveText('2');
    await expect(page.locator('.e-thumb').nth(1).locator('.e-thumb-count')).toBeHidden();
    await page.locator('.e-item').first().hover();
    await page.locator('.e-del').first().click();
    await expect(count).toHaveText('1');
  });

  test('a deleted suggestion can be brought back', async ({ page }) => {
    await openSuggest(page);
    const undo = page.locator('.e-undo'), note = page.locator('.e-item .e-note');
    await suggest(page, HEADING, 'Keep me');
    await expect(undo).toBeHidden();

    // the × of a row
    await page.locator('.e-item').hover();
    await page.locator('.e-del').click();
    await expect(note).toHaveCount(0);
    await undo.click();
    await expect(note).toHaveText(['Keep me']);
    await expect(page.locator('.e-marks .e-box')).toHaveCount(1);
    await expect(undo).toBeHidden();

    // the bin in the box
    await page.locator('.e-item').click();
    await page.locator('.e-ask-del').click();
    await expect(note).toHaveCount(0);
    await undo.click();
    await expect(note).toHaveText(['Keep me']);

    // Clear, and the reload keeps what came back
    await page.locator('.e-clear').click();
    await page.locator('.e-clear').click();
    await expect(note).toHaveCount(0);
    await undo.click();
    await expect(note).toHaveText(['Keep me']);
    await page.reload();
    await expect(note).toHaveText(['Keep me']);

    // nothing to bring back when a new one is dropped empty
    await clickOn(page, HEADING);
    await page.keyboard.press('Escape');
    await expect(undo).toBeHidden();

    // and the offer goes away by itself
    await page.locator('.e-item').hover();
    await page.locator('.e-del').click();
    await expect(undo).toBeVisible();
    await expect(undo).toBeHidden({ timeout: 8000 });
  });
});

test.describe('edit: elements', () => {
  test('Edit is the mode the edit view opens in, and a refresh keeps the mode', async ({ page }) => {
    await page.keyboard.press('e');
    await expect(page.locator('.e-mode-edit')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.e-mode-suggest')).toHaveAttribute('aria-pressed', 'false');
    await clickOn(page, HEADING);
    await expect(page.locator('#edit-ask')).toBeHidden();
    await expect(page.locator('.e-sel')).toBeVisible();

    await page.locator('.e-mode-suggest').click();
    await expect(page.locator('.e-sel')).toBeHidden();
    await expect(page.locator('#notes')).toHaveAttribute('contenteditable', 'false');
    await page.reload();
    await expect(page.locator('.e-mode-suggest')).toHaveAttribute('aria-pressed', 'true');
    await clickOn(page, HEADING);
    await expect(page.locator('#edit-ask')).toBeVisible();
    await expect(page.locator('.e-sel')).toBeHidden();
    await page.keyboard.press('Escape');
    await page.locator('.e-mode-edit').click();
    await page.reload();
    await expect(page.locator('.e-mode-edit')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#notes')).toHaveAttribute('contenteditable', 'true');
  });

  test('a double-click types in the text: keys are text, Enter keeps it, Esc takes it back', async ({ page }) => {
    await openKnown(page);
    const h = page.locator(`${CUR} h2`);
    await typeIn(page, `${CUR} h2`);
    await expect(page.locator('#edit-layer')).toBeHidden();
    await page.keyboard.press('End');
    await page.keyboard.type(' espnf');  // the keys of the deck, and Space
    await expect(page.locator('#edit')).toBeVisible();
    await expect(page.locator('#notes')).toBeVisible();
    expect(await current(page)).toBe(0);
    await page.keyboard.press('Enter');
    await expect(h).toHaveText('Heading here espnf');
    await expect(h).not.toHaveAttribute('contenteditable');
    await expect(page.locator('#edit-layer')).toBeVisible();

    // Esc puts back the source exactly, and stays in the view with the element selected; then it drops that, then leaves
    const source = await page.locator(`${CUR} p.t`).evaluate(p => p.innerHTML);
    expect(source).toContain('\n');
    await typeIn(page, `${CUR} p.t`);
    await page.keyboard.type('xx');
    await page.keyboard.press('Escape');
    expect(await page.locator(`${CUR} p.t`).evaluate(p => p.innerHTML)).toBe(source);
    await expect(page.locator('.e-sel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.e-sel')).toBeHidden();
    await expect(page.locator('#edit')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#edit')).toBeHidden();
  });

  test('typing keeps the inline elements and line breaks, and the layout does not jump', async ({ page }) => {
    await openKnown(page);
    const p = page.locator(`${CUR} p.t`);
    const tall = (await p.boundingBox()).height;
    const source = await p.evaluate(e => e.innerHTML);

    // the caret lands where the double-click was, under the slide's scale, and nothing moves
    await typeIn(page, `${CUR} p.t`);
    expect((await p.boundingBox()).height).toBe(tall);
    const caret = await page.evaluate(() => { const s = getSelection(); return s.isCollapsed && document.querySelector('.slide.current p.t').contains(s.anchorNode); });
    expect(caret).toBe(true);
    // nothing typed: the source stays as written, and there is nothing to undo
    await page.keyboard.press('Enter');
    expect(await p.evaluate(e => e.innerHTML)).toBe(source);
    await expect(page.locator('.e-do-undo')).toBeDisabled();

    await typeIn(page, `${CUR} p.t`);
    await page.keyboard.press('End');
    await page.keyboard.type('A');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('B');
    await page.keyboard.press('Enter');
    const html = await p.evaluate(e => e.innerHTML);
    expect(html).toContain('<code>inline</code>');
    expect(html).toMatch(/A<br>B$/);
    expect(html).not.toContain('\n');
    expect(await p.evaluate(e => e.parentElement.scrollTop)).toBe(0);
    await expect(page.locator('.e-do-undo')).toBeEnabled();
    await undoKey(page);
    expect(await page.locator(`${CUR} p.t`).evaluate(e => e.innerHTML)).toBe(source);
  });

  test('a press elsewhere keeps what was typed; emptied text goes, and comes back with Undo', async ({ page }) => {
    await openKnown(page);
    await typeIn(page, `${CUR} h2`);
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await clickOn(page, `${CUR} li:nth-child(2)`);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!');
    await expect(page.locator(`${CUR} h2`)).not.toHaveAttribute('contenteditable');

    // going to another slide keeps it too
    await typeIn(page, `${CUR} h2`);
    await page.keyboard.press('End');
    await page.keyboard.type('?');
    await page.locator('.e-thumb').nth(1).click();
    expect(await current(page)).toBe(1);
    await page.locator('.e-thumb').nth(0).click();
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!?');

    await typeIn(page, `${CUR} li:nth-child(2)`);
    await page.keyboard.press('End');
    for (let n = 0; n < 3; n++) await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    expect(await items(page)).toEqual(['One', 'Three']);
    await undoKey(page);
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);
  });

  test('only blocks of text can be typed in: not code panels, drawings or layout', async ({ page }) => {
    await openKnown(page);
    const typing = page.locator(`${CUR} [contenteditable]`);
    // a click inside a code panel selects the panel, and a double-click leaves it alone
    const span = await centre(page, `${CUR} .term .b`);
    await page.mouse.dblclick(span.x, span.y);
    await expect(typing).toHaveCount(0);
    near(await page.locator('.e-sel').boundingBox(), await page.locator(`${CUR} .term`).boundingBox());
    // and a code panel moves like anything else
    await page.locator('.e-do-earlier').click();
    await expect(page.locator(`${CUR} .term + ul`)).toHaveCount(1);
    // an inline element types with its block
    await page.keyboard.press('Escape');
    const code = await centre(page, `${CUR} p.t code`);
    await page.mouse.dblclick(code.x, code.y);
    await expect(page.locator(`${CUR} p.t`)).toHaveAttribute('contenteditable', 'plaintext-only');
    await page.keyboard.press('Escape');
    // a panel of two labels is layout, its labels are text
    const stat = await page.locator(`${CUR} .stat`).boundingBox();
    await page.mouse.dblclick(stat.x + 2, stat.y + 2);
    await expect(typing).toHaveCount(0);
    await typeIn(page, `${CUR} .stat .n`);
    await page.keyboard.press('Escape');
  });

  test('a selected element can be moved, duplicated, deleted and widened, and Undo takes each back', async ({ page }) => {
    await openKnown(page);
    const tools = page.locator('.e-tools');
    const list = () => page.locator(`${CUR} ul`).evaluate(u => u.innerHTML);
    const source = await list();
    await expect(tools).toBeHidden();
    await expect(page.locator('.e-do-undo')).toBeDisabled();

    await clickOn(page, `${CUR} li:nth-child(2)`);
    await expect(tools).toBeVisible();
    near(await page.locator('.e-sel').boundingBox(), await page.locator(`${CUR} li:nth-child(2)`).boundingBox());
    // in blue, and the orange of the cursor does not cover it; it does outline the next element
    await expect(page.locator('.e-sel')).toHaveCSS('border-top-color', 'rgb(0, 122, 255)');
    await expect(page.locator('.e-hover')).toBeHidden();
    const other = await centre(page, `${CUR} li:nth-child(3)`), same = await centre(page, `${CUR} li:nth-child(2)`);
    await page.mouse.move(same.x + 3, same.y);
    await expect(page.locator('.e-hover')).toBeHidden();
    await page.mouse.move(other.x, other.y);
    await expect(page.locator('.e-hover')).toBeVisible();

    // moving swaps it with its neighbour; the white space of the source stays put, the outline goes along
    await page.locator('.e-do-earlier').click();
    expect(await items(page)).toEqual(['Two', 'One', 'Three']);
    expect(await list()).toBe(source.replace('One', '#').replace('Two', 'One').replace('#', 'Two'));
    near(await page.locator('.e-sel').boundingBox(), await page.locator(`${CUR} li:nth-child(1)`).boundingBox());
    await expect(page.locator('.e-do-earlier')).toBeDisabled();
    await page.locator('.e-do-later').click();
    await page.locator('.e-do-later').click();
    expect(await items(page)).toEqual(['One', 'Three', 'Two']);
    await expect(page.locator('.e-do-later')).toBeDisabled();

    await page.locator('.e-do-duplicate').click();
    expect(await items(page)).toEqual(['One', 'Three', 'Two', 'Two']);
    near(await page.locator('.e-sel').boundingBox(), await page.locator(`${CUR} li:nth-child(4)`).boundingBox());
    expect(await list()).toMatch(/<\/li>\n    <li>Two<\/li>\n    <li>Two<\/li>/);

    await page.locator('.e-do-delete').click();
    expect(await items(page)).toEqual(['One', 'Three', 'Two']);
    await expect(tools).toBeHidden();
    await clickOn(page, `${CUR} li:nth-child(1)`);
    await page.keyboard.press('Delete');
    expect(await items(page)).toEqual(['Three', 'Two']);

    // widen to the list, which is as far as it goes: the slide itself stays
    await clickOn(page, `${CUR} li:nth-child(1)`);
    await expect(page.locator('.e-do-parent')).toBeEnabled();
    await page.locator('.e-do-parent').click();
    near(await page.locator('.e-sel').boundingBox(), await page.locator(`${CUR} ul`).boundingBox());
    await expect(page.locator('.e-do-parent')).toBeDisabled();

    // the background drops the selection
    const spot = await emptySpot(page);
    await page.mouse.click(spot.x, spot.y);
    await expect(tools).toBeHidden();

    // Undo, by button and by key, step by step back to the source
    await page.locator('.e-do-undo').click();
    expect(await items(page)).toEqual(['One', 'Three', 'Two']);
    await undoKey(page);
    expect(await items(page)).toEqual(['One', 'Three', 'Two', 'Two']);
    for (let n = 0; n < 4; n++) await undoKey(page);
    expect(await list()).toBe(source);
    await expect(page.locator('.e-do-undo')).toBeDisabled();
    await undoKey(page);
    expect(await list()).toBe(source);
  });

  test('the last element stops before the notes and the counter', async ({ page }) => {
    await openKnown(page);
    await clickOn(page, `${CUR} .stat .n`);
    await page.locator('.e-do-parent').click();
    await page.locator('.e-do-parent').click();
    near(await page.locator('.e-sel').boundingBox(), await page.locator(`${CUR} .cols`).boundingBox());
    await expect(page.locator('.e-do-later')).toBeDisabled();
    await expect(page.locator('.e-do-parent')).toBeDisabled();
    await page.locator('.e-do-delete').click();
    expect(await page.locator(CUR).evaluate(s => s.lastElementChild.className)).toBe('counter');
    await expect(page.locator(`${CUR} .s-notes`)).toHaveCount(1);
  });

  test('the notes can be typed in, on a slide with or without them, as one step to undo', async ({ page }) => {
    await openKnown(page);
    const notes = page.locator('#notes');
    await notes.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' espn');  // the keys of the deck are text here too
    await expect(notes).toContainText('Say this espn');
    await expect(page.locator(`${CUR} .s-notes`)).toContainText('Say this');
    await expect(page.locator('#edit')).toBeVisible();
    // Esc only leaves the text, which then is on the slide
    await page.keyboard.press('Escape');
    await expect(page.locator(`${CUR} .s-notes`)).toContainText('Say this espn');
    await expect(page.locator('#edit')).toBeVisible();

    // a slide without notes gets them, before the counter; the words of the placeholder are not kept
    await page.locator('.e-thumb').nth(1).click();
    await expect(notes).toContainText('No notes for this slide');
    await notes.click();
    await expect(notes).not.toContainText('No notes');
    await page.keyboard.type('First line');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Second');
    await page.locator('.e-thumb').nth(0).click();
    expect(await page.locator('.slide').nth(1).evaluate(s => [s.querySelector('.s-notes').textContent, s.lastElementChild.className])).toEqual(['First lineSecond', 'counter']);
    await page.locator('.e-thumb').nth(1).click();
    await expect(notes).toContainText('First line');

    // pasted text comes without its formatting
    await notes.click();
    await page.keyboard.press('ControlOrMeta+End');
    await notes.evaluate(n => {
      const data = new DataTransfer();
      data.setData('text/html', '<h1>Big</h1>');
      data.setData('text/plain', 'Plain');
      n.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(notes).toContainText('Plain');
    await expect(notes.locator('h1')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Undo takes back the paste, then the notes, and goes to their slide
    await undoKey(page);
    await undoKey(page);
    expect(await page.locator('.slide').nth(1).locator('.s-notes').count()).toBe(0);
    await expect(notes).toContainText('No notes for this slide');

    // and the first change, on the first slide; just looking at the notes adds nothing to undo, and emptied notes are gone
    await undoKey(page);
    expect(await current(page)).toBe(0);
    await expect(page.locator(`${CUR} .s-notes`).evaluate(n => n.textContent.trim())).resolves.toBe('Say this');
    await page.locator('.e-thumb').nth(1).click();
    await expect(page.locator('.e-do-undo')).toBeDisabled();
    await notes.click();
    await page.keyboard.press('Escape');
    await expect(notes).toContainText('No notes for this slide');
    await expect(page.locator('.e-do-undo')).toBeDisabled();
    await page.locator('.e-thumb').nth(0).click();
    await notes.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
    await expect(page.locator(`${CUR} .s-notes`)).toHaveCount(0);
  });

  test('a thumbnail follows what happens to its slide', async ({ page }) => {
    await openKnown(page);
    const thumb = page.frameLocator('.e-thumb:nth-child(1) iframe').locator('.slide.current h2');
    await expect(thumb).toHaveText('Heading here');
    await retype(page, '!');
    await expect(thumb).toHaveText('Heading here!');
    await undoKey(page);
    await expect(thumb).toHaveText('Heading here');

    // one that loads later starts from the deck as it is now
    await page.locator('.e-thumb').nth(1).click();
    await retype(page, '!');
    await page.locator('.e-thumb:nth-child(2) iframe').evaluate(f => { f.src = f.src; });
    await expect(page.frameLocator('.e-thumb:nth-child(2) iframe').locator('.slide.current h2')).toHaveText('No notes yet!');
  });

  test('a suggestion follows a direct change: flagged when its element changed, and back with Undo', async ({ page }) => {
    await openKnown(page);
    await page.locator('.e-mode-suggest').click();
    await suggest(page, `${CUR} h2`, 'Shorter');
    await suggest(page, `${CUR} li:nth-child(3)`, 'Fine');
    await page.locator('.e-mode-edit').click();
    await retype(page, '!');
    await expect(page.locator('.e-changed')).toHaveCount(1);
    await clickOn(page, `${CUR} li:nth-child(2)`);
    await page.locator('.e-do-delete').click();
    await expect(page.locator('.e-changed')).toHaveCount(1);  // the third item moved up: it is still that item
    near(await page.locator('.e-marks .e-box').nth(1).boundingBox(), await page.locator(`${CUR} li:nth-child(2)`).boundingBox());
    await undoKey(page);
    // Undo works from Suggest too, so changes are not stranded there
    await page.locator('.e-mode-suggest').click();
    await page.locator('.e-do-undo').click();
    await expect(page.locator('.e-changed')).toHaveCount(0);
    await page.locator('.e-item').first().click();
    await expect(page.locator('#edit-ask')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('Copy prompt is in the suggestions, and the side pane follows the mode', async ({ page }) => {
    await page.keyboard.press('e');
    await expect(page.locator('#edit .e-edits')).toBeVisible();
    await expect(page.locator('#edit .e-suggestions')).toBeHidden();
    await expect(page.locator('.e-copy')).toBeHidden();
    await expect(page.locator('#edit-bar .e-copy')).toHaveCount(0);
    await page.locator('.e-mode-suggest').click();
    await expect(page.locator('#edit .e-edits')).toBeHidden();
    await expect(page.locator('#edit .e-suggestions .e-foot .e-copy')).toBeVisible();
    await expect(page.locator('.e-copy')).toBeDisabled();
    await suggest(page, HEADING, 'Shorter');
    await expect(page.locator('.e-copy')).toBeEnabled();
    expect(await copied(page)).toContain('Suggestion: Shorter');
    await expect(page.locator('.e-copy')).toHaveText('Copied');
    // the footer holds it, Undo and Clear in one row
    await page.locator('.e-item').hover();
    await page.locator('.e-del').click();
    const y = async s => (await page.locator(s).boundingBox()).y;
    expect(await y('.e-undo')).toBe(await y('.e-copy'));
    expect(await y('.e-clear')).toBe(await y('.e-copy'));
    const foot = await page.locator('.e-suggestions .e-foot').boundingBox(), clear = await page.locator('.e-clear').boundingBox();
    expect(clear.x + clear.width).toBeLessThanOrEqual(foot.x + foot.width);
  });

  test('in Suggest the top bar has buttons for the open suggestion, as Edit has for the selection', async ({ page }) => {
    await openKnown(page);
    const tools = page.locator('.e-ask-tools'), ta = page.locator('#edit-ask textarea'), at = page.locator('.e-crumb.e-at');
    const parent = page.locator('.e-ask-parent'), child = page.locator('.e-ask-child'), save = page.locator('.e-ask-save');
    await expect(tools).toBeHidden();
    await clickOn(page, `${CUR} li:nth-child(2)`);  // in Edit it selects, with Edit's buttons
    await expect(page.locator('.e-tools')).toBeVisible();
    await expect(tools).toBeHidden();

    await page.locator('.e-mode-suggest').click();
    await expect(page.locator('.e-tools')).toBeHidden();
    await expect(tools).toBeHidden();
    await clickOn(page, `${CUR} li:nth-child(2)`);
    await expect(tools).toBeVisible();
    await expect(page.locator('.e-tools')).toBeHidden();
    await expect(at).toHaveText('li');
    await expect(child).toBeDisabled();
    await expect(save).toBeDisabled();

    // widen and narrow: the box stays open with its note and the focus, and the mark goes along
    await page.keyboard.type('Reword');
    await expect(save).toBeEnabled();
    await parent.click();
    await expect(at).toHaveText('ul');
    await expect(ta).toHaveValue('Reword');
    await expect(ta).toBeFocused();
    near(await page.locator('.e-marks .e-box').boundingBox(), await page.locator(`${CUR} ul`).boundingBox());
    await parent.click();
    await expect(at).toHaveText('Slide 1');
    await expect(parent).toBeDisabled();
    await child.click();
    await expect(at).toHaveText('ul');
    await child.click();
    await expect(at).toHaveText('li');
    await expect(child).toBeDisabled();
    await expect(save).toBeEnabled();

    // save closes it, and the buttons go with it
    await save.click();
    await expect(page.locator('#edit-ask')).toBeHidden();
    await expect(tools).toBeHidden();
    await expect(page.locator('.e-item .e-note')).toHaveText(['Reword']);

    // a press elsewhere closes it as ever; a pin on the background has nothing to widen to
    await page.locator('.e-item').click();
    await expect(tools).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(tools).toBeHidden();
    const spot = await emptySpot(page);
    await page.mouse.click(spot.x, spot.y);
    await expect(parent).toBeDisabled();
    await expect(child).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(tools).toBeHidden();

    // delete takes the suggestion off, and Undo under the list brings it back
    await page.locator('.e-item').click();
    await page.locator('.e-ask-remove').click();
    await expect(page.locator('.e-item')).toHaveCount(0);
    await expect(tools).toBeHidden();
    await page.locator('.e-undo').click();
    await expect(page.locator('.e-item')).toHaveCount(1);
    expect(await page.locator('#edit-bar').evaluate(b => b.scrollWidth - b.clientWidth)).toBe(0);
  });

  test('the side pane lists every unsaved edit, and Undo and Save take them off', async ({ page }) => {
    await fakeDialog(page);
    await openKnown(page);
    const rows = page.locator('.e-change'), what = page.locator('.e-change .e-note');
    await expect(rows).toHaveCount(0);
    await expect(page.locator('.e-edits-empty')).toBeVisible();

    await retype(page, '!');
    await expect(page.locator('.e-edits-empty')).toBeHidden();
    await expect(rows.first()).toContainText('Changed text');
    await expect(rows.first()).toContainText('"Heading here" → "Heading here!"');

    await clickOn(page, `${CUR} li:nth-child(2)`);
    await page.locator('.e-do-later').click();
    await page.locator('.e-do-duplicate').click();
    await page.keyboard.press('Delete');
    await page.locator('#notes').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' now');
    await page.locator('.e-thumb').nth(1).click();
    await retype(page, '!');

    // by slide, each slide's in the order made, with its element; nothing typed and nothing moved adds a row
    await expect(what).toHaveText(['Changed text', 'Moved later', 'Duplicated', 'Deleted', 'Changed notes', 'Changed text']);
    await expect(rows.nth(1).locator('.e-el')).toHaveText('"Two"');
    await expect(rows.nth(4).locator('.e-el')).toContainText('Say this now');
    await expect(page.locator('.e-slide')).toHaveText([/^Slide 1 · Heading here!/, /^Slide 2 · No notes yet!/]);
    await expect(page.locator('.e-slide').nth(1)).toHaveClass(/e-cur/);
    await typeIn(page, `${CUR} h2`);
    await page.keyboard.press('Enter');
    await expect(rows).toHaveCount(6);

    // a click goes to the slide and selects the element while it is there; a deleted one only goes to the slide
    await rows.nth(1).click();
    expect(await current(page)).toBe(0);
    await expect(page.locator('.e-sel')).toBeVisible();
    near(await page.locator('.e-sel').boundingBox(), await page.locator(`${CUR} li`, { hasText: 'Two' }).boundingBox());
    await page.locator('.e-thumb').nth(1).click();
    await rows.nth(3).click();
    expect(await current(page)).toBe(0);
    await expect(page.locator('.e-sel')).toBeHidden();

    // Undo takes the last off
    await undoKey(page);
    expect(await current(page)).toBe(1);
    await expect(what).toHaveText(['Changed text', 'Moved later', 'Duplicated', 'Deleted', 'Changed notes']);

    // Save empties the list; taking back what was saved is an unsaved edit again, and Save empties that too
    await save(page);
    await expect(rows).toHaveCount(0);
    await expect(page.locator('.e-edits-empty')).toBeVisible();
    await undoKey(page);
    await expect(what).toHaveText(['Undid: Changed notes']);
    await save(page);
    await expect(rows).toHaveCount(0);
  });

  test('an unsaved edit can be removed on its own: later edits on the slide stay, on the same elements', async ({ page }) => {
    await fakeDialog(page);
    await openKnown(page);
    const what = page.locator('.e-change .e-note'), warn = page.locator('.e-change-warn');
    const remove = n => clickOn(page, `.e-change-del >> nth=${n}`);
    const addBang = async sel => {
      await typeIn(page, sel);
      await page.keyboard.press('End');
      await page.keyboard.type('!');
      await page.keyboard.press('Enter');
    };
    const source = await page.locator(CUR).evaluate(s => s.innerHTML);
    await addBang(`${CUR} h2`);
    await clickOn(page, `${CUR} li:nth-child(1)`);
    await page.locator('.e-do-later').click();
    await page.keyboard.press('Escape');
    await addBang(`${CUR} li:nth-child(3)`);
    await page.locator('.e-thumb').nth(1).click();
    await addBang(`${CUR} h2`);
    await expect(what).toHaveText(['Changed text', 'Moved later', 'Changed text', 'Changed text']);
    expect(await page.locator('.slide').nth(0).locator('li').allTextContents()).toEqual(['Two', 'One', 'Three!']);

    // the first on the slide goes without a question, and everything after it stays; so does the other slide
    await remove(0);
    await expect(warn).toHaveCount(0);
    await expect(what).toHaveText(['Moved later', 'Changed text', 'Changed text']);
    expect(await current(page)).toBe(0);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here');
    expect(await items(page)).toEqual(['Two', 'One', 'Three!']);
    await expect(page.locator('.slide').nth(1).locator('h2')).toHaveText('No notes yet!');
    await expect(page.frameLocator('.e-thumb:nth-child(1) iframe').locator('.slide.current h2')).toHaveText('Heading here');

    // one from the middle: the text stays on its own element, wherever that now is
    await remove(0);
    await expect(what).toHaveText(['Changed text', 'Changed text']);
    expect(await items(page)).toEqual(['One', 'Two', 'Three!']);

    // and Undo steps back over what is left, not over what was removed
    await undoKey(page);
    await undoKey(page);
    await expect(what).toHaveCount(0);
    expect(await page.locator('.slide').nth(0).evaluate(s => s.innerHTML)).toBe(source);
    await expect(page.locator('.slide').nth(1).locator('h2')).toHaveText('No notes yet');
    await expect(page.locator('.e-do-undo')).toBeDisabled();

    // an Undid row goes back to before the undo, keeps later edits, and the saved edit can be undone again
    await page.locator('.e-thumb').nth(0).click();
    await addBang(`${CUR} h2`);
    await save(page);
    await undoKey(page);
    await addBang(`${CUR} li:nth-child(1)`);
    await expect(what).toHaveText(['Undid: Changed text', 'Changed text']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here');
    await remove(0);
    await expect(what).toHaveText(['Changed text']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!');
    expect(await items(page)).toEqual(['One!', 'Two', 'Three']);
    await undoKey(page);
    await expect(what).toHaveCount(0);
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);
    await undoKey(page);
    await expect(what).toHaveText(['Undid: Changed text']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here');
    await remove(0);
    await expect(what).toHaveCount(0);

    // undos of saved edits happen in order: the last on its own, an earlier one with those after it, and both can be undone again
    await addBang(`${CUR} li:nth-child(1)`);
    await save(page);
    await undoKey(page);
    await undoKey(page);
    await expect(what).toHaveText(['Undid: Changed text', 'Undid: Changed text']);
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);
    await remove(1);
    await expect(warn).toHaveCount(0);
    await expect(what).toHaveText(['Undid: Changed text']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!');
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);
    await undoKey(page);
    await expect(what).toHaveText(['Undid: Changed text', 'Undid: Changed text']);
    await remove(0);
    await expect(warn).toHaveText("Also removes 1 later edit that can't stand without it. Click × again.");
    await remove(0);
    await expect(what).toHaveCount(0);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!');
    expect(await items(page)).toEqual(['One!', 'Two', 'Three']);
    await undoKey(page);
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!');
    await undoKey(page);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here');
  });

  test('removing an edit replays the rest, and asks first when a later edit needs it', async ({ page }) => {
    await openKnown(page);
    const what = page.locator('.e-change .e-note'), warn = page.locator('.e-change-warn');
    const remove = n => clickOn(page, `.e-change-del >> nth=${n}`);
    const type = async (sel, text) => {
      await typeIn(page, sel);
      await page.keyboard.press('End');
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
    };

    // two steps of a move: without the first, the element makes the second step only
    await clickOn(page, `${CUR} li:nth-child(1)`);
    await page.locator('.e-do-later').click();
    await page.locator('.e-do-later').click();
    expect(await items(page)).toEqual(['Two', 'Three', 'One']);
    await remove(0);
    expect(await items(page)).toEqual(['Two', 'One', 'Three']);
    await remove(0);
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);
    await expect(what).toHaveCount(0);

    // a deleted element comes back in its place, with later edits on its neighbours kept
    await clickOn(page, `${CUR} li:nth-child(2)`);
    await page.keyboard.press('Delete');
    await type(`${CUR} li:nth-child(2)`, '!');
    expect(await items(page)).toEqual(['One', 'Three!']);
    await remove(0);
    expect(await items(page)).toEqual(['One', 'Two', 'Three!']);
    await remove(0);
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);

    // text typed in a copy can't stand without the copy: that is said first, and a second click takes both
    await clickOn(page, `${CUR} li:nth-child(1)`);
    await page.locator('.e-do-duplicate').click();
    await page.keyboard.press('Escape');
    await type(`${CUR} li:nth-child(2)`, '!');
    await type(`${CUR} h2`, '?');
    expect(await items(page)).toEqual(['One', 'One!', 'Two', 'Three']);
    await remove(0);
    await expect(warn).toHaveText("Also removes 1 later edit that can't stand without it. Click × again.");
    await expect(what).toHaveCount(3);
    await remove(0);
    await expect(what).toHaveText(['Changed text']);
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here?');
    await remove(0);

    // text typed over the same text goes with it, as it holds it; without a later one on that text there is no question
    await type(`${CUR} h2`, '!');
    await type(`${CUR} h2`, '?');
    await type(`${CUR} li:nth-child(1)`, '.');
    await remove(1);
    await expect(warn).toHaveCount(0);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!');
    await expect(what).toHaveText(['Changed text', 'Changed text']);
    await type(`${CUR} h2`, '?');
    await remove(0);
    await expect(warn).toHaveCount(1);
    await remove(0);
    await expect(what).toHaveText(['Changed text']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here');
    expect(await items(page)).toEqual(['One.', 'Two', 'Three']);
    await remove(0);

    // notes are one thing: later notes hold earlier ones, and they are kept apart from the slide's other edits
    const notes = page.locator('#notes');
    const addNote = async text => {
      await notes.click();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.type(text);
      await page.keyboard.press('Escape');
    };
    await addNote(' one');
    await type(`${CUR} h2`, '!');
    await addNote(' two');
    await remove(1);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here');
    await expect(page.locator(`${CUR} .s-notes`)).toContainText('Say this one two');
    await remove(0);
    await expect(warn).toHaveCount(1);
    await remove(0);
    await expect(what).toHaveCount(0);
    await expect(page.locator(`${CUR} .s-notes`).evaluate(n => n.textContent.trim())).resolves.toBe('Say this');
  });

  test('Clear takes back every unsaved edit, on a second click, and stays on the slide', async ({ page }) => {
    await fakeDialog(page);
    await openKnown(page);
    const clear = page.locator('.e-clear-edits'), rows = page.locator('.e-change');
    const html = n => page.locator('.slide').nth(n).evaluate(s => s.innerHTML);
    const addBang = async () => {
      await retype(page, '!');
    };
    // at the bottom of the pane, with nothing to clear yet; it is not the Clear of the suggestions
    await expect(clear).toBeVisible();
    await expect(clear).toBeDisabled();
    const box = await clear.boundingBox(), pane = await page.locator('#edit').boundingBox();
    expect(box.y + box.height).toBeGreaterThan(pane.y + pane.height - 24);
    await expect(page.locator('.e-clear')).toBeHidden();

    const sources = [await html(0), await html(1)];
    await addBang();
    await clickOn(page, `${CUR} li:nth-child(2)`);
    await page.keyboard.press('Delete');
    await page.locator('.e-thumb').nth(1).click();
    await addBang();
    await page.locator('.e-thumb').nth(0).click();
    await expect(rows).toHaveCount(3);
    await expect(clear).toBeEnabled();

    // the first click only asks, and the question goes away by itself
    await clear.click();
    await expect(clear).toHaveText('Click again');
    await expect(rows).toHaveCount(3);
    await expect(clear).toHaveText('Clear', { timeout: 4000 });
    await expect(rows).toHaveCount(3);

    await clear.click();
    await clear.click();
    await expect(rows).toHaveCount(0);
    await expect(clear).toHaveText('Clear');
    await expect(clear).toBeDisabled();
    await expect(page.locator('.e-edits-empty')).toBeVisible();
    expect(await current(page)).toBe(0);
    expect(await html(0)).toBe(sources[0]);
    expect(await html(1)).toBe(sources[1]);
    await expect(page.locator('.e-do-undo')).toBeDisabled();
    await expect(page.frameLocator('.e-thumb:nth-child(1) iframe').locator('.slide.current h2')).toHaveText('Heading here');

    // what was saved stays saved, and can still be undone; only what came after it goes
    await addBang();
    await save(page);
    await clickOn(page, `${CUR} li:nth-child(1)`);
    await page.keyboard.press('Delete');
    await clear.click();
    await clear.click();
    await expect(rows).toHaveCount(0);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!');
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);
    await undoKey(page);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here');
    await expect(rows.locator('.e-note')).toHaveText(['Undid: Changed text']);
    // Clear also takes back that undo
    await clear.click();
    await clear.click();
    await expect(rows).toHaveCount(0);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!');
  });

  test('the list of edits answers while text or notes are being typed', async ({ page }) => {
    await openKnown(page);
    const rows = page.locator('.e-change'), warn = page.locator('.e-change-warn');
    // by the mouse itself: a locator's click sees its target replaced under it and tries again, which is just what a person can't
    const del = () => clickOn(page, '.e-change-del >> nth=0');
    const addBang = async sel => {
      await typeIn(page, sel);
      await page.keyboard.press('End');
      await page.keyboard.type('!');
    };
    await addBang(`${CUR} h2`);
    await page.keyboard.press('Enter');
    await expect(rows).toHaveCount(1);

    // × while typing on the slide: that text is kept, and the edit goes
    await addBang(`${CUR} li:nth-child(2)`);
    await del();
    await expect(rows).toHaveCount(1);
    await expect(warn).toHaveCount(0);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here');
    expect(await items(page)).toEqual(['One', 'Two!', 'Three']);
    await del();
    await expect(rows).toHaveCount(0);
    expect(await items(page)).toEqual(['One', 'Two', 'Three']);

    // × while typing in the notes
    await addBang(`${CUR} h2`);
    await page.keyboard.press('Enter');
    await page.locator('#notes').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' now');
    await del();
    await expect(rows).toHaveCount(1);
    await expect(warn).toHaveCount(0);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here');
    await expect(page.locator(`${CUR} .s-notes`)).toContainText('now');
    await del();
    await expect(rows).toHaveCount(0);
    await expect(page.locator(`${CUR} .s-notes`)).not.toContainText('now');

    // a row and a slide label go to their slide, also from typing on another slide
    await addBang(`${CUR} h2`);
    await page.keyboard.press('Enter');
    await page.locator('.e-thumb').nth(1).click();
    await addBang(`${CUR} h2`);
    await clickOn(page, '.e-change >> nth=0');
    expect(await current(page)).toBe(0);
    await page.locator('.e-thumb').nth(1).click();
    await addBang(`${CUR} h2`);
    await clickOn(page, '.e-slide >> nth=0');
    expect(await current(page)).toBe(0);
    await expect(rows).toHaveCount(3);
  });

  test('pressing a suggestion mark in Edit goes to Suggest, with one set of buttons', async ({ page }) => {
    await openKnown(page);
    await page.locator('.e-mode-suggest').click();
    await suggest(page, `${CUR} h2`, 'Shorter');
    await page.locator('.e-mode-edit').click();
    await clickOn(page, `${CUR} li:nth-child(2)`);
    await expect(page.locator('.e-tools')).toBeVisible();

    await clickOn(page, '.e-marks .e-mark span');
    await expect(page.locator('#edit-ask textarea')).toHaveValue('Shorter');
    await expect(page.locator('.e-mode-suggest')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#edit .e-suggestions')).toBeVisible();
    await expect(page.locator('.e-ask-tools')).toBeVisible();
    await expect(page.locator('.e-tools')).toBeHidden();
    await expect(page.locator('.e-sel')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('#edit-ask')).toBeHidden();
    await expect(page.locator('.e-mode-suggest')).toHaveAttribute('aria-pressed', 'true');
  });

  test('the edit view opens in the mode last used in this tab, however you left it', async ({ page }) => {
    await page.keyboard.press('e');
    await expect(page.locator('.e-mode-edit')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.e-mode-suggest').click();

    // out and back in
    await page.keyboard.press('e');
    await page.keyboard.press('e');
    await expect(page.locator('.e-mode-suggest')).toHaveAttribute('aria-pressed', 'true');

    // out, a reload, and back in
    await page.keyboard.press('e');
    await page.reload();
    await expect(page.locator('#edit-bar')).toHaveCount(0);
    await page.keyboard.press('e');
    await expect(page.locator('.e-mode-suggest')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#edit .e-suggestions')).toBeVisible();
    await expect(page.locator('#notes')).toHaveAttribute('contenteditable', 'false');

    // and the same for Edit
    await page.locator('.e-mode-edit').click();
    await page.keyboard.press('e');
    await page.reload();
    await page.keyboard.press('e');
    await expect(page.locator('.e-mode-edit')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('saving', () => {
  test('saving without changes writes the deck as it was, and again the same', async ({ page }) => {
    await fakeDialog(page);
    await page.keyboard.press('e');
    const source = readFileSync(deck, 'utf8');
    const first = await save(page);
    expect(await parsed(page, first)).toBe(await parsed(page, source));
    expect(first).toMatch(/^<!doctype html>\n<html[^>]*>\n<head>/i);
    expect(first).toMatch(/\n<\/body>\n<\/html>\n$/);
    // the second press does not ask again
    await save(page);
    expect(await page.evaluate(() => window.asked)).toBe(1);

    const file = tempFile(first);
    await page.goto(pathToFileURL(file).href);
    await page.keyboard.press('e');
    expect(await save(page)).toBe(first);

    // the update command still finds the engine in it
    const check = f => spawnSync(process.execPath, [path.resolve('bin/deckfile.mjs'), 'update', '--check', f], { encoding: 'utf8' }).status;
    expect(check(file)).toBe(check(deck));
  });

  test('a saved deck opens with the changes in it and nothing of the edit view', async ({ page }) => {
    await fakeDialog(page);
    await openKnown(page);
    await retype(page, '!');
    await clickOn(page, `${CUR} li:nth-child(2)`);
    await page.locator('.e-do-delete').click();
    await page.locator('#notes').click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' now');
    // Cmd/Ctrl+S keeps what is being typed, and saves
    await page.keyboard.press('ControlOrMeta+s');
    await expect(page.locator('.e-save')).toHaveText('Saved');
    const saved = await page.evaluate(() => window.saved);

    const left = await page.evaluate(h => {
      const d = new DOMParser().parseFromString(h, 'text/html');
      return { chrome: d.querySelectorAll('#notes, #deck-controls, #edit-css, #edit-bar, #edit-rail, #edit-status, #edit, #edit-ask, #edit-layer').length,
        engine: d.querySelectorAll('.counter, .slide.current, .build.on, [contenteditable]').length,
        root: [...d.documentElement.attributes].map(a => a.name).filter(n => n !== 'lang' && n !== 'data-langs') };
    }, saved);
    expect(left).toEqual({ chrome: 0, engine: 0, root: [] });

    await page.goto(pathToFileURL(tempFile(saved)).href);
    await expect(page.locator(`${CUR} h2`)).toHaveText('Heading here!');
    expect(await items(page)).toEqual(['One', 'Three']);
    await expect(page.locator(`${CUR} .s-notes`)).toContainText('Say this now');
    await expect(page.locator(`${CUR} .counter`)).toHaveCount(1);
    await page.keyboard.press('e');
    await expect(page.locator('#edit')).toBeVisible();
  });

  test('a cancelled or failed dialog saves nothing; without a dialog the deck downloads', async ({ page }) => {
    const dialogs = recordDialogs(page);
    await page.keyboard.press('e');
    await clickOn(page, HEADING);
    await page.locator('.e-do-duplicate').click();

    await page.evaluate(() => { window.showSaveFilePicker = async () => { throw new DOMException('no', 'AbortError'); }; });
    await clickSave(page);
    await expect(page.locator('.e-save')).toHaveText('Save');
    await page.evaluate(() => { window.showSaveFilePicker = async () => { throw new DOMException('no', 'NotAllowedError'); }; });
    await clickSave(page);
    await expect(page.locator('.e-save')).toHaveText('Save failed');

    await page.evaluate(() => { delete window.showSaveFilePicker; });
    await page.locator('.e-save').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.e-save-go').click()]);
    expect(download.suggestedFilename()).toBe(path.basename(deck));
    expect(readFileSync(await download.path(), 'utf8')).toMatch(/^<!doctype html>/i);
    await expect(page.locator('.e-save')).toHaveText('Downloaded');
    // saved: the page can go without asking
    await page.reload();
    expect(dialogs).toEqual([]);
  });

  test('Save offers a public copy, says what it leaves out, then makes the deck without it and without the edit view', async ({ page }) => {
    await openOnly(page, `<!-- say hello -->
<section class="slide">
  <h2>A</h2>
  <div class="s-notes"><p>Between us</p></div>
</section>

<!-- backup -->
<section class="slide" data-skip>
  <h2>B</h2>
</section>

<section class="slide">
  <h2>C</h2>
</section>`);
    // what is not saved yet is in the copy too
    await retype(page, '2');
    const button = page.locator('.e-save'), box = page.locator('#edit-copy'), go = box.locator('.e-copy-go'), name = path.basename(deck).replace('.html', '-public.html');
    await expect(button).toHaveText('Save');
    await expect(box).toBeHidden();
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(box.locator('button b')).toHaveText(['Save', 'Save public copy…']);
    await expect(go).toContainText('without the speaker notes, the 1 skipped slide, the comments between the slides and the edit view');
    expect(await unmarked(page, '#edit-copy button')).toEqual([]);
    const fits = await box.boundingBox();
    expect(fits.x + fits.width).toBeLessThanOrEqual(1600);
    // Esc and a press elsewhere close it, and nothing is downloaded
    await page.keyboard.press('Escape');
    await expect(box).toBeHidden();
    await expect(page.locator('#edit')).toBeVisible();
    await button.click();
    await page.locator('.e-name').click();
    await expect(box).toBeHidden();
    // where the browser has a file dialog, the copy goes to the file chosen there, under the name it suggests
    await page.evaluate(() => {
      window.showSaveFilePicker = async o => ({ createWritable: async () => ({ write: async t => { window.copied = [o.suggestedName, t]; }, close: async () => {} }) });
    });
    await button.click();
    await go.click();
    await expect(button).toHaveText('Saved a copy');
    await expect(button).toHaveText('Save', { timeout: 4000 });
    const [suggested, written] = await page.evaluate(() => window.copied);
    expect(suggested).toBe(name);
    // without one, it downloads
    await page.evaluate(() => { delete window.showSaveFilePicker; });
    await button.click();
    const [download] = await Promise.all([page.waitForEvent('download'), go.click()]);
    expect(download.suggestedFilename()).toBe(name);
    await expect(box).toBeHidden();
    await expect(button).toHaveText('Downloaded');
    await expect(button).toHaveText('Save', { timeout: 4000 });
    const html = readFileSync(await download.path(), 'utf8');
    expect(written).toBe(html);
    const stage = html.slice(html.indexOf('<div id="stage"'), html.indexOf('<script data-deck="engine">\n'));
    expect(stage).toContain('<div id="stage" data-public="">');
    expect(stage.match(/<section/g)).toHaveLength(2);
    expect(stage).not.toMatch(/s-notes|data-skip|<!--/);
    expect(html).not.toMatch(/Between us|^<template data-deck="layouts">/m);
    expect(html).toMatch(/^<!doctype html>\n<html[^>]*>\n<head>/i);
    // the deck itself is as it was, with its edit still unsaved
    expect(await heads(page)).toEqual(['A2', 'B', 'C']);
    await expect(rowsSaid(page)).toHaveText(['Changed text']);

    // the engine in it has lost the edit view, and with it most of its size
    expect(html).not.toMatch(/function (buildEdit|serialize|publicCopy)\b/);
    expect(html.length).toBeLessThan(readFileSync(deck, 'utf8').length * .6);

    const copy = tempFile(html);
    await page.goto(pathToFileURL(copy).href);
    expect(await heads(page)).toEqual(['A2', 'C']);
    // the keys of the edit view do nothing, and are no error
    for (const key of ['n', 'Escape', 'Delete', 'ControlOrMeta+s', 'ControlOrMeta+z']) await page.keyboard.press(key);
    await expect(page.locator('.slide .counter')).toHaveText(['1 / 2', '2 / 2']);
    await page.keyboard.press('e');
    await expect(page.locator('#edit-bar')).toHaveCount(0);
    await expect(page.locator('#deck-controls button')).toHaveCount(hasLangs ? 5 : 4);
    await expect(page.locator('#deck-controls .c-edit')).toHaveCount(0);
    await expect(page.locator('#deck-help')).not.toContainText('Edit view');
    await page.keyboard.press('ArrowRight');
    expect(await current(page)).toBe(1);
    const pv = await openPresenter(page);
    await expect(pv.locator('.p-count')).toHaveText('Slide 2 of 2');
    await expect(pv.locator('#notes')).toHaveText('No notes for this slide.');
  });

  test('leaving asks only while something is unsaved, and that includes text being typed', async ({ page }) => {
    const dialogs = recordDialogs(page);
    await page.keyboard.press('e');
    await page.reload();
    expect(dialogs).toEqual([]);

    // an edit taken back, by Undo or by its ×, leaves nothing to ask about
    await clickOn(page, HEADING);
    await page.locator('.e-do-duplicate').click();
    await undoKey(page);
    await expect(page.locator('.e-change')).toHaveCount(0);
    await page.reload();
    expect(dialogs).toEqual([]);
    await clickOn(page, HEADING);
    await page.locator('.e-do-duplicate').click();
    await page.locator('.e-change').hover();
    await page.locator('.e-change-del').click();
    await page.reload();
    expect(dialogs).toEqual([]);

    await clickOn(page, HEADING);
    await page.locator('.e-do-duplicate').click();
    await page.reload();
    expect(dialogs).toEqual(['beforeunload']);

    await typeIn(page, HEADING);
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await page.reload();
    expect(dialogs).toEqual(['beforeunload', 'beforeunload']);
  });
});

test.describe('edit: slides', () => {
  test('New slide adds a slide after the current one, ready to type in', async ({ page }) => {
    await openKnown(page);
    const n = await page.locator('.slide').count(), was = await heads(page);
    await newSlide(page);
    expect(await heads(page)).toEqual([was[0], 'New slide', ...was.slice(1)]);
    expect(await current(page)).toBe(1);
    await expect(page.locator('.e-where')).toHaveText(`Slide 2 of ${n + 1}`);
    await expect(page.locator(`${CUR} .counter`)).toHaveText(`2 / ${n + 1}`);
    await expect(page.locator('.slide').nth(2).locator('.counter')).toHaveText(`3 / ${n + 1}`);
    expect(await page.locator(CUR).evaluate(s => s.lastElementChild.className)).toBe('counter');
    await expect(rowsSaid(page)).toHaveText(['Added slide']);
    await expect(page.locator('.e-change .e-el')).toHaveText('"New slide"');

    // the thumbnails: one more, each showing what is at its place, also past the slides the file opened with
    await expect(page.locator('.e-thumb')).toHaveCount(n + 1);
    await expect(page.locator('.e-thumb').nth(1)).toHaveClass(/e-cur/);
    await expect(thumbSlide(page, 1).locator('h2')).toHaveText('New slide');
    await expect(thumbSlide(page, 2).locator('h2')).toHaveText(was[1]);
    await page.locator('.e-thumb').last().scrollIntoViewIfNeeded();
    await expect(thumbSlide(page, n).locator('.counter')).toHaveText(`${n + 1} / ${n + 1}`);

    await retype(page, '!');
    await typeIn(page, `${CUR} li`);
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await page.keyboard.press('Enter');
    await expect(thumbSlide(page, 1).locator('h2')).toHaveText('New slide!');
    await expect(rowsSaid(page)).toHaveText(['Added slide', 'Changed text', 'Changed text']);

    // the new slide takes notes too
    await page.locator('#notes').click();
    await page.keyboard.type('Said here');
    await page.locator('.e-thumb').nth(0).click();
    await expect(page.locator('.slide').nth(1).locator('.s-notes')).toHaveText('Said here');

    // Suggest changes nothing
    await page.locator('.e-mode-suggest').click();
    await expect(page.locator('.e-do-add')).toBeHidden();
    await page.locator('.e-thumb').nth(0).hover();
    await expect(page.locator('.e-thumb').nth(0).locator('.e-thumb-del')).toBeHidden();
  });

  test('a thumbnail can be dragged to another place, with a line where it will land', async ({ page }) => {
    await openKnown(page);
    const was = await heads(page), n = was.length;
    const classes = await page.locator('.slide').nth(2).getAttribute('class');

    await dragThumb(page, 2, 0, 'top', async () => {
      await expect(page.locator('.e-thumb').nth(0)).toHaveClass(/e-drop/);
      await expect(page.locator('.e-drop')).toHaveCount(1);
    });
    await expect(page.locator('.e-drop')).toHaveCount(0);
    expect(await heads(page)).toEqual([was[2], was[0], was[1], ...was.slice(3)]);
    expect(await current(page)).toBe(0);
    await expect(page.locator(`${CUR} .counter`)).toHaveText(`1 / ${n}`);
    await expect(page.locator('.slide').nth(1).locator('.counter')).toHaveText(`2 / ${n}`);
    await expect(rowsSaid(page)).toHaveText(['Moved slide']);
    // a thumbnail shows its slide with the slide's own classes, and its iframe stays where it is
    await expect(thumbSlide(page, 0)).toHaveClass(new RegExp(classes.split(' ').join('.*')));
    await expect(thumbSlide(page, 1).locator('h2')).toHaveText(was[0]);
    await expect(thumbSlide(page, 1)).not.toHaveClass(/dark/);

    // to the bottom of another: the place after it
    await dragThumb(page, 0, 1, 'bottom');
    expect(await heads(page)).toEqual([was[0], was[2], was[1], ...was.slice(3)]);
    expect(await current(page)).toBe(1);

    // dropping it where it is, on either side, is no edit
    await dragThumb(page, 1, 1, 'top');
    await dragThumb(page, 1, 1, 'bottom');
    await dragThumb(page, 1, 0, 'bottom');
    await dragThumb(page, 1, 2, 'top');
    await expect(rowsSaid(page)).toHaveText(['Moved slide', 'Moved slide']);
    expect(await heads(page)).toEqual([was[0], was[2], was[1], ...was.slice(3)]);

    // past the last one
    await page.locator('.e-thumb').last().scrollIntoViewIfNeeded();
    await page.locator('.e-thumb').nth(n - 2).click();
    await dragThumb(page, n - 2, n - 1, 'bottom', async () => {
      await expect(page.locator('.e-thumb').last()).toHaveClass(/e-drop-end/);
    });
    expect((await heads(page)).slice(-2)).toEqual([was[n - 1], was[n - 2]]);
    expect(await current(page)).toBe(n - 1);

    // a row of a moved slide goes to where that slide is now
    await page.locator('.e-change').nth(1).click();
    expect(await current(page)).toBe((await heads(page)).indexOf(was[2]));

    // Suggest does not drag
    await page.locator('.e-thumb').first().scrollIntoViewIfNeeded();
    await page.locator('.e-mode-suggest').click();
    const before = await heads(page);
    await dragThumb(page, 2, 0);
    expect(await heads(page)).toEqual(before);
  });

  test('Cmd/Ctrl+↑ and ↓ move the current slide, in Edit and not while typing', async ({ page }) => {
    await openKnown(page);
    const was = await heads(page);
    await page.keyboard.press('ControlOrMeta+ArrowUp');
    await expect(rowsSaid(page)).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    expect(await heads(page)).toEqual([was[1], was[0], ...was.slice(2)]);
    expect(await current(page)).toBe(1);
    await page.keyboard.press('ControlOrMeta+ArrowUp');
    expect(await heads(page)).toEqual(was);
    expect(await current(page)).toBe(0);
    await expect(rowsSaid(page)).toHaveCount(2);

    // at the end there is no further to go
    await page.keyboard.press('End');
    const last = (await heads(page)).length - 1;
    expect(await current(page)).toBe(last);
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await expect(rowsSaid(page)).toHaveCount(2);
    await page.keyboard.press('Home');

    await typeIn(page, `${CUR} h2`);
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    expect(await heads(page)).toEqual(was);
    await page.keyboard.press('Escape');

    await page.locator('.e-mode-suggest').click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    expect(await heads(page)).toEqual(was);
  });

  test('a slide can be deleted from its thumbnail, except the last one left', async ({ page }) => {
    await openOnly(page, LABELLED);
    await expect(page.locator('.e-thumb')).toHaveCount(3);

    // another slide: the view stays on this one
    await page.locator('.e-thumb').nth(1).click();
    await deleteSlide(page, 0);
    expect(await heads(page)).toEqual(['B', 'C']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('B');
    await expect(page.locator(`${CUR} .counter`)).toHaveText('1 / 2');
    await expect(page.locator('.e-thumb')).toHaveCount(2);
    await expect(rowsSaid(page)).toHaveText(['Deleted slide']);
    await expect(page.locator('.e-change .e-el')).toHaveText('"A"');
    await expect(page.locator('.e-slide')).toHaveText(['Deleted slides']);
    await expect(thumbSlide(page, 0).locator('h2')).toHaveText('B');

    // the current slide: what is in its place shows
    await deleteSlide(page, 0);
    expect(await heads(page)).toEqual(['C']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('C');

    // one left, so no ×; with another one the × is back
    await page.locator('.e-thumb').nth(0).hover();
    await expect(page.locator('.e-thumb-del')).toBeHidden();
    await newSlide(page);
    await page.locator('.e-thumb').nth(0).hover();
    await expect(page.locator('.e-thumb').nth(0).locator('.e-thumb-del')).toBeVisible();

    // a click on a deleted slide's row stays put
    const at = await current(page);
    await page.locator('.e-change', { hasText: 'Deleted slide' }).first().click();
    await page.locator('.e-slide', { hasText: 'Deleted slides' }).click();
    expect(await current(page)).toBe(at);
  });

  test('Undo takes back adding, moving and deleting a slide, each edit on it staying with it', async ({ page }) => {
    await openOnly(page, LABELLED);
    await newSlide(page);
    await retype(page, '!');
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await deleteSlide(page, 3);
    expect(await heads(page)).toEqual(['A', 'B', 'New slide!']);
    await expect(rowsSaid(page)).toHaveCount(4);

    await undoKey(page);
    expect(await heads(page)).toEqual(['A', 'B', 'New slide!', 'C']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('C');
    await expect(page.locator('.slide').last().locator('.counter')).toHaveText('4 / 4');
    await expect(page.locator('.e-thumb')).toHaveCount(4);
    await undoKey(page);
    expect(await heads(page)).toEqual(['A', 'New slide!', 'B', 'C']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('New slide!');
    await undoKey(page);
    await expect(page.locator(`${CUR} h2`)).toHaveText('New slide');
    await undoKey(page);
    expect(await heads(page)).toEqual(['A', 'B', 'C']);
    await expect(page.locator('.e-thumb')).toHaveCount(3);
    await expect(rowsSaid(page)).toHaveCount(0);
    await expect(page.locator(`${CUR} .counter`)).toHaveText(`${await current(page) + 1} / 3`);
    await expect(page.locator('.e-do-undo')).toBeDisabled();
  });

  test('a slide edit can be removed on its own, and asks first when a later one cannot stand without it', async ({ page }) => {
    await openOnly(page, LABELLED);
    // three moves, of which the last is removed: the others stay. Rows go by where their slide is, so B's comes first
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.locator('.e-thumb').nth(0).click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    expect(await heads(page)).toEqual(['C', 'B', 'A']);
    await removeRow(page, 0);
    expect(await heads(page)).toEqual(['B', 'C', 'A']);
    await expect(rowsSaid(page)).toHaveCount(2);
    await expect(page.locator(`${CUR} .counter`)).toHaveText(`${await current(page) + 1} / 3`);
    expect(await page.locator('.slide').evaluateAll(s => s.map(x => x.querySelector('.counter').textContent))).toEqual(['1 / 3', '2 / 3', '3 / 3']);

    // what was edited before a move, removed after it: the counter says where the slide is now
    await clearEdits(page);
    expect(await heads(page)).toEqual(['A', 'B', 'C']);
    await page.locator('.e-thumb').nth(0).click();
    await retype(page, '!');
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await removeRow(page, 0);
    expect(await heads(page)).toEqual(['B', 'A', 'C']);
    await expect(page.locator('.slide').nth(1).locator('.counter')).toHaveText('2 / 3');
    await expect(rowsSaid(page)).toHaveText(['Moved slide']);
    await clearEdits(page);

    // edits on an added slide go with it, on a second click; those on other slides stay
    await page.locator('.e-thumb').nth(0).click();
    await newSlide(page);
    await retype(page, '!');
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.locator('.e-thumb').nth(0).click();
    await retype(page, '?');
    expect(await heads(page)).toEqual(['A?', 'B', 'New slide!', 'C']);
    const added = page.locator('.e-change', { hasText: 'Added slide' });
    await pressRowX(added);
    await expect(added.locator('.e-change-warn')).toContainText('Also removes 2 later edits');
    expect(await heads(page)).toEqual(['A?', 'B', 'New slide!', 'C']);
    await added.locator('.e-change-del').click();
    expect(await heads(page)).toEqual(['A?', 'B', 'C']);
    await expect(rowsSaid(page)).toHaveText(['Changed text']);
    await expect(page.locator('.e-thumb')).toHaveCount(3);
    await undoKey(page);
    expect(await heads(page)).toEqual(['A', 'B', 'C']);
    await expect(page.locator('.e-do-undo')).toBeDisabled();

    // a move that went after a slide no longer there goes with that slide
    await page.locator('.e-thumb').nth(0).click();
    await newSlide(page);
    await dragThumb(page, 3, 1, 'bottom');
    expect(await heads(page)).toEqual(['A', 'New slide', 'C', 'B']);
    const first = page.locator('.e-change', { hasText: 'Added slide' });
    await pressRowX(first);
    await expect(first.locator('.e-change-warn')).toContainText('Also removes 1 later edit');
    await first.locator('.e-change-del').click();
    expect(await heads(page)).toEqual(['A', 'B', 'C']);
    await expect(rowsSaid(page)).toHaveCount(0);

    // a deleted slide comes back, and the later move stays
    await deleteSlide(page, 1);
    await page.locator('.e-thumb').nth(1).click();
    await page.keyboard.press('ControlOrMeta+ArrowUp');
    expect(await heads(page)).toEqual(['C', 'A']);
    await removeRow(page, 0);
    expect(await heads(page)).toEqual(['C', 'A', 'B']);
    await expect(rowsSaid(page)).toHaveText(['Moved slide']);
    await expect(page.locator('.e-thumb')).toHaveCount(3);
  });

  test('removing an added slide does not empty the deck: the delete that needed it goes too', async ({ page }) => {
    await openOnly(page, '<section class="slide">\n  <h2>A</h2>\n</section>');
    await expect(page.locator('.e-thumb-del')).toBeHidden();
    await newSlide(page);
    await deleteSlide(page, 0);
    expect(await heads(page)).toEqual(['New slide']);
    const added = page.locator('.e-change', { hasText: 'Added slide' });
    await pressRowX(added);
    await added.locator('.e-change-del').click();
    expect(await heads(page)).toEqual(['A']);
    await expect(rowsSaid(page)).toHaveCount(0);
    await expect(page.locator('.e-thumb')).toHaveCount(1);
    await expect(page.locator(CUR)).toHaveCount(1);
  });

  test('Clear takes back every slide edit and stays on the slide', async ({ page }) => {
    await openOnly(page, LABELLED);
    await newSlide(page);
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await deleteSlide(page, 0);
    await page.locator('.e-thumb').nth(2).click();
    await expect(page.locator(`${CUR} h2`)).toHaveText('C');
    await clearEdits(page);
    expect(await heads(page)).toEqual(['A', 'B', 'C']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('C');
    await expect(page.locator('.e-thumb')).toHaveCount(3);
    await expect(rowsSaid(page)).toHaveCount(0);
    await expect(page.locator('.e-do-undo')).toBeDisabled();
  });

  test('taking back a saved slide edit is an unsaved edit, which can itself be removed', async ({ page }) => {
    await fakeDialog(page);
    await openOnly(page, LABELLED);
    await newSlide(page);
    await save(page);
    await expect(rowsSaid(page)).toHaveCount(0);

    await undoKey(page);
    expect(await heads(page)).toEqual(['A', 'B', 'C']);
    await expect(rowsSaid(page)).toHaveText(['Undid: Added slide']);
    await expect(page.locator('.e-slide')).toHaveText(['Deleted slides']);
    await removeRow(page, 0);
    expect(await heads(page)).toEqual(['A', 'New slide', 'B', 'C']);
    await expect(rowsSaid(page)).toHaveCount(0);
    await expect(page.locator('.e-thumb')).toHaveCount(4);

    await deleteSlide(page, 3);
    await save(page);
    await undoKey(page);
    expect(await heads(page)).toEqual(['A', 'New slide', 'B', 'C']);
    await expect(rowsSaid(page)).toHaveText(['Undid: Deleted slide']);
    await removeRow(page, 0);
    expect(await heads(page)).toEqual(['A', 'New slide', 'B']);

    await page.keyboard.press('ControlOrMeta+ArrowUp');
    const moved = await heads(page);
    await save(page);
    await undoKey(page);
    await expect(rowsSaid(page)).toHaveText(['Undid: Moved slide']);
    expect(await heads(page)).not.toEqual(moved);
    await removeRow(page, 0);
    expect(await heads(page)).toEqual(moved);
  });

  test('suggestions follow their slide when it moves, are flagged when it goes, and come back with Undo', async ({ page }) => {
    await openKnown(page);
    await page.locator('.e-mode-suggest').click();
    await clickOn(page, `${CUR} li:nth-child(2)`);
    await page.keyboard.type('Say it better');
    await page.keyboard.press('Enter');
    await page.locator('.e-mode-edit').click();
    await dragThumb(page, 0, 1, 'bottom');
    const count = n => page.locator('.e-thumb').nth(n).locator('.e-thumb-count');
    await expect(count(1)).toHaveText('1');
    await expect(count(0)).toBeHidden();
    await expect(page.locator('.e-go')).toHaveText(/^Slide 2 · Heading here/);
    await expect(page.locator('.e-changed')).toHaveCount(0);
    await expect(page.locator('.e-mark')).toHaveCount(1 + 3);

    await deleteSlide(page, 1);
    await expect(page.locator('.e-changed')).toHaveCount(1);
    await undoKey(page);
    await expect(page.locator('.e-changed')).toHaveCount(0);
    await expect(count(1)).toHaveText('1');
    await undoKey(page);
    await expect(count(0)).toHaveText('1');
    await expect(count(1)).toBeHidden();
    await expect(page.locator('.e-go')).toHaveText(/^Slide 1 · Heading here/);
  });

  test('a suggestion stays with its slide when a lookalike slide takes its place', async ({ page }) => {
    await openOnly(page, `<section class="slide">
  <h2>Same</h2>
  <p>On the first</p>
</section>
<section class="slide">
  <h2>Same</h2>
  <p>On the second</p>
</section>`);
    await page.locator('.e-mode-suggest').click();
    await clickOn(page, `${CUR} h2`);
    await page.keyboard.type('This one');
    await page.keyboard.press('Enter');
    await page.locator('.e-mode-edit').click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await expect(page.locator('.e-thumb').nth(1).locator('.e-thumb-count')).toHaveText('1');
    await expect(page.locator('.e-thumb').nth(0).locator('.e-thumb-count')).toBeHidden();
    await expect(page.locator('.e-changed')).toHaveCount(0);
  });

  test('a saved deck has its slides in the new order, each with its comment, and opens as it should', async ({ page }) => {
    await fakeDialog(page);
    await openOnly(page, LABELLED);
    const original = await save(page);

    // what is taken back leaves the file as it was, to the character
    await newSlide(page);
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.locator('.e-thumb').nth(1).click();
    await deleteSlide(page, 1);
    for (let k = 0; k < 3; k++) await undoKey(page);
    expect(await save(page)).toBe(original);

    // a comment moves with its slide, and a deleted slide's goes and comes back
    await page.locator('.e-thumb').nth(2).click();
    await page.keyboard.press('ControlOrMeta+ArrowUp');
    await page.keyboard.press('ControlOrMeta+ArrowUp');
    let saved = await save(page);
    expect(saved).toContain('<!-- third -->\n<section class="slide">\n  <h2>C</h2>\n</section>\n\n<!-- first -->\n<section class="slide">\n  <h2>A</h2>\n</section>\n\n<!-- second -->\n<section class="slide dark">\n  <h2>B</h2>\n</section>\n\n</div>');
    await deleteSlide(page, 2);
    saved = await save(page);
    expect(saved).not.toContain('<!-- second -->');
    await undoKey(page);
    saved = await save(page);
    expect(saved).toContain('<!-- second -->\n<section class="slide dark">');

    // a new slide is written as the others are, and the deck opens with it
    await page.locator('.e-thumb').nth(0).click();
    await newSlide(page);
    saved = await save(page);
    expect(saved).toContain('</section>\n\n<section class="slide">\n  <h2>New slide</h2>\n  <ul>\n    <li>First point</li>\n  </ul>\n</section>\n\n<!-- first -->');
    const left = await page.evaluate(h => new DOMParser().parseFromString(h, 'text/html').querySelectorAll('.counter, .slide.current, .e-thumb').length, saved);
    expect(left).toBe(0);

    await page.goto(pathToFileURL(tempFile(saved)).href);
    expect(await heads(page)).toEqual(['C', 'New slide', 'A', 'B']);
    await expect(page.locator(`${CUR} .counter`)).toHaveCount(1);
    await page.keyboard.press('e');
    await expect(page.locator('.e-thumb')).toHaveCount(4);
    await expect(thumbSlide(page, 3)).toHaveClass(/dark/);
  });

  test('the × of a thumbnail is in its top right corner, beside the count of suggestions', async ({ page }) => {
    await openKnown(page);
    const thumb = page.locator('.e-thumb').nth(0), del = thumb.locator('.e-thumb-del');
    await thumb.hover();
    const frame = await thumb.locator('.e-thumb-frame').boundingBox();
    const alone = await del.boundingBox();
    expect(frame.x + frame.width - (alone.x + alone.width)).toBeLessThan(8);
    expect(alone.x - frame.x).toBeGreaterThan(frame.width / 2);
    expect(alone.y - frame.y).toBeLessThan(8);

    await page.locator('.e-mode-suggest').click();
    await clickOn(page, `${CUR} h2`);
    await page.keyboard.type('A suggestion, so that the thumbnail has a count');
    await page.keyboard.press('Enter');
    await page.locator('.e-mode-edit').click();
    await thumb.hover();
    const count = await thumb.locator('.e-thumb-count').boundingBox(), beside = await del.boundingBox();
    expect(beside.x + beside.width).toBeLessThanOrEqual(count.x);
    expect(beside.x - frame.x).toBeGreaterThan(frame.width / 2);
  });

  test('New slide opens a menu of the layouts in the deck', async ({ page }) => {
    test.skip(!hasLayouts, 'this deck has no layouts');
    await openKnown(page);
    const menu = page.locator('#edit-layouts'), add = page.locator('.e-do-add');
    await expect(menu).toBeHidden();
    await add.click();
    await expect(menu.locator('button')).toHaveText((await layoutsIn(page)).map(l => l.name));
    await expect(add).toHaveAttribute('aria-expanded', 'true');
    expect((await menu.boundingBox()).y).toBeGreaterThanOrEqual((await add.boundingBox()).y + (await add.boundingBox()).height);
    await expect(page.locator('.e-change')).toHaveCount(0);

    // + again, Esc without leaving the view, a press elsewhere, leaving the view and Suggest all close it
    await add.click();
    await expect(menu).toBeHidden();
    await expect(add).toHaveAttribute('aria-expanded', 'false');
    await add.click();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(page.locator('#edit')).toBeVisible();
    await add.click();
    await page.locator('.e-where').click();
    await expect(menu).toBeHidden();
    await add.click();
    await page.keyboard.press('e');
    await expect(menu).toBeHidden();
    await page.keyboard.press('e');
    await expect(menu).toBeHidden();
    await add.click();
    await page.locator('.e-mode-suggest').click();
    await expect(menu).toBeHidden();
    await expect(add).toBeHidden();
  });

  test('every layout adds a slide after the current one, that fits and can be typed in', async ({ page }) => {
    test.skip(!hasLayouts, 'this deck has no layouts');
    await openKnown(page);
    const layouts = await layoutsIn(page);
    expect(layouts.length).toBeGreaterThan(1);
    for (const [k, { name, classes }] of layouts.entries()) {
      const at = await current(page);
      await newSlide(page, name);
      await expect(page.locator('#edit-layouts')).toBeHidden();
      expect(await current(page)).toBe(at + 1);
      expect(await page.locator(CUR).getAttribute('class')).toBe(classes + ' current');
      expect(await page.locator(CUR).getAttribute('data-layout')).toBeNull();
      expect(await page.locator(CUR).evaluate(s => s.scrollHeight <= s.clientHeight && s.scrollWidth <= s.clientWidth)).toBe(true);
      await expect(rowsSaid(page)).toHaveCount(k + 1);
      await expect(page.frameLocator(`.e-thumb:nth-child(${at + 2}) iframe`).locator('.slide.current')).toHaveClass(new RegExp(classes));

      const texts = page.locator(`${CUR} :is(h1, h2, h3, p, li, .kicker)`), n = await texts.count();
      expect(n).toBeGreaterThan(1);
      for (let t = 0; t < n; t++) {
        const b = await texts.nth(t).boundingBox();
        await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2);
        await expect(texts.nth(t)).toHaveAttribute('contenteditable', 'plaintext-only');
        await page.keyboard.press('Escape');
        await expect(texts.nth(t)).not.toHaveAttribute('contenteditable');
      }
      await page.keyboard.press('Escape');
    }
    // what is added is taken back like any other edit
    const was = await page.locator('.e-thumb').count();
    await undoKey(page);
    await expect(page.locator('.e-thumb')).toHaveCount(was - 1);
  });

  test('a deck with one layout or none adds a slide at once, without a menu', async ({ page }) => {
    const html = readFileSync(deck, 'utf8').replace(LAYOUTS, '');
    const open = async file => {
      await page.goto(pathToFileURL(tempFile(file)).href);
      await page.keyboard.press('e');
      await page.locator('.e-do-add').click();
      await expect(page.locator('#edit-layouts')).toBeHidden();
    };
    await open(html);
    await expect(page.locator(`${CUR} h2`)).toHaveText('New slide');
    await expect(page.locator(`${CUR} li`)).toHaveText('First point');
    await open(html.replace('<div id="stage">', '<template data-deck="layouts"></template>\n<div id="stage">'));
    await expect(page.locator(`${CUR} h2`)).toHaveText('New slide');
    await open(html.replace('<div id="stage">', '<template data-deck="layouts"><section class="slide dark" data-layout="Mine"><h2>My own</h2></section></template>\n<div id="stage">'));
    await expect(page.locator(`${CUR} h2`)).toHaveText('My own');
    await expect(page.locator(CUR)).toHaveClass(/dark/);
  });

  test('a deck can have layouts of its own', async ({ page }) => {
    const mine = '<template data-deck="layouts"><section class="slide" data-layout="Plain"><h2>Plain one</h2></section><section class="slide dark" data-layout="Big"><h2>Big one</h2></section></template>\n';
    const html = readFileSync(deck, 'utf8').replace(LAYOUTS, '').replace('<div id="stage">', mine + '<div id="stage">');
    await page.goto(pathToFileURL(tempFile(html)).href);
    await page.keyboard.press('e');
    await page.locator('.e-do-add').click();
    await expect(page.locator('#edit-layouts button')).toHaveText(['Plain', 'Big']);
    await expect(previewOf(page, 1).locator('h2')).toHaveText('Big one');
    await expect(previewOf(page, 1)).toHaveClass(/dark/);
    await page.locator('#edit-layouts').getByRole('button', { name: 'Big' }).click();
    await expect(page.locator(`${CUR} h2`)).toHaveText('Big one');
    await expect(page.locator(CUR)).toHaveClass(/dark/);
  });

  test('a saved deck keeps its layouts, with the slide added from one written clean', async ({ page }) => {
    test.skip(!hasLayouts, 'this deck has no layouts');
    await fakeDialog(page);
    await openKnown(page);
    await newSlide(page, (await layoutsIn(page))[0].name);
    await page.locator('.e-do-add').click();
    const saved = await save(page);
    expect(saved).toContain(readFileSync(deck, 'utf8').match(LAYOUTS)[0]);
    expect(stageOf(saved)).toContain('<section class="slide dark title">\n  <h1>Title</h1>');
    expect(stageOf(saved)).not.toContain('data-layout');
    expect(await page.evaluate(h => new DOMParser().parseFromString(h, 'text/html').querySelectorAll('#edit-layouts').length, saved)).toBe(0);

    await page.goto(pathToFileURL(tempFile(saved)).href);
    await page.keyboard.press('e');
    await page.locator('.e-do-add').click();
    await expect(page.locator('#edit-layouts')).toBeVisible();
  });

  test('the slide buttons have a section of their own, left of the Edit and Suggest switch', async ({ page }) => {
    await openKnown(page);
    const section = page.locator('.e-slide-tools'), mode = page.locator('.e-mode');
    await expect(section.locator('button')).toHaveCount(4);
    await expect(section.locator('.e-do-add')).toBeVisible();
    const left = await section.boundingBox(), right = await mode.boundingBox();
    expect(left.x + left.width).toBeLessThanOrEqual(right.x);

    // beside the buttons of a selection, as a section of its own; in Suggest it goes, line and all
    await clickOn(page, `${CUR} h2`);
    const tools = await page.locator('.e-tools').boundingBox();
    expect(tools.x + tools.width).toBeLessThanOrEqual((await section.boundingBox()).x);
    await page.locator('.e-mode-suggest').click();
    await expect(section).toBeHidden();
  });

  test('words say what the sections of the toolbar are for, and they fit at 1024x768', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openKnown(page);
    const label = page.locator('.e-tools .e-tools-label');
    await expect(label).toBeHidden();
    await expect(page.locator('.e-slide-tools .e-tools-label')).toHaveText('Slide');
    await expect(page.locator('.e-do-add')).toHaveText('');
    await expect(page.locator('.e-do-add')).toHaveAttribute('aria-label', 'New slide');
    await expect(page.locator('.e-do-add svg')).toBeVisible();

    await clickOn(page, `${CUR} h2`);
    await expect(label).toHaveText('Selection');
    await expect(label).toBeVisible();
    const boxes = await page.locator('#edit-bar button:visible').evaluateAll(all => all.map(b => b.getBoundingClientRect()).map(r => [r.left, r.right]));
    expect(boxes.length).toBeGreaterThan(0);
    for (const [l, r] of boxes) {
      expect(l).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1024);
    }
    await page.keyboard.press('Escape');
    await expect(label).toBeHidden();
  });

  test('the toolbar duplicates the current slide, as one edit to undo or remove', async ({ page }) => {
    await fakeDialog(page);
    await openOnly(page, `<section class="slide dark" id="a" data-auto="500">
  <h2>A</h2>
  <ul>
    <li class="build">One</li>
  </ul>
  <div class="s-notes"><p>Say A</p></div>
</section>

<section class="slide">
  <h2>B</h2>
</section>`);
    const copy = page.locator('.e-do-copy-slide');
    await expect(copy).toHaveAttribute('aria-label', 'Duplicate slide');
    await copy.click();
    expect(await heads(page)).toEqual(['A', 'A', 'B']);
    expect(await current(page)).toBe(1);
    await expect(page.locator(`${CUR} .counter`)).toHaveText('2 / 3');
    await expect(page.locator('.slide .counter')).toHaveText(['1 / 3', '2 / 3', '3 / 3']);
    await expect(page.locator(CUR)).toHaveClass(/dark/);
    await expect(page.locator(CUR)).toHaveAttribute('data-auto', '500');
    await expect(page.locator(CUR)).not.toHaveAttribute('id');
    await expect(page.locator('#notes')).toContainText('Say A');
    await expect(rowsSaid(page)).toHaveText(['Duplicated slide']);
    await expect(page.locator('.e-thumb')).toHaveCount(3);
    await expect(thumbSlide(page, 1).locator('h2')).toHaveText('A');

    // the copy is a slide of its own
    await retype(page, '2');
    expect(await heads(page)).toEqual(['A', 'A2', 'B']);

    // written clean, each with its own markup
    const saved = await save(page);
    const stage = stageOf(saved);
    expect(stage.match(/<li class="build">One<\/li>/g)).toHaveLength(2);
    expect(stage.match(/id="a"/g)).toHaveLength(1);
    expect(stage).not.toMatch(/ current|class="counter"| on"/);

    // Undo takes back both, and × takes the edit made on the copy with it
    await undoKey(page);
    await undoKey(page);
    expect(await heads(page)).toEqual(['A', 'B']);
    await page.locator('.e-thumb').nth(0).click();
    await copy.click();
    await retype(page, '3');
    await expect(rowsSaid(page)).toContainText(['Undid: Duplicated slide', 'Duplicated slide']);
    const made = page.locator('.e-change').filter({ has: page.locator('.e-note', { hasText: /^Duplicated slide$/ }) });
    await pressRowX(made);
    await expect(made.locator('.e-change-warn')).toContainText('Also removes 1 later edit');
    await made.locator('.e-change-del').click();
    expect(await heads(page)).toEqual(['A', 'B']);
  });

  test('a suggestion stays on the slide that was duplicated', async ({ page }) => {
    await openKnown(page);
    await page.locator('.e-mode-suggest').click();
    await clickOn(page, `${CUR} li:nth-child(2)`);
    await page.keyboard.type('Say it better');
    await page.keyboard.press('Enter');
    await page.locator('.e-mode-edit').click();
    await page.locator('.e-do-copy-slide').click();
    await expect(page.locator('.e-thumb').nth(0).locator('.e-thumb-count')).toHaveText('1');
    await expect(page.locator('.e-thumb').nth(1).locator('.e-thumb-count')).toBeHidden();
    await expect(page.locator('.e-changed')).toHaveCount(0);
  });

  test('the toolbar deletes the current slide, unless it is the last one left', async ({ page }) => {
    await openOnly(page, LABELLED);
    const drop = page.locator('.e-do-drop-slide');
    await expect(drop).toHaveAttribute('aria-label', 'Delete slide');
    await page.locator('.e-thumb').nth(1).click();
    await drop.click();
    expect(await heads(page)).toEqual(['A', 'C']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('C');
    await expect(rowsSaid(page)).toHaveText(['Deleted slide']);
    await drop.click();
    expect(await heads(page)).toEqual(['A']);
    await expect(page.locator(`${CUR} h2`)).toHaveText('A');
    await expect(drop).toBeDisabled();
    await undoKey(page);
    await expect(drop).toBeEnabled();
    expect(await heads(page)).toEqual(['A', 'C']);
    await undoKey(page);
    expect(await heads(page)).toEqual(['A', 'B', 'C']);

    // the element buttons and the slide buttons do different things
    await clickOn(page, `${CUR} h2`);
    await page.locator('.e-tools .e-do-delete').click();
    expect(await page.locator('.slide').count()).toBe(3);
    await expect(rowsSaid(page)).toHaveText(['Deleted']);
  });

  test('the toolbar skips the current slide and brings it back, as one edit to undo or remove', async ({ page }) => {
    await fakeDialog(page);
    await openOnly(page, LABELLED);
    const skip = page.locator('.e-do-skip-slide'), thumbs = page.locator('.e-thumb');
    await expect(skip).toHaveAttribute('aria-label', 'Skip slide');
    await expect(skip).toHaveAttribute('aria-pressed', 'false');
    await thumbs.nth(1).click();
    await skip.click();
    await expect(page.locator(CUR)).toHaveAttribute('data-skip', '');
    await expect(skip).toHaveAttribute('aria-pressed', 'true');
    await expect(thumbs.nth(1)).toHaveClass(/e-skip/);
    await expect(thumbs.nth(0)).not.toHaveClass(/e-skip/);
    // it says so above the slide and on the thumbnail, and nowhere on a slide that is shown
    const flag = page.locator('.e-skipped');
    await expect(flag).toBeVisible();
    await expect(flag).toHaveText('Skipped: not in the show');
    await expect(thumbs.nth(1).locator('.e-thumb-skip')).toBeVisible();
    await expect(thumbs.nth(0).locator('.e-thumb-skip')).toBeHidden();
    const above = await flag.boundingBox(), slide = await page.locator(CUR).boundingBox();
    expect(above.y + above.height).toBeLessThanOrEqual(slide.y);
    await thumbs.nth(0).click();
    await expect(flag).toBeHidden();
    await thumbs.nth(1).click();
    await expect(flag).toBeVisible();
    await expect(rowsSaid(page)).toHaveText(['Skipped slide']);
    // the other slides are numbered without it, in their thumbnails too
    await expect(page.locator('.slide .counter')).toHaveText(['1 / 2', '', '2 / 2']);
    await expect(thumbSlide(page, 2).locator('.counter')).toHaveText('2 / 2');

    // the edit view still goes to it and edits it; the show does not
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    expect(await current(page)).toBe(1);
    await retype(page, '2');
    expect(await heads(page)).toEqual(['A', 'B2', 'C']);
    // a show started on it shows it, without a number; from there the show goes on and does not come back to it
    await page.locator('.e-show').click();
    expect(await current(page)).toBe(1);
    await expect(page.locator(`${CUR} .counter`)).toHaveText('');
    await page.keyboard.press('ArrowRight');
    expect(await current(page)).toBe(2);
    await page.keyboard.press('ArrowLeft');
    expect(await current(page)).toBe(0);
    await page.keyboard.press('e');

    expect(stageOf(await save(page))).toContain('<section class="slide dark" data-skip="">');

    // the button brings it back; × on that edit leaves the text typed since
    await thumbs.nth(1).click();
    await skip.click();
    await expect(page.locator(CUR)).not.toHaveAttribute('data-skip');
    await expect(skip).toHaveAttribute('aria-pressed', 'false');
    await expect(rowsSaid(page)).toHaveText(['Unskipped slide']);
    await undoKey(page);
    await expect(page.locator(CUR)).toHaveAttribute('data-skip', '');
    await undoKey(page);
    await undoKey(page);
    await expect(page.locator(CUR)).not.toHaveAttribute('data-skip');
    await expect(page.locator('.slide .counter')).toHaveText(['1 / 3', '2 / 3', '3 / 3']);
    await expect(thumbSlide(page, 2).locator('.counter')).toHaveText('3 / 3');
    await expect(thumbs.nth(1)).not.toHaveClass(/e-skip/);
    await expect(page.locator('.e-skipped')).toBeHidden();
    // back to the deck as saved, where it is skipped
    await clearEdits(page);
    await expect(page.locator(CUR)).toHaveAttribute('data-skip', '');
    await skip.click();
    await retype(page, '3');
    await pressRowX(rowSaying(page, 'Unskipped slide'));
    await expect(page.locator(CUR)).toHaveAttribute('data-skip', '');
    expect(await heads(page)).toEqual(['A', 'B23', 'C']);
    await expect(rowsSaid(page)).toHaveText(['Changed text']);

    // × on the first of two leaves the slide as the one that is left says
    await clearEdits(page);
    await skip.click();
    await skip.click();
    await expect(rowsSaid(page)).toHaveText(['Unskipped slide', 'Skipped slide']);
    await pressRowX(rowSaying(page, 'Unskipped slide'));
    await expect(rowsSaid(page)).toHaveText(['Skipped slide']);
    await expect(page.locator(CUR)).toHaveAttribute('data-skip', '');
  });

  test('the menu of layouts shows a preview of each, loaded when it first opens', async ({ page }) => {
    test.skip(!hasLayouts, 'this deck has no layouts');
    await openKnown(page);
    const menu = page.locator('#edit-layouts'), add = page.locator('.e-do-add');
    const loaded = async () => {
      const frames = page.frames().filter(f => f.url().includes('?view'));
      const inMenu = await Promise.all(frames.map(async f => (await f.frameElement()).evaluate(e => !!e.closest('#edit-layouts'))));
      return inMenu.filter(Boolean).length;
    };
    await expect(thumbSlide(page, 0).locator('h2')).toHaveText('Heading here');
    expect(await loaded()).toBe(0);

    await add.click();
    const layouts = await layoutsIn(page);
    await expect(menu.locator('button')).toHaveText(layouts.map(l => l.name));
    for (const [k, { classes }] of layouts.entries()) {
      await expect(previewOf(page, k)).toHaveClass(new RegExp(classes));
      await expect(previewOf(page, k).locator('h1, h2').first()).toBeVisible();
      await expect(menu.getByRole('button', { name: layouts[k].name, exact: true })).toBeVisible();
    }
    await expect.poll(loaded).toBe(layouts.length);

    // hidden and shown again, it still fills its frame
    const fills = async () => {
      const frame = await menu.locator('iframe').first().boundingBox();
      const stage = await page.frameLocator('#edit-layouts button:nth-child(1) iframe').locator('#stage').boundingBox();
      return Math.abs(frame.width - stage.width) < 2 && Math.abs(frame.height - stage.height) < 2;
    };
    await expect.poll(fills).toBe(true);
    await page.keyboard.press('Escape');
    await add.click();
    await expect.poll(fills).toBe(true);

    // a click on the picture adds the layout, with no trace of it being a preview
    const at = await current(page);
    await clickOn(page, '#edit-layouts iframe >> nth=1');
    await expect(menu).toBeHidden();
    expect(await current(page)).toBe(at + 1);
    expect(await page.locator(CUR).getAttribute('class')).toBe(layouts[1].classes + ' current');
  });

  test('the menu of layouts stays in the window at 1024x768', async ({ page }) => {
    test.skip(!hasLayouts, 'this deck has no layouts');
    await page.setViewportSize({ width: 1024, height: 768 });
    await openKnown(page);
    await clickOn(page, `${CUR} h2`);
    await page.locator('.e-do-add').click();
    const b = await page.locator('#edit-layouts').boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(1024);
    expect(b.y + b.height).toBeLessThanOrEqual(768);
  });

  test('a suggestion flagged as changed still goes with its slide', async ({ page }) => {
    await openOnly(page, FOUR);
    await page.locator('.e-thumb').nth(1).click();
    await suggestOn(page, `${CUR} h2`, 'Fix B');
    await retype(page, '!');
    await expect(page.locator('.e-changed')).toHaveCount(1);

    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    expect(await heads(page)).toEqual(['A', 'C', 'D', 'B!']);
    expect(await counts(page)).toEqual([0, 0, 0, 1]);
    await expect(page.locator('.e-go')).toHaveText(/^Slide 4/);
    await expect(page.locator('.e-changed')).toHaveCount(1);
    await page.locator('.e-mode-suggest').click();
    const prompt = await copied(page);
    expect(prompt).toContain('## 1. Slide 4');
    expect(prompt).toContain('section:nth-child(4)');
    await page.locator('.e-mode-edit').click();

    // a slide added or deleted before it shifts it too
    await page.locator('.e-thumb').nth(0).click();
    await newSlide(page);
    expect(await counts(page)).toEqual([0, 0, 0, 0, 1]);
    await deleteSlide(page, 0);
    await deleteSlide(page, 0);
    expect(await counts(page)).toEqual([0, 0, 1]);
    await expect(page.locator('.e-changed')).toHaveCount(1);
  });

  test('a suggestion stays with the original when the original is edited after duplicating it', async ({ page }) => {
    await openOnly(page, FOUR);
    await suggestOn(page, `${CUR} h2`, 'About A');
    await page.locator('.e-do-copy-slide').click();
    expect(await counts(page)).toEqual([1, 0, 0, 0, 0]);
    await page.locator('.e-thumb').nth(0).click();
    await retype(page, '!');
    expect(await heads(page)).toEqual(['A!', 'A', 'B', 'C', 'D']);
    expect(await counts(page)).toEqual([1, 0, 0, 0, 0]);
    await expect(page.locator('.e-changed')).toHaveCount(1);
    await undoKey(page);
    expect(await counts(page)).toEqual([1, 0, 0, 0, 0]);
    await expect(page.locator('.e-changed')).toHaveCount(0);
  });

  test('suggestions of a deleted slide are flagged, not given to a lookalike, and Undo brings them back', async ({ page }) => {
    await openOnly(page, ['one', 'two', 'three'].map(t => `<section class="slide">\n  <h2>Same</h2>\n  <p>On ${t}</p>\n</section>`).join('\n\n'));
    await suggestOn(page, `${CUR} h2`, 'On the element');
    // and one on the slide as a whole: a pin on its background
    await page.locator('.e-mode-suggest').click();
    const b = await page.locator(CUR).boundingBox();
    await page.mouse.click(b.x + b.width - 30, b.y + 30);
    await page.keyboard.type('On the slide');
    await page.keyboard.press('Enter');
    await page.locator('.e-mode-edit').click();
    expect(await counts(page)).toEqual([2, 0, 0]);

    await deleteSlide(page, 0);
    await expect(page.locator('.e-changed')).toHaveCount(2);
    await page.locator('.e-mode-suggest').click();
    expect(await copied(page)).toContain('has changed since the suggestion was made');
    await page.locator('.e-mode-edit').click();
    await undoKey(page);
    expect(await counts(page)).toEqual([2, 0, 0]);
    await expect(page.locator('.e-changed')).toHaveCount(0);
  });

  test('removing an added slide takes along what stood on it: copies, later slides and their edits', async ({ page }) => {
    await openOnly(page, FOUR);
    await newSlide(page);
    await page.locator('.e-do-copy-slide').click();
    await retype(page, '!');
    await expect(rowsSaid(page)).toHaveCount(3);
    let added = rowSaying(page, 'Added slide');
    await pressRowX(added);
    await expect(added.locator('.e-change-warn')).toContainText('Also removes 2 later edits');
    await added.locator('.e-change-del').click();
    expect(await heads(page)).toEqual(['A', 'B', 'C', 'D']);
    await expect(rowsSaid(page)).toHaveCount(0);
    await expect(page.locator('.e-do-undo')).toBeDisabled();

    await newSlide(page);
    await newSlide(page);
    await retype(page, '?');
    added = rowSaying(page, 'Added slide').first();
    await pressRowX(added);
    await added.locator('.e-change-del').click();
    await expect(rowsSaid(page)).toHaveCount(0);
    expect(await heads(page)).toEqual(['A', 'B', 'C', 'D']);
    await expect(page.locator('.e-do-undo')).toBeDisabled();
  });

  test('saved edits taken back and then restored are undone in their own order', async ({ page }) => {
    await fakeDialog(page);
    await openOnly(page, FOUR);
    const undoTwice = async () => {
      await undoKey(page);
      await undoKey(page);
      expect(await heads(page)).toEqual(['A', 'B', 'C', 'D']);
    };
    const check = async () => {
      expect(await heads(page)).toEqual(['A', 'New slide!', 'B', 'C', 'D']);
      await expect(rowsSaid(page)).toHaveCount(0);
      // the last made goes first: the text, then the slide
      await undoKey(page);
      expect(await heads(page)).toEqual(['A', 'New slide', 'B', 'C', 'D']);
      await expect(rowsSaid(page)).toHaveText(['Undid: Changed text']);
      await undoKey(page);
      expect(await heads(page)).toEqual(['A', 'B', 'C', 'D']);
    };
    await newSlide(page);
    await retype(page, '!');
    await save(page);
    await undoTwice();

    // by Clear
    await clearEdits(page);
    await check();

    // by × on each, oldest first and newest first
    for (const order of [['Undid: Changed text', 'Undid: Added slide'], ['Undid: Added slide', 'Undid: Changed text']]) {
      await clearEdits(page);
      await save(page);
      await undoTwice();
      for (const what of order) {
        const row = rowSaying(page, what);
        await pressRowX(row);
      }
      await check();
    }
  });

  test('deleted suggestions brought back after a slide moved are on their own slide', async ({ page }) => {
    await openOnly(page, FOUR);
    await page.locator('.e-thumb').nth(1).click();
    await suggestOn(page, `${CUR} h2`, 'About B');
    await page.locator('.e-mode-suggest').click();
    await page.locator('.e-item').hover();
    await page.locator('.e-del').click();
    await page.locator('.e-mode-edit').click();
    await page.locator('.e-thumb').nth(0).click();
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    expect(await heads(page)).toEqual(['B', 'A', 'C', 'D']);
    await page.locator('.e-mode-suggest').click();
    await page.locator('.e-undo').click();
    expect(await counts(page)).toEqual([1, 0, 0, 0]);
    await expect(page.locator('.e-go')).toHaveText(/^Slide 1 · B/);
    await expect(page.locator('.e-changed')).toHaveCount(0);
  });

  test('the row of an edit on a deleted slide selects nothing', async ({ page }) => {
    await openOnly(page, FOUR);
    await page.locator('.e-thumb').nth(1).click();
    await retype(page, '!');
    await deleteSlide(page, 1);
    const at = await current(page);
    await rowSaying(page, 'Changed text').click();
    expect(await current(page)).toBe(at);
    await expect(page.locator('.e-sel')).toBeHidden();
    await expect(page.locator('.e-tools')).toBeHidden();
  });

  test('Undo in Suggest takes back slide edits too, so they are not stranded there', async ({ page }) => {
    await openOnly(page, FOUR);
    await deleteSlide(page, 0);
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await newSlide(page);
    expect(await heads(page)).toEqual(['C', 'B', 'New slide', 'D']);
    await page.locator('.e-mode-suggest').click();
    await page.locator('.e-do-undo').click();
    expect(await heads(page)).toEqual(['C', 'B', 'D']);
    await undoKey(page);
    expect(await heads(page)).toEqual(['B', 'C', 'D']);
    await undoKey(page);
    expect(await heads(page)).toEqual(['A', 'B', 'C', 'D']);
    await expect(page.locator('.e-thumb')).toHaveCount(4);
    await expect(page.locator('.e-slide-tools')).toBeHidden();
    await expect(page.locator('.e-do-undo')).toBeDisabled();
  });

  test('slide buttons and drags keep what is being typed in the slide or the notes', async ({ page }) => {
    await openOnly(page, FOUR);
    const typing = async () => {
      await typeIn(page, `${CUR} h2`);
      await page.keyboard.press('End');
      await page.keyboard.type('!');
    };
    const inNotes = async () => {
      await page.locator('#notes').click();
      await page.keyboard.type('Said');
    };
    await typing();
    await page.locator('.e-do-copy-slide').click();
    expect(await heads(page)).toEqual(['A!', 'A!', 'B', 'C', 'D']);
    await expect(rowsSaid(page)).toHaveText(['Changed text', 'Duplicated slide']);
    await undoKey(page);
    await undoKey(page);

    await typing();
    await page.locator('.e-do-drop-slide').click();
    expect(await heads(page)).toEqual(['B', 'C', 'D']);
    await undoKey(page);
    expect(await heads(page)).toEqual(['A!', 'B', 'C', 'D']);
    await undoKey(page);

    await typing();
    await page.locator('.e-do-add').click();
    await expect(page.locator(`${CUR} h2`)).not.toHaveAttribute('contenteditable');
    await page.keyboard.press('Escape');
    expect(await heads(page)).toEqual(['A!', 'B', 'C', 'D']);
    await undoKey(page);

    await typing();
    await dragThumb(page, 0, 1, 'bottom');
    expect(await heads(page)).toEqual(['B', 'A!', 'C', 'D']);
    await undoKey(page);
    await undoKey(page);

    await inNotes();
    await page.locator('.e-do-copy-slide').click();
    await expect(page.locator('.slide').nth(0).locator('.s-notes')).toContainText('Said');
    await expect(page.locator('.slide').nth(1).locator('.s-notes')).toContainText('Said');
    await undoKey(page);
    await undoKey(page);

    await inNotes();
    await page.locator('.e-do-drop-slide').click();
    await undoKey(page);
    await expect(page.locator('.slide').nth(0).locator('.s-notes')).toContainText('Said');
  });

  test('an open presenter window follows slide edits by position, without errors', async ({ page }) => {
    await openOnly(page, LABELLED);
    const [pv] = await Promise.all([page.waitForEvent('popup'), page.locator('.e-present').click()]);
    const errors = [];
    pv.on('pageerror', e => errors.push(e.message));
    await pv.route(/^https?:/, r => r.abort());
    const count = pv.locator('.p-count');
    await expect(count).toHaveText('Slide 1 of 3');

    await newSlide(page);
    await expect(count).toHaveText('Slide 2 of 3');
    // past the slides of the file it opened with: as far as it goes
    await page.locator('.e-thumb').nth(3).click();
    await expect(count).toHaveText('Slide 3 of 3');
    await page.keyboard.press('ControlOrMeta+ArrowUp');
    await expect(count).toHaveText('Slide 3 of 3');
    await page.keyboard.press('ControlOrMeta+ArrowUp');
    await expect(count).toHaveText('Slide 2 of 3');
    await deleteSlide(page, 0);
    await expect(count).toHaveText('Slide 1 of 3');
    // and it still steers the deck
    await pv.keyboard.press('ArrowDown');
    await expect.poll(() => current(page)).toBe(1);
    await expect(pv.frameLocator('.p-slide iframe').locator('.slide.current')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

// a slide with two details, one with notes of its own, and a build; then a plain slide
const DETAILED = `<section class="slide">
  <h2>Main</h2>
  <p><span class="o1" data-detail="d-one">One</span> and <button type="button" class="o2" data-detail="d-two">Two</button></p>
  <p class="build">Built</p>
  <aside class="detail" id="d-one">
    <h2>Detail one</h2>
    <p>More on one</p>
    <div class="s-notes"><p>Say one</p></div>
  </aside>
  <aside class="detail" id="d-two">
    <h2>Detail two</h2>
  </aside>
  <div class="s-notes"><p>Say main</p></div>
</section>

<section class="slide">
  <h2>After</h2>
</section>`;
const OPEN = '.slide.current .detail.open';
// the slide view of a deck with only those slides, on its first slide with no build shown
async function openDetailed(page) {
  const html = readFileSync(deck, 'utf8').replace(/<div id="stage">[\s\S]*?<\/div>\s*<script data-deck="engine">/,
    `<div id="stage">\n\n${DETAILED}\n\n</div>\n\n<script data-deck="engine">`);
  await page.goto(pathToFileURL(tempFile(html)).href);
  expect(await current(page)).toBe(0);
}

test.describe('details', () => {
  test('a detail opens with the keyboard, and saving leaves out what that takes', async ({ page }) => {
    await fakeDialog(page);
    await openDetailed(page);
    await page.keyboard.press('Tab');
    await expect(page.locator('.o1')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await expect(page.locator('.o2')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-two');
    expect(await current(page)).toBe(0);
    // → still closes it and goes on, whatever has the focus
    await page.keyboard.press('ArrowRight');
    await expect(page.locator(OPEN)).toHaveCount(0);
    expect(await builtOn(page)).toBe(1);
    await page.keyboard.press('e');
    const saved = await save(page);
    expect(saved).toContain('<span class="o1" data-detail="d-one">One</span>');
    expect(saved).toContain('<button type="button" class="o2" data-detail="d-two">Two</button>');
  });

  test('the builds of a detail show with it and take no press; a class named detail on anything but an aside is the deck\'s own', async ({ page }) => {
    await openOnly(page, `<section class="slide">
  <h2>A</h2>
  <p class="detail">Small print</p>
  <p><span class="o" data-detail="d">More</span></p>
  <aside class="detail" id="d"><p class="build">In it</p></aside>
</section>

<section class="slide">
  <h2>B</h2>
</section>`);
    await page.keyboard.press('e');
    expect(await page.locator('p.detail').evaluate(x => getComputedStyle(x).visibility)).toBe('visible');
    expect(await page.locator('p.detail').innerHTML()).toBe('Small print');
    await page.locator('.o').click();
    await expect(page.locator('#d .build')).toHaveCSS('opacity', '1');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    expect(await current(page)).toBe(1);
  });

  test('Esc in the presenter window closes a detail, and leaves the edit view of the deck as it is', async ({ page }) => {
    await openDetailed(page);
    const [pv] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('s')]);
    await expect(pv.locator('.p-count')).toHaveText('Slide 1 of 2');
    await page.locator('.o1').click();
    await pv.keyboard.press('Escape');
    await expect(page.locator(OPEN)).toHaveCount(0);
    await page.keyboard.press('e');
    await pv.keyboard.press('Escape');
    // a key the deck does follow there shows that Esc has come and gone
    await pv.keyboard.press('ArrowDown');
    await expect.poll(() => current(page)).toBe(1);
    await expect(page.locator('#edit')).toBeVisible();
  });

  test('a click opens a detail, and Esc, ← or a click outside closes it, without moving the deck', async ({ page }) => {
    await openDetailed(page);
    await expect(page.locator('.detail.open')).toHaveCount(0);
    await expect(page.locator('#d-one')).toBeHidden();
    await page.locator('.o1').click();
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await expect(page.locator('#d-one')).toBeVisible();
    await expect(page.locator('.o1')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.o2')).toHaveAttribute('aria-expanded', 'false');
    expect(await current(page)).toBe(0);
    expect(await builtOn(page)).toBe(0);
    // a click inside it keeps it open
    await page.locator('#d-one > p').first().click();
    await expect(page.locator(OPEN)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator(OPEN)).toHaveCount(0);
    await expect(page.locator('.o1')).toHaveAttribute('aria-expanded', 'false');

    // a button opens one too, and another opener switches to its detail
    await page.locator('.o2').click();
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-two');
    await page.locator('.o1').click({ force: true });
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    // the close button, a click outside, and ← each only close it
    await page.locator('#d-one .detail-close').click();
    await expect(page.locator(OPEN)).toHaveCount(0);
    await page.locator('.o1').click();
    const out = await page.locator(`${CUR} h2`).first().boundingBox();
    await page.mouse.click(out.x + 10, out.y + 10);
    await expect(page.locator(OPEN)).toHaveCount(0);
    await page.locator('.o1').click();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator(OPEN)).toHaveCount(0);
    expect(await current(page)).toBe(0);
    expect(await builtOn(page)).toBe(0);
    await expect(page.locator(`${CUR} .counter`)).toHaveText('1 / 2');
  });

  test('→ closes the open detail and goes on, to the next build and then the next slide', async ({ page }) => {
    await openDetailed(page);
    await page.locator('.o1').click();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator(OPEN)).toHaveCount(0);
    expect(await builtOn(page)).toBe(1);
    await page.locator('.o2').click();
    await page.keyboard.press('ArrowRight');
    expect(await current(page)).toBe(1);
    // back on the slide, nothing is open
    await page.keyboard.press('ArrowLeft');
    expect(await current(page)).toBe(0);
    await expect(page.locator('.detail.open')).toHaveCount(0);
  });

  test('the presenter view shows the open detail, with its notes or else those of its slide', async ({ page }) => {
    await openDetailed(page);
    const pv = await openPresenter(page);
    const cur = pv.frameLocator('.p-slide iframe');
    await expect(pv.locator('#notes')).toContainText('Say main');
    await page.locator('.o1').click();
    await expect(cur.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await expect(page.locator('#notes')).toContainText('Say one');
    await expect(pv.locator('#notes')).toContainText('Say one');
    await expect(pv.locator('.p-left')).toHaveText('A detail is open: → closes it and goes on');
    await page.locator('.o2').click({ force: true });
    await expect(cur.locator(OPEN)).toHaveAttribute('id', 'd-two');
    await expect(pv.locator('#notes')).toContainText('Say main');
    // Esc in the presenter window closes it in the deck
    await pv.keyboard.press('Escape');
    await expect(page.locator(OPEN)).toHaveCount(0);
    await expect(cur.locator('.detail.open')).toHaveCount(0);
    await expect(pv.locator('.p-count')).toHaveText('Slide 1 of 2');
  });

  test('print gives each detail a page after its slide, and leaves the page as it was', async ({ page }) => {
    await openDetailed(page);
    await page.emulateMedia({ media: 'print' });
    const pages = () => page.evaluate(() => [...document.querySelectorAll('#stage > .slide')].map(s =>
      (s.classList.contains('detail-page') ? 'page ' : '') + (s.querySelector('.detail.open')?.id || s.querySelector('h2').textContent)));
    await expect.poll(pages).toEqual(['Main', 'page d-one', 'page d-two', 'After']);
    await expect(page.locator('.detail-page .detail.open')).toHaveCount(2);
    await expect(page.locator('.detail-page .detail.open').first()).toBeVisible();
    // on the slide's own page, no detail shows
    expect(await page.locator('#stage > .slide:not(.detail-page) .detail').evaluateAll(all => all.map(x => getComputedStyle(x).visibility))).toEqual(['hidden', 'hidden']);
    expect(await page.locator('.detail-close').evaluateAll(all => all.filter(b => b.checkVisibility()).length)).toBe(0);
    const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    expect(pdf.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(4);
    await page.emulateMedia({ media: 'screen' });
    await expect(page.locator('.detail-page')).toHaveCount(0);
    await expect(page.locator('.detail.open')).toHaveCount(0);
    await expect(page.locator(`${CUR} .counter`)).toHaveText('1 / 2');
  });

  test('every detail of the deck fits its panel', async ({ page }) => {
    const over = await page.evaluate(() => [...document.querySelectorAll('.slide')].flatMap(s => {
      s.classList.add('current');
      const all = [...s.querySelectorAll('.detail')].filter(x => {
        x.classList.add('open');
        const fits = x.scrollHeight <= x.clientHeight + 1 && x.scrollWidth <= x.clientWidth + 1;
        x.classList.remove('open');
        return !fits;
      }).map(x => x.id);
      s.classList.remove('current');
      return all;
    }));
    expect(over).toEqual([]);
  });

  test('the edit view shows details as sub-slides under their slide, to edit like a slide', async ({ page }) => {
    await fakeDialog(page);
    await openOnly(page, DETAILED);
    const subs = page.locator('.e-thumb').nth(0).locator('.e-sub');
    await expect(subs).toHaveCount(2);
    await expect(page.locator('.e-thumb').nth(1).locator('.e-sub')).toHaveCount(0);
    // each loads the whole deck, so only once it is near the rail's view, as the slide thumbnails do
    await expect(subs.locator('iframe').nth(0)).toHaveAttribute('loading', 'lazy');
    await expect(page.frameLocator('.e-thumb:nth-child(1) .e-sub:nth-child(1) iframe').locator('.detail.open')).toHaveAttribute('id', 'd-one');
    await subs.nth(0).click();
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await expect(subs.nth(0)).toHaveClass(/e-cur/);
    await expect(page.locator('.e-thumb').nth(0)).not.toHaveClass(/e-cur/);
    await expect(page.locator('.e-where')).toHaveText('Slide 1 of 2, detail 1 of 2');
    await expect(page.locator('#notes')).toContainText('Say one');

    // its text and its notes are edited as on a slide
    await typeIn(page, '#d-one h2');
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await page.keyboard.press('Enter');
    await expect(page.locator('#d-one h2')).toHaveText('Detail one!');
    await expect(page.frameLocator('.e-thumb:nth-child(1) .e-sub:nth-child(1) iframe').locator('#d-one h2')).toHaveText('Detail one!');
    await subs.nth(1).click();
    await expect(page.locator('#notes')).toContainText('No notes for this detail.');
    await page.locator('#notes').click();
    await page.keyboard.type('Say two');
    await page.locator('.e-thumb-frame').nth(0).click();
    await expect(page.locator('#notes')).toContainText('Say main');
    await expect(page.locator('#d-two .s-notes')).toHaveText('Say two');
    await expect(page.locator(`${CUR} > .s-notes`)).toHaveText('Say main');
    // Esc closes the detail before it leaves the view
    await subs.nth(1).click();
    await page.keyboard.press('Escape');
    await expect(page.locator(OPEN)).toHaveCount(0);
    await expect(page.locator('#edit')).toBeVisible();

    // the file has the edits, and none of what the engine added
    const html = await save(page);
    const stage = stageOf(html);
    expect(stage).toContain('<h2>Detail one!</h2>');
    expect(stage).toContain('<aside class="detail" id="d-two">\n    <h2>Detail two</h2>\n    <div class="s-notes"><p>Say two</p></div>\n  </aside>');
    expect(stage).not.toMatch(/detail-close|aria-expanded|class="detail open"|detail-page/);
  });

  test('with a detail open, only the detail can be edited: what is behind it is out of reach', async ({ page }) => {
    await openOnly(page, DETAILED);
    await page.locator('.e-sub').nth(0).click();
    // a click on the slide behind selects nothing, a double-click types nothing
    const behind = await centre(page, `${CUR} > h2`);
    await page.mouse.click(behind.x, behind.y);
    await expect(page.locator('.e-tools')).toBeHidden();
    await page.mouse.dblclick(behind.x, behind.y);
    await expect(page.locator('#stage [contenteditable]')).toHaveCount(0);
    // in the detail, Select parent stops at the detail
    await clickOn(page, '#d-one > p');
    await expect(page.locator('.e-tools')).toBeVisible();
    await expect(page.locator('.e-do-parent')).toBeDisabled();
    await typeIn(page, '#d-one h2');
    await page.keyboard.press('Escape');
    // a suggestion behind it falls on the detail as a whole, and its levels stop there
    await page.locator('.e-mode-suggest').click();
    await page.mouse.click(behind.x, behind.y);
    await expect(page.locator('.e-ask-path')).toHaveText('Detail 1 › point');
    await page.keyboard.press('Escape');
    await clickOn(page, '#d-one > p');
    await expect(page.locator('.e-crumb').first()).toHaveText('Detail 1');
  });

  test('the dimming behind a detail covers the whole slide, in thumbnails too', async ({ page }) => {
    await openOnly(page, DETAILED);
    const sub = page.frameLocator('.e-thumb:nth-child(1) .e-sub:nth-child(1) iframe').locator('.detail.open');
    await expect(sub).toHaveCount(1);
    // the shadow that dims the slide reaches its far corner whatever the size of the window: it is set in slide pixels
    const reach = await sub.evaluate(d => {
      const spread = +getComputedStyle(d).boxShadow.match(/(\d+(?:\.\d+)?)px(?![\s\S]*px)/)[1];
      return spread - d.offsetLeft;
    });
    expect(reach).toBeGreaterThanOrEqual(0);
  });

  test('an edit in a detail keeps it open, and so do its undo and its row', async ({ page }) => {
    await openOnly(page, DETAILED);
    await page.locator('.e-sub').nth(0).click();
    await clickOn(page, '#d-one > p');
    await page.locator('.e-do-delete').click();
    await expect(page.locator('#d-one > p')).toHaveCount(0);
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await expect(page.locator('.e-sub').nth(0)).toHaveClass(/e-cur/);
    // its notes too
    await page.locator('#notes').click();
    await page.keyboard.type(' again');
    await page.locator('.e-name').click();
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    // undo, from the slide, opens the detail it was made in
    await page.locator('.e-thumb-frame').nth(1).click();
    await undoKey(page);
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await undoKey(page);
    await expect(page.locator('#d-one > p')).toHaveText('More on one');
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    // an edit on the slide itself leaves no detail open
    await page.locator('.e-thumb-frame').nth(0).click();
    await clickOn(page, `${CUR} > p.build`);
    await page.locator('.e-do-delete').click();
    await expect(page.locator('.detail.open')).toHaveCount(0);
    // the row of an edit in a detail goes to it
    await page.locator('.e-sub').nth(1).click();
    await typeIn(page, '#d-two h2');
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await page.keyboard.press('Enter');
    await page.locator('.e-thumb-frame').nth(1).click();
    await rowSaying(page, 'Changed text').click();
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-two');
    await expect(page.locator('.e-sel')).toBeVisible();
  });

  test('with a detail open, the toolbar skips and deletes the detail, not its slide', async ({ page }) => {
    await fakeDialog(page);
    await openOnly(page, DETAILED);
    const tools = page.locator('.e-slide-tools'), skip = page.locator('.e-do-skip-slide'), drop = page.locator('.e-do-drop-slide');
    await expect(tools.locator('.e-tools-label')).toHaveText('Slide');
    await page.locator('.e-sub').nth(1).click();
    await expect(tools.locator('.e-tools-label')).toHaveText('Detail');
    await expect(skip).toHaveAttribute('aria-label', 'Skip detail');
    await expect(drop).toHaveAttribute('aria-label', 'Delete detail');
    // nothing that adds slides
    await expect(page.locator('.e-do-add')).toBeHidden();
    await expect(page.locator('.e-do-copy-slide')).toBeHidden();

    await skip.click();
    await expect(page.locator('#d-two')).toHaveAttribute('data-skip', '');
    await expect(page.locator(CUR)).not.toHaveAttribute('data-skip', /.*/);
    await expect(skip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-two');
    await expect(page.locator('.e-sub').nth(1)).toHaveClass(/e-skip/);
    await expect(page.locator('.e-sub').nth(1).locator('.e-thumb-skip')).toBeVisible();
    await expect(page.locator('.e-thumb').nth(0)).not.toHaveClass(/e-skip/);
    await expect(page.locator('.e-skipped')).toHaveText('Skipped: does not open in the show');
    await expect(rowsSaid(page)).toHaveText(['Skipped detail']);
    // the slide numbers do not change
    await expect(page.locator('.slide .counter')).toHaveText(['1 / 2', '2 / 2']);
    // on its slide, the toolbar is the slide's again
    await page.locator('.e-thumb-frame').nth(0).click();
    await expect(skip).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.e-skipped')).toBeHidden();
    await expect(page.locator('.e-do-add')).toBeVisible();

    // in the show it does not open, and what opened it is not marked as something to click
    await page.keyboard.press('Escape');
    await expect(page.locator('.o2')).not.toHaveAttribute('aria-expanded', /.*/);
    await expect(page.locator('.o1')).toHaveAttribute('aria-expanded', 'false');
    await page.locator('.o2').click();
    await expect(page.locator('.detail.open')).toHaveCount(0);
    expect(await current(page)).toBe(0);
    await page.locator('.o1').click();
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await page.keyboard.press('Escape');
    // nor in the print
    await page.emulateMedia({ media: 'print' });
    await expect.poll(() => page.locator('.detail-page').count()).toBe(1);
    await page.emulateMedia({ media: 'screen' });

    // the file keeps it, skipped; undo brings it back
    await page.keyboard.press('e');
    expect(stageOf(await save(page))).toContain('<aside class="detail" id="d-two" data-skip="">');
    await undoKey(page);
    await expect(page.locator('#d-two')).not.toHaveAttribute('data-skip', /.*/);
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-two');
  });

  test('a skipped slide with a detail open is shown as skipped, and Skip then acts on the detail', async ({ page }) => {
    await openOnly(page, DETAILED);
    await page.locator('.e-do-skip-slide').click();
    await page.locator('.e-sub').nth(0).click();
    await expect(page.locator('.e-skipped')).toHaveText('Skipped: not in the show');
    await expect(page.locator('.e-do-skip-slide')).toHaveAttribute('aria-pressed', 'false');
  });

  test('deleting the detail on view goes to the next one, or else the one before, or else its slide', async ({ page }) => {
    await openOnly(page, DETAILED);
    const drop = page.locator('.e-do-drop-slide');
    await page.locator('.e-sub').nth(0).click();
    await drop.click();
    // the slide stays, with the other detail on view
    await expect(page.locator('.slide')).toHaveCount(2);
    await expect(page.locator(`${CUR} > h2`)).toHaveText('Main');
    await expect(page.locator('#d-one')).toHaveCount(0);
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-two');
    await expect(page.locator('.e-sub')).toHaveCount(1);
    await expect(page.locator('.e-sub').nth(0)).toHaveClass(/e-cur/);
    await expect(page.locator('.o1')).not.toHaveAttribute('data-detail', /.*/);
    // nor does it still look like one, open or not
    await expect(page.locator('.o1')).not.toHaveAttribute('aria-expanded', /.*/);
    await expect(rowsSaid(page)).toHaveText(['Deleted detail']);
    // the last one: back to the slide, whose toolbar is the slide's
    await drop.click();
    await expect(page.locator('.detail')).toHaveCount(0);
    await expect(page.locator('.e-thumb').nth(0)).toHaveClass(/e-cur/);
    await expect(page.locator('.e-slide-tools .e-tools-label')).toHaveText('Slide');
    await expect(drop).toHaveAttribute('aria-label', 'Delete slide');
    await expect(page.locator('.slide')).toHaveCount(2);
    // undo opens each again, in turn
    await undoKey(page);
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-two');
    await undoKey(page);
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await expect(page.locator('.e-sub')).toHaveCount(2);
  });

  test('× on another detail deletes it and leaves the view where it is', async ({ page }) => {
    await openOnly(page, DETAILED);
    await page.locator('.e-sub').nth(0).click();
    const other = page.locator('.e-sub').nth(1);
    await other.hover();
    await other.locator('.e-thumb-del').click();
    await expect(page.locator('#d-two')).toHaveCount(0);
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await expect(page.locator('.e-sub').nth(0)).toHaveClass(/e-cur/);
    // from the slide, × on a detail stays on the slide
    await page.locator('.e-thumb-frame').nth(0).click();
    const sub = page.locator('.e-sub').nth(0);
    await sub.hover();
    await sub.locator('.e-thumb-del').click();
    await expect(page.locator('.detail')).toHaveCount(0);
    await expect(page.locator('.e-thumb').nth(0)).toHaveClass(/e-cur/);
  });

  test('a public copy leaves out a skipped detail, and its opener no longer opens anything', async ({ page }) => {
    await openOnly(page, DETAILED.replace('<aside class="detail" id="d-two">', '<aside class="detail" id="d-two" data-skip>'));
    await page.evaluate(() => { delete window.showSaveFilePicker; });
    await page.locator('.e-save').click();
    await expect(page.locator('#edit-copy')).toContainText('the 1 skipped detail');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#edit-copy .e-copy-go').click()]);
    const html = readFileSync(await download.path(), 'utf8');
    const stage = html.slice(html.indexOf('<div id="stage"'), html.indexOf('<script data-deck="engine">\n'));
    expect(stage).not.toContain('d-two');
    expect(stage).toContain('data-detail="d-one"');
  });

  test('a selected element can get a detail of its own, and a detail can be deleted, with undo', async ({ page }) => {
    await openOnly(page, `<section class="slide">\n  <h2>Plain</h2>\n  <p class="t">Click me</p>\n</section>`);
    await clickOn(page, `${CUR} .t`);
    await page.locator('.e-do-detail').click();
    await expect(page.locator(`${CUR} .t`)).toHaveAttribute('data-detail', 'detail-1');
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'detail-1');
    await expect(page.locator('.e-thumb').nth(0).locator('.e-sub')).toHaveCount(1);
    await expect(rowsSaid(page)).toHaveText(['Added detail']);
    // it is shown in the slide view like any other
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.locator(`${CUR} .t`).click();
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'detail-1');
    await page.keyboard.press('e');
    // the × of its sub-slide deletes it, and what opened it no longer does
    const sub = page.locator('.e-sub').first();
    await sub.hover();
    await sub.locator('.e-thumb-del').click();
    await expect(page.locator('.detail')).toHaveCount(0);
    await expect(page.locator(`${CUR} .t`)).not.toHaveAttribute('data-detail', /.*/);
    await expect(rowsSaid(page)).toHaveText(['Added detail', 'Deleted detail']);
    await undoKey(page);
    await expect(page.locator('.detail')).toHaveCount(1);
    await expect(page.locator(`${CUR} .t`)).toHaveAttribute('data-detail', 'detail-1');
  });

  test('a duplicated slide gets details of its own, opened by its own elements', async ({ page }) => {
    await openOnly(page, DETAILED);
    await page.locator('.e-do-copy-slide').click();
    const ids = await page.locator('.slide').nth(1).locator('.detail').evaluateAll(all => all.map(x => x.id));
    expect(ids).toEqual(['d-one-2', 'd-two-2']);
    expect(await page.locator('.slide').nth(1).locator('[data-detail]').evaluateAll(all => all.map(o => o.dataset.detail))).toEqual(ids);
  });

  test('a theme may set any z-index on its details: they stay editable and open to suggestions', async ({ page }) => {
    await openOnly(page, DETAILED.replace('<section class="slide">', '<section class="slide"><style>.detail{z-index:9999}</style>'));
    await page.locator('.e-sub').nth(0).click();
    await clickOn(page, '#d-one > p');
    await expect(page.locator('.e-tools')).toBeVisible();
    await typeIn(page, '#d-one h2');
    await page.keyboard.press('Escape');
    await page.locator('.e-mode-suggest').click();
    await suggest(page, '#d-one h2', 'Shorter');
    await expect(page.locator('.e-marks .e-box')).toHaveCount(1);
  });

  test('suggestions on a detail belong to it, and show only while it is open', async ({ page }) => {
    await openOnly(page, DETAILED);
    await page.locator('.e-sub').nth(0).click();
    await page.locator('.e-mode-suggest').click();
    await suggest(page, '#d-one h2', 'Shorter');
    await expect(page.locator('.e-marks .e-box')).toHaveCount(1);
    await page.locator('.e-thumb-frame').nth(0).click();
    await expect(page.locator('.e-marks .e-box')).toHaveCount(0);
    await page.locator('.e-item').click();
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await expect(page.locator('.e-marks .e-box')).toHaveCount(1);
  });

  test('a public copy keeps the details, without their notes', async ({ page }) => {
    await openOnly(page, DETAILED);
    // without a save dialog, the public copy downloads the copy
    await page.evaluate(() => { delete window.showSaveFilePicker; });
    await page.locator('.e-save').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#edit-copy .e-copy-go').click()]);
    const html = readFileSync(await download.path(), 'utf8');
    // the stage of a public copy carries data-public
    const stage = html.slice(html.indexOf('<div id="stage"'), html.indexOf('<script data-deck="engine">\n'));
    expect(stage.match(/<aside class="detail"/g)).toHaveLength(2);
    expect(stage).not.toMatch(/Say one|Say main|detail-close|s-notes/);
    await page.goto(pathToFileURL(tempFile(html)).href);
    await page.locator('.o1').click();
    await expect(page.locator(OPEN)).toHaveAttribute('id', 'd-one');
    await expect(page.locator('#d-one .detail-close')).toBeVisible();
  });
});

// two slides in English and French: a heading with inline versions, a pair of blocks, a text in both, a list where one item
// has no French, a language switch and notes in both
const BILINGUAL = `<section class="slide">
  <h2><span lang="en">Hello</span><span lang="fr">Bonjour</span></h2>
  <p class="sub" lang="en">An English line</p>
  <p class="sub" lang="fr">Une ligne en français</p>
  <p class="both">Same in both</p>
  <p class="switch"><button type="button" data-set-lang="en">EN</button> <button type="button" data-set-lang="fr">FR</button></p>
  <div class="s-notes"><p lang="en">Say hello</p><p lang="fr">Dis bonjour</p></div>
</section>

<section class="slide">
  <h2>Second</h2>
  <ul>
    <li lang="en">One</li>
    <li lang="fr">Un</li>
    <li lang="en">Only English</li>
    <li>Plain</li>
  </ul>
</section>`;
const bilingual = (html, slides = BILINGUAL) => html
  .replace(/<html lang="en">/, '<html lang="en" data-langs="en fr">')
  .replace(/<title>[^<]*<\/title>/, '<title data-fr="Titre">Title</title>')
  .replace(/<div id="stage">[\s\S]*?<\/div>\s*<script data-deck="engine">/, `<div id="stage">\n\n${slides}\n\n</div>\n\n<script data-deck="engine">`);
async function openBilingual(page, slides) {
  await page.goto(pathToFileURL(tempFile(bilingual(readFileSync(deck, 'utf8'), slides))).href);
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
}
// the text a slide shows, as one line
const seen = (page, selector = CUR) => page.locator(selector).evaluate(el => el.innerText.replace(/\s+/g, ' ').trim());

test.describe('languages', () => {
  test('a deck with languages shows the first one, and L, a button or ?lang= shows another', async ({ page }) => {
    await openBilingual(page);
    expect(await seen(page)).toBe('Hello An English line Same in both EN FR 1 / 2');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle('Title');
    await expect(page.locator('[data-set-lang="en"]')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('l');
    expect(await seen(page)).toBe('Bonjour Une ligne en français Same in both EN FR 1 / 2');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page).toHaveTitle('Titre');
    await expect(page.locator('[data-set-lang="fr"]')).toHaveAttribute('aria-pressed', 'true');
    // the button on the slide, which does not move the deck
    await page.locator('[data-set-lang="en"]').click();
    expect(await seen(page)).toContain('Hello An English line');
    expect(await current(page)).toBe(0);
    // remembered across visits; ?lang= has the last word
    await page.locator('[data-set-lang="fr"]').click();
    await page.reload();
    expect(await seen(page)).toContain('Bonjour');
    await page.goto(page.url().split('?')[0] + '?lang=en');
    expect(await seen(page)).toContain('Hello');
  });

  test('a text without the language shown shows in the first language; an item list keeps each item apart', async ({ page }) => {
    await openBilingual(page);
    await page.keyboard.press('l');
    await page.keyboard.press('ArrowDown');
    expect(await seen(page)).toBe('Second Un Only English Plain 2 / 2');
  });

  test('a build in two languages is one press, in either language', async ({ page }) => {
    await openBilingual(page, `<section class="slide">
  <h2>Builds</h2>
  <ul>
    <li class="build" lang="en">One</li>
    <li class="build" lang="fr">Un</li>
    <li class="build" lang="en">Two</li>
    <li class="build" lang="fr">Deux</li>
  </ul>
</section>

<section class="slide">
  <h2>After</h2>
</section>`);
    const on = () => page.locator(`${CUR} .build.on:visible`).allTextContents();
    await page.keyboard.press('ArrowRight');
    expect(await on()).toEqual(['One']);
    await page.keyboard.press('ArrowRight');
    expect(await on()).toEqual(['One', 'Two']);
    await page.keyboard.press('l');
    expect(await on()).toEqual(['Un', 'Deux']);
    await page.keyboard.press('ArrowLeft');
    expect(await on()).toEqual(['Un']);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect(await current(page)).toBe(1);
  });

  test('the notes, the presenter view and its panes follow the language; L there switches the deck', async ({ page }) => {
    await openBilingual(page);
    await page.keyboard.press('l');
    const pv = await openPresenter(page);
    // the text it shows: the other version is still in the notes, hidden
    const said = () => pv.locator('#notes').evaluate(n => n.innerText.replace(/\s+/g, ' ').trim());
    await expect.poll(said).toBe('Dis bonjour');
    const pane = pane => pv.frameLocator(pane).locator(`${CUR} h2`).evaluate(h => h.innerText);
    await expect.poll(() => pane('.p-slide iframe')).toBe('Bonjour');
    await expect(pv.frameLocator('.p-next iframe').locator(`${CUR} li:visible`).first()).toHaveText('Un');
    await pv.keyboard.press('l');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect.poll(() => pane('.p-slide iframe')).toBe('Hello');
    await expect.poll(said).toBe('Say hello');
  });

  test('print shows the language shown', async ({ page }) => {
    await openBilingual(page);
    await page.keyboard.press('l');
    await page.emulateMedia({ media: 'print' });
    expect(await seen(page, '#stage')).toContain('Bonjour Une ligne en français');
    expect(await seen(page, '#stage')).not.toContain('Hello');
  });

  test('a deck without languages has no switch, no L and no lang marks', async ({ page }) => {
    const html = readFileSync(deck, 'utf8').replace(/(<html[^>]*?) data-langs="[^"]*"/, '$1');
    await page.goto(pathToFileURL(tempFile(html)).href);
    await page.mouse.move(120, page.viewportSize().height - 60);
    await expect(page.locator('#deck-controls .c-lang')).toHaveCount(0);
    const was = await seen(page);
    await page.keyboard.press('l');
    expect(await seen(page)).toBe(was);
    await page.keyboard.press('e');
    await expect(page.locator('#edit-bar .e-lang')).toHaveCount(0);
    await expect(page.locator('.e-missing')).toBeHidden();
    // a lang outside the languages of the deck, like a quote, is left alone
    await openBilingual(page, `<section class="slide">\n  <h2>Quote</h2>\n  <p lang="de">Guten Tag</p>\n</section>`);
    await expect(page.locator('[lang="de"]')).toBeVisible();
  });

  test('the corner bar has a language button, and the shortcuts list L', async ({ page }) => {
    await openBilingual(page);
    await page.mouse.move(120, page.viewportSize().height - 60);
    const button = page.locator('#deck-controls .c-lang');
    await expect(button).toHaveAttribute('aria-label', 'Language');
    await button.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    expect(await current(page)).toBe(0);
    await page.locator('#deck-controls .c-help').click();
    await expect(page.locator('#deck-help')).toContainText('Language');
  });

  test('the edit view edits the language shown, and its switch shows the other', async ({ page }) => {
    await fakeDialog(page);
    await openBilingual(page);
    await page.keyboard.press('e');
    const lang = page.locator('#edit-bar .e-lang');
    await expect(lang).toHaveText('EN');
    await expect(lang).toHaveAttribute('aria-label', 'Language: EN, show FR');
    // a double-click types in the version shown, inline or a block, and leaves the other one alone
    await typeIn(page, `${CUR} h2 [lang="en"]`);
    await page.keyboard.press('End');
    await page.keyboard.type('!');
    await page.keyboard.press('Enter');
    await expect(page.locator(`${CUR} h2`)).toHaveText('Hello!Bonjour');
    await lang.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(lang).toHaveText('FR');
    await typeIn(page, `${CUR} .sub[lang="fr"]`);
    await page.keyboard.press('End');
    await page.keyboard.type(' !');
    await page.keyboard.press('Enter');
    await expect(page.locator(`${CUR} .sub[lang="en"]`)).toHaveText('An English line');
    await expect(page.locator(`${CUR} .sub[lang="fr"]`)).toHaveText('Une ligne en français !');
    expect(await seen(page, '#notes')).toBe('Dis bonjour');
    // the thumbnails show the language shown
    await expect(thumbSlide(page, 0).locator('h2 [lang="fr"]')).toBeVisible();
    await expect(thumbSlide(page, 0).locator('h2 [lang="en"]')).toBeHidden();

    // the file keeps both, and none of the marks of the language shown
    const html = await save(page);
    const stage = stageOf(html);
    expect(stage).toContain('<h2><span lang="en">Hello!</span><span lang="fr">Bonjour</span></h2>');
    expect(stage).not.toMatch(/data-lang-off|data-lang-missing|aria-pressed/);
    expect(html).toMatch(/<html lang="en" data-langs="en fr">/);
    expect(html).toContain('<title data-fr="Titre">Title</title>');
  });

  test('deleting, duplicating or moving a text in the edit view does the same in every language', async ({ page }) => {
    await openBilingual(page);
    await page.keyboard.press('e');
    const subs = () => page.locator(`${CUR} .sub`).evaluateAll(all => all.map(x => x.getAttribute('lang') + ':' + x.textContent));
    await clickOn(page, `${CUR} .sub[lang="en"]`);
    await page.locator('.e-do-delete').click();
    expect(await subs()).toEqual([]);
    await expect(page.locator(`${CUR} .both`)).toHaveText('Same in both');
    await undoKey(page);
    expect(await subs()).toEqual(['en:An English line', 'fr:Une ligne en français']);

    await clickOn(page, `${CUR} .sub[lang="en"]`);
    await page.locator('.e-do-duplicate').click();
    expect(await subs()).toEqual(['en:An English line', 'fr:Une ligne en français', 'en:An English line', 'fr:Une ligne en français']);
    // the copy is selected, and shows one version only
    await expect(page.locator(`${CUR} .sub:visible`)).toHaveCount(2);
    await undoKey(page);

    // Move later passes the text in both; Move earlier brings it back
    await clickOn(page, `${CUR} .sub[lang="en"]`);
    await page.locator('.e-do-later').click();
    expect(await page.locator(`${CUR} > :is(h2, p)`).evaluateAll(all => all.map(x => x.className || x.localName)))
      .toEqual(['h2', 'both', 'sub', 'sub', 'switch']);
    await page.locator('.e-do-earlier').click();
    expect(await page.locator(`${CUR} > :is(h2, p)`).evaluateAll(all => all.map(x => x.className || x.localName)))
      .toEqual(['h2', 'sub', 'sub', 'both', 'switch']);
    // the first text cannot go earlier, its versions counted as one
    await clickOn(page, `${CUR} h2`);
    await expect(page.locator('.e-do-earlier')).toBeDisabled();
  });

  test('undo, a new slide and a move past a text in two languages keep to the language shown', async ({ page }) => {
    const html = bilingual(readFileSync(deck, 'utf8'), `<section class="slide">
  <h2><span lang="en">Hello</span><span lang="fr">Bonjour</span></h2>
  <p class="plain">Plain</p>
  <p lang="en">One</p>
  <p lang="fr">Un</p>
  <p>End</p>
</section>`).replace(/<template data-deck="layouts">[\s\S]*?<\/template>/,
      '<template data-deck="layouts">\n<section class="slide" data-layout="One"><h2><span lang="en">Title</span><span lang="fr">Titre</span></h2></section>\n</template>');
    await page.goto(pathToFileURL(tempFile(html)).href);
    await page.keyboard.press('e');
    // past both versions, which stay side by side
    await clickOn(page, `${CUR} .plain`);
    await page.locator('.e-do-later').click();
    const order = () => page.locator(`${CUR} > p`).allTextContents();
    expect(await order()).toEqual(['One', 'Un', 'Plain', 'End']);
    // an edit made in English, undone in French
    await page.locator('.e-lang').click();
    await page.locator('.e-do-undo').click();
    expect(await order()).toEqual(['Plain', 'One', 'Un', 'End']);
    expect(await seen(page)).toBe('Bonjour Plain Un End 1 / 1');
    // a slide from a layout in two languages
    await page.locator('.e-do-add').click();
    await expect.poll(() => seen(page)).toBe('Titre 2 / 2');
  });

  test('the edit view counts and dims the texts that have no version in the language shown', async ({ page }) => {
    await openBilingual(page);
    await page.keyboard.press('e');
    const missing = page.locator('.e-missing');
    await expect(missing).toBeHidden();
    await page.locator('#edit-bar .e-lang').click();
    await page.locator('.e-thumb').nth(1).click();
    await expect(missing).toHaveText('1 text without FR');
    await expect(page.locator('[data-lang-missing]')).toHaveText('Only English');
    expect(+await page.locator('[data-lang-missing]').evaluate(x => getComputedStyle(x).opacity)).toBeLessThan(1);
    // not in the show
    await page.keyboard.press('Escape');
    expect(+await page.locator('[data-lang-missing]').evaluate(x => getComputedStyle(x).opacity)).toBe(1);
  });

  test('in a deck with languages, the prompt asks for each change in every language', async ({ page }) => {
    await openBilingual(page);
    await page.keyboard.press('l');
    await openSuggest(page);
    await suggest(page, `${CUR} .sub[lang="fr"]`, 'Plus court');
    const prompt = await copied(page);
    expect(prompt).toContain('The deck is in EN and FR (lang attributes): make each change in every language, unless the suggestion says otherwise.');
    expect(prompt).toContain('## 1. Slide 1: Bonjour');
    expect(prompt).toContain('"Une ligne en français"');
    // its mark stays on the slide in either language
    await page.locator('#edit-bar .e-lang').click();
    await expect(page.locator('.e-marks .e-box')).toHaveCount(1);
    await expect(page.locator('.e-item')).toHaveCount(1);
    await expect(page.locator('.e-changed')).toHaveCount(0);
  });

  test('a deck without languages writes the prompt as before', async ({ page }) => {
    const html = readFileSync(deck, 'utf8').replace(/(<html[^>]*?) data-langs="[^"]*"/, '$1');
    await page.goto(pathToFileURL(tempFile(html)).href);
    await openSuggest(page);
    await suggest(page, HEADING, 'Shorter');
    const prompt = await copied(page);
    expect(prompt).not.toContain('The deck is in');
  });

  test('a public copy keeps both languages and the switch', async ({ page }) => {
    await openBilingual(page);
    await page.keyboard.press('e');
    await page.evaluate(() => { delete window.showSaveFilePicker; });
    await page.locator('.e-save').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#edit-copy .e-copy-go').click()]);
    const html = readFileSync(await download.path(), 'utf8');
    expect(html).toContain('<span lang="fr">Bonjour</span>');
    expect(html).toContain('data-set-lang="fr"');
    expect(html).toMatch(/<html lang="en" data-langs="en fr">/);
    await page.goto(pathToFileURL(tempFile(html)).href);
    await page.keyboard.press('l');
    expect(await seen(page)).toContain('Bonjour');
  });
});
