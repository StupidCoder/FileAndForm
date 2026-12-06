import {chromium, expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const origin = process.argv[2] || 'http://127.0.0.1:4184';
const browser = await chromium.launch({channel: 'chrome'});
try {
  const page = await browser.newPage({viewport: {width: 1360, height: 900}, locale: 'en-US'});
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin);
  const card = page.getByRole('link', {name: 'SlotScene', exact: true});
  await expect
    .poll(() =>
      card
        .locator('xpath=ancestor::article')
        .locator('img')
        .evaluate((i) => i.naturalWidth)
    )
    .toBe(1260);
  await card.click();
  const views = page.getByLabel('Viewport layout'),
    tab = (name) => page.getByRole('tab', {name, exact: true});
  const field = (name) => page.getByLabel(name, {exact: true});
  await expect(page.locator('.scene-pane canvas')).toHaveCount(4);
  const top = page.getByRole('region', {name: 'Top', exact: true}).locator('canvas');
  const box = await top.boundingBox();
  const mm = box.height / (1.28 * Math.max(160 / (box.width / box.height), 88));
  const x = box.x + box.width / 2 - 42 * mm,
    y = box.y + box.height / 2 - 12 * mm;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 8 * mm, y + 3 * mm, {steps: 5});
  await page.mouse.up();
  await expect.poll(async () => Number(await field('Across face (mm)').inputValue())).toBeCloseTo(-34, 0);
  await page.getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(field('Across face (mm)')).toHaveValue('-42');
  for (const name of ['Orbit', 'Top', 'Side', 'Front']) {
    await views.selectOption(name);
    await expect(page.locator('.scene-pane')).toHaveCount(1);
    await expect(page.getByRole('region', {name, exact: true}).locator('canvas')).toBeVisible();
  }
  await page.getByRole('button', {name: 'Show four views · Front'}).click();
  await page.getByRole('button', {name: 'Expand view · Top'}).click();
  await expect(views).toHaveValue('Top');
  await page.reload();
  await expect(views).toHaveValue('Top');
  const explode = page.getByRole('button', {name: 'Explode joints'});
  await explode.click();
  await expect(explode).toHaveAttribute('aria-pressed', 'true');
  await explode.click();
  await page.getByRole('button', {name: 'Pick supporting face'}).click();
  const large = await top.boundingBox();
  await top.click({position: {x: large.width * 0.54, y: large.height * 0.59}});
  await expect(page.getByRole('button', {name: 'Cancel placement'})).toHaveCount(0);
  await tab('Design').click();
  await page.getByRole('button', {name: 'Add shape', exact: true}).click();
  const picker = page.getByRole('dialog', {name: 'Add shape'});
  await picker.getByRole('button', {name: 'Star', exact: true}).click();
  await picker.getByRole('button', {name: 'Add region', exact: true}).click();
  await expect(page.locator('.parts-list button')).toHaveCount(6);
  await tab('Assemble').click();
  await field('Support').selectOption({label: 'Cottage'});
  await expect(field('Along face (mm)')).toHaveValue('-25');
  await page.reload();
  await expect(page.locator('.parts-list button')).toHaveCount(6);
  await page.getByRole('button', {name: 'New project'}).click();
  await page.getByRole('dialog').getByRole('button', {name: 'Organizer'}).click();
  await tab('Cut layout').click();
  const [cut] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', {name: 'Export SVG'}).click(),
  ]);
  const svg = await readFile(await cut.path(), 'utf8');
  assert.match(svg, /width="[\d.]+mm"/);
  assert.match(svg, /inkscape:groupmode="layer"/);
  assert.equal((svg.match(/<path /g) || []).length, 6);
  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', {name: 'Save project'}).click(),
  ]);
  await page.locator('input[type=file]').setInputFiles(await saved.path());
  await expect(tab('Assemble')).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  await page.locator('.language-select').selectOption('de');
  await page.locator('.settings-close').click();
  await expect(page.getByRole('tab', {name: 'Zusammenbauen'})).toBeVisible();
  const mobile = await browser.newPage({
    viewport: {width: 390, height: 844},
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
  });
  await mobile.goto(new URL('/slotscene/', origin).href);
  await expect(mobile.getByLabel('Viewport layout')).toHaveValue('Orbit');
  await expect(mobile.locator('.scene-pane canvas')).toBeVisible();
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  assert.deepEqual(errors, []);
  console.log(
    'PASS: landing artwork, four and single views, dragging, undo, face placement, shared picker, nested supports, recovery, organizer SVG, project round-trip, German and mobile.'
  );
} finally {
  await browser.close();
}
