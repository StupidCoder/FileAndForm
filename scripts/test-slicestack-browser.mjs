import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices, expect } from '@playwright/test';
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Mesh } from 'three';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

const origin = process.argv[2] || 'http://127.0.0.1:4184';
const box = new BoxGeometry(2, 1, 1.5);
const rawBox = box.toNonIndexed();
const broken = new BufferGeometry();
// This isolated open triangle crosses only the fourth sampling plane.
broken.setAttribute('position', new Float32BufferAttribute([
  ...rawBox.getAttribute('position').array,
  .1, .05, .9, .4, .115, .9, .4, .05, .9,
], 3));

function stl(name, geometry) {
  const mesh = new Mesh(geometry);
  const binary = new STLExporter().parse(mesh, { binary: true });
  geometry.dispose();
  mesh.material.dispose();
  return { name, mimeType: 'model/stl', buffer: Buffer.from(binary.buffer) };
}

const model = stl('block.stl', box);
const brokenModel = stl('open-section.stl', broken);
rawBox.dispose();

function contourRepairFixture() {
  const boxes = [
    new BoxGeometry(20, 30, 20),
    new BoxGeometry(4, 1, 6).translate(-10, -7.5, 2), // overlaps the main body in layer 2
    new BoxGeometry(.3, 1, .3).translate(10.15, 7.5, 10.15), // touches at a corner in layer 5
  ];
  const positions = boxes.flatMap(box => {
    const geometry = box.toNonIndexed();
    const points = Array.from(geometry.getAttribute('position').array);
    geometry.dispose();
    box.dispose();
    return points;
  });
  // The branch meets the triangulation diagonal on the main body's +X face.
  positions.push(10, -8.5, 13 / 3, 10, -6.5, 17 / 3, 10.36, -7.5, 5.12);
  return stl('contour-repairs.stl', new BufferGeometry().setAttribute('position', new Float32BufferAttribute(positions, 3)));
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
await mkdir('test-results', { recursive: true });

async function useModel(page, open, apply, file = model, fileLabel = 'Choose model files…') {
  await open.click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: fileLabel, exact: true }).click()]);
  await chooser.setFiles(file);
  await expect(apply).toBeEnabled({ timeout: 15000 });
}

async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return { name: file.suggestedFilename(), data: await readFile(await file.path()) };
}

async function readViewBox(svg) {
  return (await svg.getAttribute('viewBox')).split(' ').map(Number);
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const button = name => page.getByRole('button', { name, exact: true });
  const tab = name => page.getByRole('tab', { name, exact: true });
  const field = name => page.getByRole('spinbutton', { name, exact: true });

  console.log('Opening SliceStack from File & Form and slicing a known STL');
  await page.goto(origin);
  await page.getByRole('link', { name: 'SliceStack', exact: true }).click();
  await expect(page).toHaveURL(new URL('/slicestack/', origin).href);
  await expect(page.getByRole('heading', { name: 'File & Form - SliceStack' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Source on GitHub' })).toBeVisible();
  await expect(button('Settings')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);

  const dialog = page.getByRole('dialog', { name: 'Select 3D model', exact: true });
  await useModel(page, button('Select 3D model'), button('Use model'));
  await button('Use model').click();
  await expect(dialog).toHaveCount(0, { timeout: 15000 });
  await field('Longest side (mm)').fill('60');
  await field('Stock thickness (mm)').fill('5');
  await expect(page.locator('.model-viewport canvas')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Source model', 'Model setup']);
  await expect(button('Review stack')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/slicestack-model.png' });
  await tab('Slice').click();
  await expect(page.getByRole('status').filter({ hasText: '6 of 6 layers ready' })).toBeVisible({ timeout: 15000 });
  await expect(button('Arrange cut layout')).toHaveCount(0);
  await expect(button('Adjust model setup')).toHaveCount(0);
  await expect(page.locator('.stack-canvas canvas')).toBeVisible();
  await button('Source model').click();
  await expect(page.getByRole('img', { name: 'Source preview' })).toBeVisible();
  await button('Plywood').click();

  console.log('Inspecting the stack, cross-sections, assembly and hidden markings');
  await page.getByRole('slider', { name: 'Layers shown' }).press('Home');
  await expect(page.getByRole('img', { name: /Layer 1 cross-section/ })).toBeVisible();
  await page.locator('.layer-review .slice-piece').first().click();
  await expect(page.getByRole('combobox', { name: 'Inspect piece' })).toHaveValue('1.1');
  await page.getByRole('slider', { name: 'Exploded gap' }).press('ArrowRight');
  await tab('Stack').click();
  const assemblyStep = page.getByRole('slider', { name: 'Assembly step' });
  await expect(assemblyStep).toHaveAttribute('aria-valuetext', 'Step 1 of 6, piece 1.1');
  await button('Next step').click();
  await expect(assemblyStep).toHaveAttribute('aria-valuetext', 'Step 2 of 6, piece 2.1');
  await expect(page.locator('.stack-canvas canvas')).toBeVisible();
  await expect(page.getByText('Glue on top of piece 1.1', { exact: true })).toBeVisible();
  await expect(page.locator('.slice-glue-contact[data-face="bottom"]')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Show hidden markings' }).check();
  await expect(page.locator('.slice-markings')).not.toHaveCount(0);
  await page.screenshot({ path: 'test-results/slicestack-stack.png' });
  await button('Skip piece').click();
  await expect(page.getByText('Skipping pieces created one additional separate group.')).toBeVisible();
  await button('Next issue').click();
  await expect(page.getByText('No connection to the base', { exact: true })).toBeVisible();
  await button('Restore all pieces').click();
  await expect(assemblyStep).toHaveAttribute('max', '6');

  console.log('Exporting cutting sheets and verifying the restored working copy');
  await tab('Cut layout').click();
  await expect(button('Download sheet SVG')).toBeEnabled({ timeout: 15000 });
  const svg = await download(page, button('Download sheet SVG'));
  assert(svg.name.endsWith('sheet-01.svg'));
  const source = svg.data.toString();
  assert.match(source, /width="[\d.]+mm"/);
  assert(source.includes('#0000ff') && source.includes('#ff0000'));
  assert(source.indexOf('#0000ff') < source.indexOf('#ff0000'));
  const zip = await download(page, button('Download all (ZIP)'));
  assert(zip.name.endsWith('.zip'));
  assert.equal(zip.data.readUInt32LE(0), 0x04034b50);
  for (const entry of ['sheet-01.svg', 'project-summary.json', 'assembly-guide.html']) assert(zip.data.includes(entry));
  await page.screenshot({ path: 'test-results/slicestack-sheets.png' });
  await page.locator('.sheet-part path').first().click();
  await button('Show in stack').click();
  await expect(tab('Stack')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: /Piece \d+\.1/ })).toBeVisible();
  await tab('Model').click();
  await field('Longest side (mm)').fill('62');
  await button('Exit SliceStack').click();
  const exitDialog = page.getByRole('dialog', { name: 'Leave SliceStack?' });
  await expect(exitDialog.getByRole('button', { name: 'Stay in SliceStack' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Exit SliceStack')).toBeFocused();
  await button('Exit SliceStack').click();
  await exitDialog.getByRole('button', { name: 'Leave SliceStack', exact: true }).click();
  await expect(page).toHaveURL(new URL('/', origin).href);
  await page.getByRole('link', { name: 'SliceStack', exact: true }).click();
  await expect(field('Longest side (mm)')).toHaveValue('62');
  await expect(field('Stock thickness (mm)')).toHaveValue('5');
  await button('Select 3D model').click();
  await expect(dialog.getByRole('button', { name: 'Use model', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await button('Select 3D model').click();
  await dialog.getByRole('tab', { name: 'Samples', exact: true }).click();
  await dialog.getByRole('button', { name: 'Rose', exact: true }).click();
  await expect(button('Use model')).toBeEnabled({ timeout: 15000 });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('block.stl', { exact: true })).toBeVisible();

  console.log('Verifying the partial stack and gated export with an open contour');
  await useModel(page, button('Select 3D model'), button('Use model'), brokenModel);
  await button('Use model').click();
  await expect(dialog).toHaveCount(0, { timeout: 15000 });
  await expect(field('Stock thickness (mm)')).toHaveValue('5');
  await field('Longest side (mm)').fill('60');
  await tab('Slice').click();
  await expect(page.getByRole('status').filter({ hasText: '5 of 6 layers ready' })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.stack-canvas canvas')).toBeVisible();
  await button('Review layer 4').click();
  await expect(page.getByRole('img', { name: 'Layer 4 cross-section' })).toBeVisible();
  await expect(page.locator('.slice-fault rect')).toHaveCount(2);
  await page.screenshot({ path: 'test-results/slicestack-partial.png' });
  await tab('Cut layout').click();
  await expect(page.getByRole('heading', { name: 'Review your slices first', exact: true })).toBeVisible();
  await expect(button('Download all (ZIP)')).toHaveCount(0);
  await button('Review slices').click();
  await expect(page.getByRole('img', { name: 'Layer 4 cross-section' })).toBeVisible();
  console.log('Previewing, applying and undoing branch and point-contact repairs on a fixed geometry');
  await tab('Model').click();
  await useModel(page, button('Select 3D model'), button('Use model'), contourRepairFixture());
  await button('Use model').click();
  await field('Longest side (mm)').fill('30');
  await expect(field('Stock thickness (mm)')).toHaveValue('5');
  await tab('Slice').click();
  await button('Review layer 2').click({ timeout: 30000 });
  await expect(page.getByText('Branching paths need manual repair or a different sampling offset.', { exact: true })).toBeVisible();
  const junction = page.locator('.slice-fault').filter({ hasText: 'Branching junction' });
  await expect(junction.first().locator('rect')).toBeVisible();
  await page.screenshot({ path: 'test-results/slicestack-branch-junction.png' });
  await expect(page.locator('.slice-trimmed')).toBeVisible();
  await expect(page.getByText('The longest branch is 0.38 mm.', { exact: false })).toBeVisible();
  await expect(page.getByText('This repair also combines overlapping outlines.', { exact: false })).toBeVisible();
  const section = page.getByRole('img', { name: 'Layer 2 cross-section', exact: true });
  const full = await readViewBox(section);
  const junctionOrigin = junction.first().locator('circle');
  const anchor = await junctionOrigin.evaluate(fault => {
    const point = new DOMPoint(fault.cx.baseVal.value, fault.cy.baseVal.value);
    const screen = point.matrixTransform(fault.getScreenCTM());
    return { x: Math.round(screen.x), y: Math.round(screen.y) };
  });
  const anchorInView = () => section.evaluate((svg, point) => {
    const local = new DOMPoint(point.x, point.y).matrixTransform(svg.getScreenCTM().inverse());
    return [local.x, local.y];
  }, anchor);
  const before = await anchorInView();
  await page.mouse.move(anchor.x, anchor.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -500);
  await expect.poll(async () => (await readViewBox(section))[2]).toBeLessThan(full[2] / 100);
  const after = await anchorInView();
  assert(Math.hypot(after[0] - before[0], after[1] - before[1]) < 0.001, 'wheel zoom stays anchored to the fault');
  await button('Fit cross-section').click();
  await junction.first().locator('rect').click();
  await expect.poll(async () => (await readViewBox(section))[2]).toBeLessThan(full[2] / 50);
  await expect.poll(() => junctionOrigin.evaluate(fault => {
    const screen = new DOMPoint(fault.cx.baseVal.value, fault.cy.baseVal.value).matrixTransform(fault.getScreenCTM());
    const rect = fault.ownerSVGElement.getBoundingClientRect();
    return Math.hypot(screen.x - (rect.left + rect.width / 2), screen.y - (rect.top + rect.height / 2));
  })).toBeLessThan(1);
  await page.screenshot({ path: 'test-results/slicestack-branch-zoom.png' });
  const zoomed = await readViewBox(section);
  const sectionBounds = await section.boundingBox();
  const centerX = sectionBounds.x + sectionBounds.width / 2;
  const centerY = sectionBounds.y + sectionBounds.height / 2;
  await page.mouse.move(centerX, centerY);
  await page.mouse.down();
  await page.mouse.move(centerX + 30, centerY + 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await readViewBox(section))[0]).toBeLessThan(zoomed[0]);
  assert.equal((await readViewBox(section))[2], zoomed[2], 'panning preserves zoom');
  await section.press('ArrowRight');
  await button('Review layer 5').click();
  assert.deepEqual(await readViewBox(page.getByRole('img', { name: 'Layer 5 cross-section' })), full);
  await button('Review layer 2').click();
  assert.deepEqual(await readViewBox(section), full);
  await expect(field('Minimum cut feature (mm)')).toHaveValue('0.5');
  const beforeWidth = page.getByRole('checkbox', { name: 'Show outline before width filter' });
  await beforeWidth.check();
  await expect(page.locator('.slice-before-width')).toBeVisible();
  await button('Trim branches on layer 2').click();
  await expect(page.getByRole('status').filter({ hasText: '5 of 6 layers ready' })).toBeVisible();
  await button('Undo layer repair').click();
  await expect(page.getByRole('status').filter({ hasText: '4 of 6 layers ready' })).toBeVisible();
  await button('Trim branches on layer 2').click();
  await expect(page.getByRole('status').filter({ hasText: '5 of 6 layers ready' })).toBeVisible();
  await button('Review layer 5').click();
  await expect(button('Separate touching outlines')).toBeEnabled();
  await beforeWidth.check();
  await expect(page.locator('.slice-before-width')).toBeVisible();
  await page.screenshot({ path: 'test-results/slicestack-point-contact.png' });
  await button('Separate touching outlines').click();
  await expect(page.getByRole('status').filter({ hasText: '6 of 6 layers ready' })).toBeVisible();
  const contactPieces = page.getByRole('img', { name: 'Layer 5 cross-section' }).locator('.slice-piece');
  const filteredCount = await contactPieces.count();
  await field('Minimum cut feature (mm)').fill('0');
  await expect(page.locator('.slice-before-width')).toHaveCount(0);
  await expect.poll(() => contactPieces.count()).toBeGreaterThan(filteredCount);
  await expect(button('Undo layer repair')).toBeEnabled();
  await expect(page.getByRole('status').filter({ hasText: '6 of 6 layers ready' })).toBeVisible();
  await field('Minimum cut feature (mm)').fill('0.5');
  await expect(page.locator('.slice-before-width')).toBeVisible();
  await tab('Model').click();
  await expect(page.getByText('Project saved in this browser.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(field('Stock thickness (mm)')).toHaveValue('5');
  await tab('Slice').click();
  await expect(page.getByRole('status').filter({ hasText: '6 of 6 layers ready' })).toBeVisible();
  await expect(field('Minimum cut feature (mm)')).toHaveValue('0.5');

  console.log('Loading and slicing the textured Roman bust sample');
  await tab('Model').click();
  await button('Select 3D model').click();
  await dialog.getByRole('tab', { name: 'Samples', exact: true }).click();
  await dialog.getByRole('button', { name: 'Roman bust', exact: true }).click();
  await button('Use model').click({ timeout: 30000 });
  await field('Longest side (mm)').fill('150');
  await tab('Slice').click();
  await expect(page.getByRole('status').filter({ hasText: '30 of 30 layers ready' })).toBeVisible({ timeout: 30000 });
  await tab('Cut layout').click();
  await expect(button('Download all (ZIP)')).toBeEnabled({ timeout: 30000 });
  const roman = await download(page, button('Download all (ZIP)'));
  assert(roman.data.includes('sheet-01.svg') && roman.data.includes('assembly-guide.html'));
  assert.deepEqual(errors, [], 'Browser errors');

  console.log('Restoring and editing a procedural model using the same selector');
  await tab('Model').click();
  await button('Select 3D model').click();
  await dialog.getByRole('tab', { name: 'Procedural' }).click();
  await dialog.getByRole('button', { name: 'Cube', exact: true }).click();
  await dialog.getByRole('spinbutton', { name: 'Width', exact: true }).fill('1.5');
  await dialog.getByRole('button', { name: 'Use model', exact: true }).click({ timeout: 15000 });
  await expect(page.getByText('Cube', { exact: true })).toBeVisible();
  await expect(page.getByText('Project saved in this browser.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Cube', { exact: true })).toBeVisible();
  await button('Select 3D model').click();
  await expect(dialog.getByRole('spinbutton', { name: 'Width', exact: true })).toHaveValue('1.5');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();

  console.log('Following a downward assembly step on the waving Toy Robot');
  await button('Select 3D model').click();
  await dialog.getByRole('tab', { name: 'Samples', exact: true }).click();
  await dialog.getByRole('button', { name: 'Toy Robot', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Animation', exact: true }).selectOption({ label: 'Waving' });
  const pose = dialog.getByRole('slider', { name: 'Pose time', exact: true });
  for (let i = 0; i < 3; i++) await pose.press('PageUp');
  await button('Use model').click({ timeout: 20000 });
  await field('Longest side (mm)').fill('150');
  await field('Stock thickness (mm)').fill('3');
  await tab('Slice').click();
  await expect(page.getByRole('status').filter({ hasText: '50 of 50 layers ready' })).toBeVisible({ timeout: 30000 });
  await tab('Cut layout').click();
  await expect(button('Assembly guide')).toBeEnabled({ timeout: 30000 });
  const guide = (await download(page, button('Assembly guide'))).data.toString();
  const descending = guide.split('<article ').map(article =>
    article.match(/<h3>Step (\d+) · Piece ([\d.]+)<\/h3>.*?Glue to the underside of piece ([\d.]+)/s)).find(Boolean);
  assert(descending, 'The guide should include a downward attachment');
  const [, step, piece, neighbor] = descending;
  assert(Number(piece.split('.')[0]) < Number(neighbor.split('.')[0]));
  await tab('Stack').click();
  await assemblyStep.press('Home');
  for (let i = 1; i < Number(step); i++) await assemblyStep.press('ArrowRight');
  await expect(assemblyStep).toHaveValue(step);
  await expect(page.getByRole('heading', { name: `Piece ${piece}`, exact: true })).toBeVisible();
  await expect(page.getByText(`Glue to the underside of piece ${neighbor}`, { exact: true })).toBeVisible();
  await expect(page.getByText('Support this piece while the glue sets.', { exact: true })).toBeVisible();
  await expect(page.locator('.slice-glue-contact[data-face="top"]')).toBeVisible();
  await expect(page.locator('.stack-canvas canvas')).toBeVisible();
  await page.screenshot({ path: 'test-results/slicestack-robot-assembly.png' });
  assert.deepEqual(errors, [], 'Browser errors');

  const localModel = process.env.SLICES_CAPTAIN_TOAD_GLB;
  if (localModel) {
    console.log('Applying a proposed repair to a single layer of the supplied local GLB');
    const local = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    await local.goto(new URL('/slicestack/', origin).href);
    const localButton = name => local.getByRole('button', { name, exact: true });
    await localButton('Select 3D model').click();
    const [chooser] = await Promise.all([local.waitForEvent('filechooser'), localButton('Choose model files…').click()]);
    await chooser.setFiles(localModel);
    await localButton('Use model').click({ timeout: 15000 });
    await local.getByRole('tab', { name: 'Slice', exact: true }).click({ timeout: 15000 });
    await expect(local.getByRole('status').filter({ hasText: '49 of 50 layers ready' })).toBeVisible({ timeout: 15000 });
    await localButton('Review layer 26').click();
    await expect(local.locator('.slice-suggestion').first()).toBeVisible();
    await local.screenshot({ path: 'test-results/slicestack-proposed-repair.png' });
    await localButton('Apply repair to layer 26').click();
    await expect(local.getByRole('status').filter({ hasText: '50 of 50 layers ready' })).toBeVisible({ timeout: 15000 });
    await expect(local.locator('.stack-canvas canvas')).toBeVisible();
    await local.reload();
    await local.getByRole('tab', { name: 'Slice', exact: true }).click({ timeout: 15000 });
    await expect(local.getByRole('status').filter({ hasText: '50 of 50 layers ready' })).toBeVisible({ timeout: 15000 });
    await local.close();
  }

  console.log('Checking the shared mobile settings and German labels');
  const mobile = await browser.newPage({ ...devices['iPhone 13'], locale: 'en-US' });
  await mobile.goto(new URL('/slicestack/', origin).href);
  await mobile.getByRole('button', { name: 'Settings', exact: true }).click();
  const prefs = mobile.getByRole('dialog', { name: 'Settings' });
  await prefs.getByRole('checkbox', { name: 'Dark mode' }).check();
  await prefs.getByRole('combobox', { name: 'Language' }).selectOption('de');
  await mobile.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(mobile.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(mobile.getByRole('heading', { name: 'File & Form - SliceStack' })).toBeVisible();
  await expect(mobile.getByRole('heading', { name: 'Quellmodell', exact: true })).toBeVisible();
  const choose = mobile.getByRole('button', { name: '3D-Modell auswählen', exact: true });
  const apply = mobile.getByRole('button', { name: 'Modell übernehmen', exact: true });
  await useModel(mobile, choose, apply, model, 'Modelldateien auswählen …');
  await apply.click();
  await expect(mobile.getByRole('spinbutton', { name: 'Materialdicke (mm)', exact: true })).toBeVisible();
  await mobile.getByRole('tab', { name: 'Schichten', exact: true }).click();
  await expect(mobile.locator('.stack-canvas canvas')).toBeVisible({ timeout: 15000 });
  await mobile.getByRole('spinbutton', { name: 'Schicht prüfen', exact: true }).fill('1');
  const mobileSection = mobile.getByRole('img', { name: 'Querschnitt von Schicht 1', exact: true });
  await mobileSection.scrollIntoViewIfNeeded();
  const mobileFull = await readViewBox(mobileSection);
  const bounds = await mobileSection.boundingBox();
  const x = Math.round(bounds.x + bounds.width / 2), y = Math.round(bounds.y + bounds.height / 2);
  const cdp = await mobile.context().newCDPSession(mobile);
  const pinch = (type, gap) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x: x - gap, y, id: 1 }, { x: x + gap, y, id: 2 }],
  });
  await pinch('touchStart', 22);
  await pinch('touchMove', 50);
  await pinch('touchEnd', 0);
  await expect.poll(async () => (await readViewBox(mobileSection))[2]).toBeLessThan(mobileFull[2] * .7);
  await mobile.getByRole('button', { name: 'Ganzen Querschnitt einpassen', exact: true }).click();
  assert.deepEqual(await readViewBox(mobileSection), mobileFull);
  await mobile.getByRole('tab', { name: 'Stapel', exact: true }).click();
  const mobileStep = mobile.getByRole('slider', { name: 'Montageschritt' });
  await expect(mobileStep).toBeVisible();
  await mobile.getByRole('button', { name: 'Nächster Schritt', exact: true }).click();
  await expect(mobileStep).toHaveValue('2');
  const mobileCanvas = mobile.locator('.stack-canvas canvas');
  await expect(mobileCanvas).toBeVisible();
  assert((await mobileStep.boundingBox()).y < (await mobileCanvas.boundingBox()).y, 'stack controls precede the mobile preview');
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await mobile.screenshot({ path: 'test-results/slicestack-mobile-de.png', fullPage: true });
  console.log('PASS: standalone SliceStack, shared model import, inspectors, SVG/ZIP export, persistence and mobile preferences.');
} finally {
  await browser.close();
}
