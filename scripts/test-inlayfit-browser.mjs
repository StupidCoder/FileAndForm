import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices, expect } from '@playwright/test';
import { encode } from 'fast-png';

const origin = process.argv[2] || 'http://127.0.0.1:4184';
const bitmap = (name, width, height, pixel) => ({
  name, mimeType: 'image/png',
  buffer: Buffer.from(encode({ width, height, channels: 4, depth: 8,
    data: Uint8Array.from(Array.from({ length: width * height }, (_, i) => pixel(i % width, Math.floor(i / width))).flat()) })),
});
const photo = bitmap('stock.png', 100, 60, (x, y) => [120 + x, 72 + x, 45 + y, 255]);
const artwork = bitmap('mark.png', 48, 48, (x, y) => x > 8 && x < 36 && y > 6 && y < 40 ? [41, 28, 12, 255] : [0, 0, 0, 0]);
const vector = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M10 12h60v50H10z M4 3h6v4H4z"/><circle cx="100" cy="35" r="20" fill="#783322"/></svg>';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
await mkdir('test-results', { recursive: true });

function archive(bytes) {
  const files = new Map();
  for (let offset = 0; bytes.readUInt32LE(offset) === 0x04034b50;) {
    const size = bytes.readUInt32LE(offset + 18);
    const nameSize = bytes.readUInt16LE(offset + 26);
    const name = bytes.toString('utf8', offset + 30, offset + 30 + nameSize);
    const begin = offset + 30 + nameSize + bytes.readUInt16LE(offset + 28);
    files.set(name, bytes.toString('utf8', begin, begin + size));
    offset = begin + size;
  }
  return files;
}
async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return readFile(await file.path());
}
async function chooseFile(page, button, payload) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
  await chooser.setFiles(payload);
}
async function rotationHandlePoint(handle) {
  await expect(handle).toBeVisible();
  return handle.evaluate(element => {
    const { x, y } = new DOMPoint().matrixTransform(element.getScreenCTM());
    return { x, y };
  });
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const button = name => page.getByRole('button', { name, exact: true });
  const tab = name => page.getByRole('tab', { name, exact: true });
  const field = name => page.getByRole('spinbutton', { name, exact: true });
  const section = name => page.getByRole('complementary', { name });

  console.log('Opening the editable sample and previewing shared procedural grain');
  await page.goto(origin);
  await page.getByRole('link', { name: 'InlayFit', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'File & Form - InlayFit' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Moon garden');
  await expect(page.locator('#inlay-board-grain image')).toHaveAttribute('href', /^data:image\//, { timeout: 15000 });
  await page.screenshot({ path: 'test-results/inlayfit-design.png' });
  await button('Crescent Walnut').click();
  await expect(field('Grain angle (°)')).toHaveValue('-23');
  await field('Corner radius (mm)').fill('2');
  await field('Corner radius (mm)').blur();
  await button('Delete Blossom').click();
  await expect(button('Delete Blossom')).toHaveCount(0);
  await expect(field('Corner radius (mm)')).toHaveValue('2');
  await button('Undo').click();
  await expect(button('Delete Blossom')).toBeVisible();
  await button('Undo').click();
  await expect(field('Corner radius (mm)')).toHaveValue('0');
  await field('Grain angle (°)').fill('-20');
  await button('Undo').click();
  await expect(field('Grain angle (°)')).toHaveValue('-23');
  await button('Redo').click();
  await expect(field('Grain angle (°)')).toHaveValue('-20');
  const view = page.getByRole('img', { name: 'Inlay design preview' });
  const home = await view.getAttribute('viewBox');
  await button('Zoom in').click();
  await expect(view).not.toHaveAttribute('viewBox', home);
  await button('Fit').click();
  await expect(view).toHaveAttribute('viewBox', home);

  console.log('Rotating and moving an insert over a stock photo, then checking the cut file');
  await tab('Stock').click();
  await chooseFile(page, button('Add stock photo'), photo);
  const photoDialog = page.getByRole('dialog', { name: 'Photograph stock' });
  await expect(photoDialog.getByRole('img', { name: 'Straightened stock' })).toBeVisible();
  await photoDialog.getByRole('button', { name: 'Corner 1', exact: true }).press('Shift+ArrowRight');
  await photoDialog.getByRole('button', { name: 'Use stock photo', exact: true }).click();
  await expect(button('Replace stock photo')).toBeVisible();
  const stockPart = page.locator('.inlay-stage--stock .inlay-part.is-selected');
  const before = await stockPart.getAttribute('d');
  const { x, y } = await rotationHandlePoint(page.locator('[data-stock-rotation]'));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 14, y + 3, { steps: 6 });
  await expect(field('Grain angle (°)')).not.toHaveValue('-20');
  await page.mouse.up();
  const rotated = await stockPart.getAttribute('d');
  assert.notEqual(rotated, before);
  await button('Undo').click();
  await expect(field('Grain angle (°)')).toHaveValue('-20');
  await expect(stockPart).toHaveAttribute('d', before);
  await button('Redo').click();
  await expect(stockPart).toHaveAttribute('d', rotated);
  const position = +(await field('Stock X (mm)').inputValue());
  await field('Stock X (mm)').fill(String(position + .5));
  await expect(stockPart).not.toHaveAttribute('d', rotated);
  const positioned = await stockPart.getAttribute('d');
  const stockPhoto = await page.locator('#inlay-board-grain image').getAttribute('href');
  assert.match(stockPhoto, /^data:image\//);
  await page.screenshot({ path: 'test-results/inlayfit-stock.png' });

  await tab('Cut layout').click();
  await expect(page.locator('.inlay-stage--cut .inlay-part.is-selected')).toHaveAttribute('d', positioned);
  const laser = archive(await download(page, button('Download job (ZIP)')));
  assert.match(laser.get('base-openings.svg'), /width="164mm" height="112mm"/);
  assert(laser.get('insert-stock-1.svg').includes(positioned));
  assert.equal(JSON.parse(laser.get('job-settings.json')).origin, 'top-left of each stock');
  await page.getByLabel('Receiving geometry').selectOption('cnc');
  await field('Pocket depth (mm)').fill('2.5');
  const cnc = archive(await download(page, button('Download job (ZIP)')));
  assert(cnc.has('base-pockets.svg'));
  assert.equal(JSON.parse(cnc.get('job-settings.json')).pocketDepth, 2.5);

  console.log('Testing a single opening, choosing an insert and restoring a saved fit');
  await tab('Fit test').click();
  await expect(page.getByRole('img', { name: 'Base opening' }).locator('.inlay-cut')).toHaveCount(1);
  await expect(page.getByRole('img', { name: 'Inserts' }).locator('.inlay-cut')).toHaveCount(6);
  await expect(button('Apply selected fit')).toBeDisabled();
  const coupon = archive(await download(page, button('Download fit test (ZIP)')));
  const cutContours = svg => svg.match(/<path d="([^"]*)"[^>]*stroke="#ff0000"/)[1].match(/M/g).length;
  assert.equal(cutContours(coupon.get('fit-test-opening.svg')), 1);
  assert.equal(cutContours(coupon.get('fit-test-inserts.svg')), 6);
  assert.match(coupon.get('fit-test-inserts.svg'), /#0000ff.*#ff0000/);
  assert.deepEqual(JSON.parse(coupon.get('fit-test-values.json')).clearancesMm, [-.2, -.15, -.1, -.05, 0, .05]);
  await button('Insert 6, 0.05 mm').click();
  await field('First clearance (mm)').fill('-.05');
  await expect(button('Apply selected fit')).toBeDisabled();
  await button('Insert 5, 0.15 mm').click();
  await button('Apply selected fit').click();
  await page.getByLabel('Profile name').fill('Workshop veneer');
  await page.getByLabel('Machine and cutting settings').fill('Birch settings, one pass');
  await button('Save fit profile').click();
  await expect(page.getByText('Fit profile saved in this browser.')).toBeVisible();
  await page.screenshot({ path: 'test-results/inlayfit-fit.png' });
  await tab('Design').click();
  await expect(page.getByText('Project saved in this browser.')).toBeVisible();
  const projectFile = await download(page, button('Save project'));
  assert.match(JSON.parse(projectFile).stocks[0].photo, /^data:image\//);
  assert.equal(JSON.parse(projectFile).stocks[0].kerf, 0);
  assert.equal(JSON.parse(projectFile).clearance, .15);

  await page.getByRole('textbox', { name: 'Project name' }).fill('Recovered inlay');
  await button('Exit InlayFit').click();
  const exitDialog = page.getByRole('dialog', { name: 'Leave InlayFit?' });
  await expect(exitDialog.getByRole('button', { name: 'Stay in InlayFit' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Exit InlayFit')).toBeFocused();
  await button('Exit InlayFit').click();
  await exitDialog.getByRole('button', { name: 'Leave InlayFit', exact: true }).click();
  await expect(page).toHaveURL(new URL('/', origin).href);
  await page.getByRole('link', { name: 'InlayFit', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Recovered inlay');
  await tab('Fit test').click();
  await expect(page.getByLabel('Saved profiles').locator('option', { hasText: 'Workshop veneer' })).toHaveCount(1);
  await page.getByLabel('Saved profiles').selectOption({ label: 'Workshop veneer' });
  await expect(page.getByLabel('Machine and cutting settings')).toHaveValue('Birch settings, one pass');
  await tab('Cut layout').click();
  await expect(field('Clearance per edge (mm)')).toHaveValue('0.15');
  await tab('Stock').click();
  await expect(button('Replace stock photo')).toBeVisible();

  console.log('Adding vector, bitmap, sample model and procedural inlays');
  await button('New project').click();
  await button('Start empty').click();
  await button('Add shape').click();
  const picker = page.getByRole('dialog', { name: 'Add shape', exact: true });
  const tabIn = name => picker.getByRole('tab', { name, exact: true });
  await tabIn('File').click();
  await chooseFile(page, button('Vector (SVG)'), { name: 'vector.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(vector) });
  await expect(picker.getByRole('img', { name: 'Vector preview' }).locator('path')).toHaveCount(2);
  await picker.getByRole('button', { name: 'Add region', exact: true }).click();
  await expect(section('Design controls').getByRole('button', { name: /^vector 1/ })).toBeVisible();
  await expect(section('Design controls').getByRole('button', { name: /^vector 2/ })).toBeVisible();
  await section('Design controls').getByRole('button', { name: /^vector 1/ }).click();
  await button('Separate loose pieces').click();
  await expect(section('Design controls').getByRole('button', { name: /^vector 1 1/ })).toBeVisible();
  await expect(section('Design controls').getByRole('button', { name: /^vector 1 2/ })).toBeVisible();
  await button('Add shape').click();
  await tabIn('File').click();
  await chooseFile(page, button('Bitmap (PNG, JPG)'), artwork);
  const trace = picker;
  await expect(trace.getByRole('img', { name: 'Traced paths' })).toBeVisible({ timeout: 15000 });
  await trace.getByRole('button', { name: 'Add region', exact: true }).click();
  await expect(section('Design controls').getByRole('button', { name: /^mark silhouette/ })).toBeVisible();
  await button('Add shape').click();
  await button('Star').click();
  await expect(picker.getByRole('spinbutton', { name: 'Points', exact: true })).toHaveValue('5');
  await picker.getByRole('spinbutton', { name: 'Points', exact: true }).fill('7');
  await picker.getByRole('button', { name: 'Add region', exact: true }).click();
  await expect(field('Points')).toHaveValue('7');
  await button('Add shape').click();
  await tabIn('File').click();
  await button('Vector from 3D model').click();
  const model = page.getByRole('dialog', { name: 'Select 3D model', exact: true });
  await model.getByRole('tab', { name: 'Samples', exact: true }).click();
  await button('Rose').click();
  await model.getByRole('button', { name: 'Vectorize', exact: true }).click({ timeout: 30000 });
  await model.getByRole('button', { name: 'Add region', exact: true }).click({ timeout: 30000 });
  await expect(section('Design controls').getByRole('button', { name: /^rose silhouette/i })).toBeVisible();
  await button('Add shape').click();
  await tabIn('File').click();
  await button('Vector from 3D model').click();
  await model.getByRole('tab', { name: 'Procedural', exact: true }).click();
  await model.getByRole('button', { name: 'Rosette', exact: true }).click();
  await model.getByRole('slider', { name: 'Petals', exact: true }).press('ArrowRight');
  await model.getByRole('button', { name: 'Vectorize', exact: true }).click({ timeout: 30000 });
  await model.getByRole('button', { name: 'Add region', exact: true }).click({ timeout: 30000 });
  await expect(section('Design controls').getByRole('button', { name: /^rosette silhouette/i })).toBeVisible();

  await button('Add shape').click();
  await tabIn('Text').click();
  const glyphPreview = picker.getByRole('img', { name: 'Vector preview' });
  const textBox = picker.getByRole('textbox', { name: 'Text', exact: true });
  await textBox.fill('O');
  await expect(glyphPreview).toBeVisible();
  assert.equal((await glyphPreview.locator('path').getAttribute('d')).match(/M/g).length, 2, 'The O retains its hole');
  await chooseFile(page, picker.getByRole('button', { name: 'Load font (TTF)', exact: true }),
    process.env.INLAY_TTF_FILE || 'public/assets/fonts/shapes/dmserifdisplay/DMSerifDisplay-Regular.ttf');
  await textBox.fill('O O');
  const outline = glyphPreview.locator('path');
  await expect.poll(async () => (await outline.getAttribute('d')).match(/M/g).length).toBe(4);
  const customOutline = await outline.getAttribute('d');
  const loadFont = picker.getByRole('button', { name: 'Load font (TTF)', exact: true });
  const [replacementFont] = await Promise.all([page.waitForEvent('filechooser'), loadFont.click()]);
  await replacementFont.setFiles([]);
  // Playwright intercepts the native chooser, so dispatch the browser's dismissal event on the input.
  await replacementFont.element().dispatchEvent('cancel', { bubbles: true });
  await expect(loadFont).toHaveAttribute('aria-pressed', 'true');
  await expect(textBox).toHaveValue('O O');
  await expect(outline).toHaveAttribute('d', customOutline);
  await picker.locator('.shape-fill-options > summary').click();
  await picker.getByLabel('Fill pattern', { exact: true }).selectOption('rays');
  const originField = picker.getByLabel('Pattern origin', { exact: true });
  await expect(originField).toHaveValue('word');
  const acrossWord = await outline.getAttribute('d');
  await originField.selectOption('letter');
  await expect(outline).not.toHaveAttribute('d', acrossWord);
  const individual = await outline.getAttribute('d');
  await picker.getByLabel('Insert material fills').selectOption('background');
  await expect(outline).not.toHaveAttribute('d', individual);
  await picker.getByRole('button', { name: 'Add region', exact: true }).click();
  await expect(section('Design controls').getByRole('button', { name: /^O O / })).toBeVisible();
  await page.locator('.shape-fill-options > summary').click();
  await expect(page.getByLabel('Pattern origin', { exact: true })).toHaveValue('letter');
  await page.getByLabel('Pattern origin', { exact: true }).selectOption('word');
  const savedText = JSON.parse(await download(page, button('Save project'))).regions.at(-1).shape;
  assert.deepEqual(savedText.glyphPathCounts, [2, 2]);
  assert.equal(savedText.patternOriginMode, 'word');
  assert.equal(savedText.inlayBackground, true);

  await button('Add shape').click();
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await chooseFile(page, button('Open project'), { name: 'saved.json', mimeType: 'application/json', buffer: projectFile });
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Moon garden');
  assert.deepEqual(errors, [], 'Browser errors');

  console.log('Checking mobile, German labels and shared settings');
  const mobile = await browser.newPage({ ...devices['iPhone 13'], locale: 'en-US' });
  await mobile.goto(new URL('/inlayfit/', origin).href);
  await mobile.getByRole('button', { name: 'Settings' }).click();
  const settings = mobile.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('checkbox', { name: 'Dark mode' }).check();
  await settings.getByRole('combobox', { name: 'Language' }).selectOption('de');
  await mobile.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(mobile.getByRole('heading', { name: 'Einlagen', exact: true })).toBeVisible();
  await expect(mobile.locator('html')).toHaveAttribute('data-theme', 'dark');
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await mobile.screenshot({ path: 'test-results/inlayfit-mobile.png', fullPage: true });
  await mobile.getByRole('button', { name: 'Crescent Walnut' }).tap();
  await mobile.getByRole('tab', { name: 'Material', exact: true }).tap();
  const grip = await rotationHandlePoint(mobile.locator('[data-stock-rotation]'));
  const touch = await mobile.context().newCDPSession(mobile);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: grip.x + 9, y: grip.y }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: grip.x + 20, y: grip.y + 3 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(mobile.getByRole('spinbutton', { name: 'Maserungswinkel (°)' })).not.toHaveValue('-23');
  await mobile.getByRole('tab', { name: 'Passprobe' }).click();
  await expect(mobile.getByRole('img', { name: 'Öffnung der Grundplatte' })).toBeVisible();
  await expect(mobile.getByRole('button', { name: 'Einlage 6, 0,05 mm', exact: true })).toBeVisible();
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await mobile.screenshot({ path: 'test-results/inlayfit-mobile-fit.png', fullPage: true });
  console.log('PASS: InlayFit shape and material editing, photo placement, exports, fit selection, recovery and mobile settings.');
} finally {
  await browser.close();
}
