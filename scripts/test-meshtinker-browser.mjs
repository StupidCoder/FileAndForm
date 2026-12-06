import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { decode } from 'fast-png';
import { chromium, devices, expect } from '@playwright/test';
import { BoxGeometry, DoubleSide, Mesh, PlaneGeometry, Ray, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { MeshBVH } from 'three-mesh-bvh';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

const origin = process.argv[2] ?? 'http://127.0.0.1:4185';
const artifacts = 'test-results';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
await mkdir(artifacts, { recursive: true });

function getControls(page) {
  return {
    button: name => page.getByRole('button', { name, exact: true }).and(page.locator('button')),
    tab: name => page.getByRole('tab', { name, exact: true }),
    field: name => page.getByRole('spinbutton', { name, exact: true }),
    dialog: page.getByRole('dialog', { name: 'Select 3D model', exact: true }),
  };
}

function panelHeader(page, title) {
  return page.locator('.mesh-sidebar summary').filter({ has: page.getByText(title, { exact: true }) });
}

async function openPanels(page, ...titles) {
  for (const title of titles) {
    const header = panelHeader(page, title);
    if (!await header.evaluate(element => element.parentElement.open)) await header.click();
    await expect(header.locator('..')).toHaveAttribute('open', '');
  }
}

async function selectModel(page, choose) {
  const { button, dialog } = getControls(page);
  await button('Select 3D model').click();
  await choose(dialog);
  await expect(button('Use model')).toBeEnabled({ timeout: 30000 });
  await button('Use model').click();
  await expect(dialog).toHaveCount(0, { timeout: 30000 });
}

async function chooseFile(dialog, file) {
  const [chooser] = await Promise.all([
    dialog.page().waitForEvent('filechooser'),
    dialog.getByRole('button', { name: 'Choose model files…', exact: true }).click(),
  ]);
  await chooser.setFiles(file);
}

async function download(page, label) {
  const [file] = await Promise.all([page.waitForEvent('download'), getControls(page).button(label).click()]);
  return { filename: file.suggestedFilename(), data: await readFile(await file.path()) };
}

function glbContents(data) {
  assert.equal(data.toString('ascii', 0, 4), 'glTF');
  const end = 20 + data.readUInt32LE(12);
  return { json: JSON.parse(data.toString('utf8', 20, end)), binary: data.subarray(end + 8) };
}

function vectorBytes({ json, binary }, attribute = 'POSITION', size = 3) {
  const accessor = json.accessors[json.meshes[0].primitives[0].attributes[attribute]];
  const view = json.bufferViews[accessor.bufferView];
  const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  assert.equal(accessor.componentType, 5126);
  assert.equal(accessor.type, `VEC${size}`);
  return binary.subarray(offset, offset + accessor.count * size * 4);
}

async function trackPressureRequests(page) {
  await page.evaluate(() => {
    window.pressureRequests = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function(message, ...args) {
      if (message.operation?.kind === 'inflate') window.pressureRequests.push(['start', message.operation.settings.volume]);
      if ('volume' in message) window.pressureRequests.push(['extend', message.volume]);
      return post.call(this, message, ...args);
    };
  });
}

// Compare what is visible from outside, including rays through empty gaps.
function compareKinopioSurfaces(original, repaired) {
  const tree = data => new MeshBVH(new STLLoader().parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
  const before = tree(original), after = tree(repaired);
  before.geometry.computeBoundingBox();
  const center = before.geometry.boundingBox.getCenter(new Vector3());
  let error = 0, shared = 0, mismatch = 0;
  try {
    for (const elevation of [0, .5, -.5]) for (let view = 0; view < 8; view++) {
      const angle = view * Math.PI / 4;
      const ray = new Ray(new Vector3(), new Vector3(Math.sin(angle), elevation, Math.cos(angle)).normalize());
      const right = new Vector3(0, 1, 0).cross(ray.direction).normalize();
      const up = ray.direction.clone().cross(right);
      for (let x = -54; x <= 54; x += 2) for (let y = -54; y <= 54; y += 2) {
        ray.origin.copy(center).addScaledVector(ray.direction, -110).addScaledVector(right, x).addScaledVector(up, y);
        const a = before.raycastFirst(ray, DoubleSide), b = after.raycastFirst(ray, DoubleSide);
        if (a && b) { shared++; error += Math.abs(a.distance - b.distance); }
        else if (a || b) mismatch++;
      }
    }
    assert.ok(shared > 0 && error / shared < .4, `Visible surface depth changed by ${error / shared} mm on average`);
    assert.ok(mismatch / (shared + mismatch) < .01, 'Repair changed more than 1% of the projected silhouette');
  } finally { before.geometry.dispose(); after.geometry.dispose(); }
}

async function setRange(range, value) {
  await range.fill(String(value));
  await expect(range).toHaveValue(String(value));
}

const errors = [];
function trackErrors(page) {
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
}

async function expectRobotColors(page) {
  await expect.poll(async () => {
    const pixels = decode(await page.locator('.mesh-canvas canvas').screenshot());
    let warm = 0;
    for (let i = 0; i < pixels.data.length; i += pixels.channels) {
      if (pixels.data[i] - pixels.data[i + 1] > 30 && pixels.data[i + 1] - pixels.data[i + 2] > 15) warm++;
    }
    return warm / (pixels.width * pixels.height);
  }).toBeGreaterThan(.005);
}

try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
  trackErrors(page);
  await page.goto(origin);
  const card = page.getByRole('link', { name: 'MeshTinker', exact: true });
  await expect(card).toBeVisible();
  await card.click();
  const { button, tab, field } = getControls(page);
  await expect(page.getByRole('heading', { name: 'File & Form - MeshTinker' })).toBeVisible();
  await expect(page.locator('.mesh-canvas canvas')).toBeVisible();

  console.log('Cutting, connecting and exporting a procedural cube');
  await selectModel(page, async dialog => {
    await dialog.getByRole('tab', { name: 'Procedural', exact: true }).click();
    await dialog.getByRole('button', { name: 'Cube', exact: true }).click();
  });
  await button('Leave MeshTinker').click();
  const exitDialog = page.getByRole('dialog', { name: 'Leave MeshTinker?' });
  await expect(exitDialog.getByRole('button', { name: 'Stay in MeshTinker' })).toBeFocused();
  await exitDialog.getByRole('button', { name: 'Stay in MeshTinker' }).click();
  await expect(button('Leave MeshTinker')).toBeFocused();
  await expect(field('Largest dimension (mm)')).toHaveValue('100');
  await tab('Prepare').click();
  await expect(page.getByText('One closed solid', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.mesh-sidebar details')).toHaveCount(5);
  const condition = panelHeader(page, 'Mesh condition').locator('..');
  await expect(condition).toHaveAttribute('open', '');
  await expect(condition.getByRole('button', { name: 'Repair for printing' })).toBeVisible();
  await expect(page.locator('.mesh-sidebar details[open]')).toHaveCount(1);
  await expect(button('Inspect problems')).toBeHidden();
  await expect(panelHeader(page, 'Rebuild solid')).toHaveCount(0);
  await expect(button('Subdivide ×4')).toBeHidden();
  const subdivideHeader = panelHeader(page, 'Subdivide');
  await subdivideHeader.press('Enter');
  await expect(subdivideHeader.locator('..')).toHaveAttribute('open', '');
  await expect(button('Subdivide ×4')).toBeVisible();
  await subdivideHeader.press('Enter');
  await expect(button('Subdivide ×4')).toBeHidden();
  await page.screenshot({ path: `${artifacts}/meshtinker-prepare-collapsed.png` });
  await openPanels(page, 'Subdivide', 'Mesh condition');
  await button('Subdivide ×4').click();
  await expect(button('Undo mesh operation')).toBeEnabled({ timeout: 30000 });
  await page.getByRole('checkbox', { name: 'Show source mesh' }).check();
  await page.getByRole('checkbox', { name: 'Show source mesh' }).uncheck();
  await button('Undo mesh operation').click();

  console.log('Previewing, applying, exporting and undoing a melt');
  await tab('Tinker').click();
  for (const style of ['Brickify', 'Inflate / Deflate', 'Melt', 'Papercraft', 'Knit Skin'])
    await expect(panelHeader(page, style)).toBeVisible();
  await expect(page.locator('.mesh-sidebar details[open]')).toHaveCount(0);
  await openPanels(page, 'Melt');
  const meltStyle = page.getByRole('combobox', { name: 'Melt style' });
  await expect(meltStyle).toHaveValue('plate');
  await meltStyle.selectOption({ label: 'Drooping wax' });
  const meltAmount = page.getByRole('slider', { name: 'Melt amount (%)' });
  // Observe even previews that finish between two Playwright polls.
  await page.evaluate(() => {
    window.seenPreviewBars = new Set();
    const observer = new MutationObserver(() => {
      const current = document.querySelector('progress[aria-label="Current step progress"]');
      const overall = current?.previousElementSibling?.previousElementSibling;
      if (overall?.matches('progress')) window.seenPreviewBars.add(overall.getAttribute('aria-label'));
      if (window.seenPreviewBars.size === 2) observer.disconnect();
    });
    observer.observe(document.querySelector('.mesh-preview'), { childList: true, subtree: true, attributes: true });
  });
  await setRange(meltAmount, 75);
  await expect(button('Apply melt')).toBeEnabled({ timeout: 30000 });
  await button('Reset preview').click();
  await expect(meltAmount).toHaveValue('0');
  await meltStyle.selectOption({ label: 'Hot plate' });
  await setRange(meltAmount, 90);
  await button('Apply melt').click({ timeout: 30000 });
  await expect(meltAmount).toHaveValue('0');
  await tab('Export').click();
  const meltedFile = await download(page, 'Download STL');
  const meltedGeometry = new STLLoader().parse(meltedFile.data.buffer.slice(
    meltedFile.data.byteOffset, meltedFile.data.byteOffset + meltedFile.data.byteLength));
  meltedGeometry.computeBoundingBox();
  const meltedSize = meltedGeometry.boundingBox.getSize(new Vector3());
  assert.ok(meltedSize.y < 45 && meltedSize.x > 150);
  meltedGeometry.dispose();
  await tab('Tinker').click();
  await button('Undo mesh operation').click();
  await openPanels(page, 'Brickify');
  await expect(page.getByRole('checkbox', { name: 'Detailed undersides' })).toBeChecked();
  await panelHeader(page, 'Brickify').click();
  console.log('Previewing, applying and undoing inflation');
  await openPanels(page, 'Inflate / Deflate');
  const volume = page.getByRole('slider', { name: 'Target volume (%)' });
  const stiffening = page.getByRole('slider', { name: 'Strain stiffening' });
  await expect(stiffening).toHaveValue('60');
  await expect(volume).toHaveAttribute('min', '25');
  await expect(volume).toHaveAttribute('max', '500');
  await expect(volume).toHaveValue('100');
  await expect(button('Apply deformation')).toBeDisabled();
  await trackPressureRequests(page);
  await setRange(volume, 80);
  await expect(button('Apply deformation')).toBeEnabled({ timeout: 30000 });
  await setRange(volume, 25);
  await expect(button('Apply deformation')).toBeEnabled({ timeout: 30000 });
  await setRange(volume, 90);
  await expect(button('Apply deformation')).toBeEnabled({ timeout: 30000 });
  await setRange(stiffening, 55);
  await expect(button('Apply deformation')).toBeEnabled({ timeout: 30000 });
  await button('Reset preview').click();
  await expect(volume).toHaveValue('100');
  await expect(button('Apply deformation')).toBeDisabled();
  await setRange(stiffening, 0);
  await expect(stiffening).toHaveValue('0');
  await setRange(stiffening, 60);
  for (const name of ['Subdivide stretched faces', 'Keep above ground plane']) {
    const option = page.getByRole('checkbox', { name, exact: true });
    await expect(option).not.toBeChecked();
    await option.check();
  }
  await setRange(volume, 150);
  await expect(button('Apply deformation')).toBeEnabled({ timeout: 30000 });
  await setRange(volume, 500);
  await button('Apply deformation').click({ timeout: 30000 });
  assert.deepEqual(await page.evaluate(() => window.pressureRequests), [['start', 80], ['extend', 25], ['start', 90], ['start', 90], ['start', 150], ['extend', 500]]);
  assert.deepEqual(await page.evaluate(() => [...window.seenPreviewBars].sort()), ['Melt preview progress', 'Volume preview progress']);
  await expect(volume).toHaveValue('100');
  await button('Undo mesh operation').click();
  await expect(button('Undo mesh operation')).toBeHidden();

  await tab('Cut & Connect').click();
  await openPanels(page, 'Cut plane', 'Alignment pin');
  await page.getByRole('checkbox', { name: 'Add pin and socket' }).check();
  await field('Depth (mm)').fill('100');
  await button('Preview cut').click();
  await expect(page.getByRole('alert')).toContainText('too little material around the pin or socket');
  await field('Depth (mm)').fill('6');
  await setRange(page.getByRole('slider', { name: 'Tilt (°)' }), 38);
  await setRange(page.getByRole('slider', { name: 'Turn (°)' }), -25);
  await setRange(page.getByRole('slider', { name: 'Offset (mm)' }), 10);
  await button('Preview cut').click();
  await openPanels(page, 'Cut parts');
  await setRange(page.getByRole('slider', { name: 'Part separation (preview only)' }), 28);
  await page.screenshot({ path: `${artifacts}/meshtinker-cut-desktop.png` });

  await tab('Export').click();
  const a = await download(page, 'Download part A (STL)');
  const b = await download(page, 'Download part B (STL)');
  for (const [file, suffix] of [[a, '-A.stl'], [b, '-B.stl']]) {
    assert.ok(file.filename.endsWith(suffix));
    assert.equal(file.data.length, 84 + 50 * file.data.readUInt32LE(80));
  }
  const glb = await download(page, 'Download GLB');
  const { json } = glbContents(glb.data);
  assert.equal(json.meshes.length, 2);
  const root = json.nodes[json.scenes[json.scene].nodes[0]];
  assert.deepEqual(root.scale ?? [root.matrix[0], root.matrix[5], root.matrix[10]], [.001, .001, .001]);

  // Simulate a cut saved before material data was stored with the parts.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('fileandform-meshtinker', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const tx = database.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const request = store.get('current');
      request.onsuccess = () => {
        const saved = request.result;
        for (const part of saved.cut.parts) delete part.appearance;
        store.put(saved, 'current');
      };
      tx.oncomplete = () => { database.close(); resolve(); };
      tx.onabort = () => { database.close(); reject(tx.error); };
    };
  }));
  await page.reload();
  await expect(field('Largest dimension (mm)')).toHaveValue('100');
  await tab('Export').click();
  await expect(button('Download part A (STL)')).toBeEnabled({ timeout: 30000 });
  await expect(page.getByText('GLB includes model materials and textures. STL dimensions are in millimetres.')).toBeVisible();
  await tab('Cut & Connect').click();
  await openPanels(page, 'Cut plane');
  await setRange(page.getByRole('slider', { name: 'Offset (mm)' }), 11);
  await tab('Export').click();
  await expect(button('Download GLB')).toBeDisabled();

  console.log('Inspecting separate solids from the list and the 3D view');
  const inspector = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
  trackErrors(inspector);
  await inspector.goto(new URL('/meshtinker/', origin).href);
  const blocks = [new BoxGeometry(18, 24, 12).translate(-19, 0, 0), new BoxGeometry(12, 14, 10).translate(17, 0, 0)];
  const combined = mergeGeometries(blocks);
  const blockMesh = new Mesh(combined);
  const stl = new STLExporter().parse(blockMesh, { binary: true });
  blockMesh.material.dispose();
  combined.dispose();
  blocks.forEach(block => block.dispose());
  await selectModel(inspector, dialog => chooseFile(dialog, { name: 'separate-blocks.stl', mimeType: 'model/stl', buffer: Buffer.from(stl.buffer) }));
  const inspection = getControls(inspector);
  await inspection.tab('Prepare').click();
  await openPanels(inspector, 'Mesh condition');
  await expect(inspector.getByText('2 separate closed solids', { exact: true })).toBeVisible();
  await inspection.button('Inspect solids').click();
  const solid1 = inspector.getByRole('button', { name: /^Solid 1 / });
  const solid2 = inspector.getByRole('button', { name: /^Solid 2 / });
  const canvas = inspector.locator('.mesh-canvas canvas');
  await expect(solid2).toBeVisible();
  const allSolids = await canvas.screenshot();
  await solid1.click();
  await expect(solid1).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => allSolids.equals(await canvas.screenshot())).toBe(false);
  await inspector.screenshot({ path: `${artifacts}/meshtinker-solids.png` });

  const viewport = await canvas.boundingBox();
  assert.ok(viewport);
  await canvas.click({ position: { x: viewport.width * .68, y: viewport.height * .55 } });
  await expect(solid2).toHaveAttribute('aria-pressed', 'true');
  await inspection.button('All solids').click();
  await expect(solid2).toHaveAttribute('aria-pressed', 'false');
  await inspection.button('Close solid inspector').click();
  await expect(solid1).toHaveCount(0);
  await expect(inspection.button('Merge overlapping solids')).toBeHidden();
  await openPanels(inspector, 'Manual repair');
  await inspection.button('Merge overlapping solids').click();
  await expect(inspector.getByRole('alert')).toHaveText('No solids share volume.');
  await expect(inspection.button('Undo mesh operation')).toHaveCount(0);
  await inspector.close();

  console.log('Locating and patching an opening that overlaps a separate closed solid');
  const repair = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
  trackErrors(repair);
  await repair.goto(new URL('/meshtinker/', origin).href);
  const box = new BoxGeometry(50, 40, 30);
  const boxStl = new STLExporter().parse(new Mesh(box), { binary: true });
  box.dispose();
  const insert = new BoxGeometry(8, 10, 12).translate(3, -2, -15);
  const insertStl = new STLExporter().parse(new Mesh(insert), { binary: true });
  insert.dispose();
  const openStl = Buffer.concat([Buffer.from(boxStl.buffer.slice(0, -100)), Buffer.from(insertStl.buffer, 84)]);
  openStl.writeUInt32LE(22, 80);
  await selectModel(repair, dialog => chooseFile(dialog, { name: 'open-box.stl', mimeType: 'model/stl', buffer: openStl }));
  const repairControls = getControls(repair);
  await repairControls.tab('Prepare').click();
  await openPanels(repair, 'Manual repair');
  await repairControls.button('Inspect problems').click();
  const opening = repair.getByRole('button', { name: /^Opening 1 4 edges$/ });
  await expect(opening).toBeVisible();
  const repairCanvas = repair.locator('.mesh-canvas canvas');
  const overview = await repairCanvas.screenshot();
  await opening.click();
  await expect(opening).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => overview.equals(await repairCanvas.screenshot())).toBe(false);
  await expect(repairCanvas).toBeInViewport({ ratio: .99 });
  await expect.poll(async () => {
    const { width, height, data, channels } = decode(await repairCanvas.screenshot());
    let highlighted = 0, sumX = 0, sumY = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * channels;
        if (data[offset] > 80 || data[offset + 1] < 160 || data[offset + 2] < 200) continue;
        highlighted++;
        sumX += x;
        sumY += y;
      }
    }
    if (!highlighted) return 1;
    return Math.max(Math.abs(sumX / highlighted / width - .5), Math.abs(sumY / highlighted / height - .5));
  }).toBeLessThan(.12);
  await repair.setViewportSize({ width: 1200, height: 560 });
  await expect(repairCanvas).toBeInViewport({ ratio: .99 });
  const canvasBeforeScroll = await repairCanvas.boundingBox();
  const sidebar = repair.locator('.mesh-sidebar');
  const sidebarStart = await sidebar.evaluate(element => element.scrollTop);
  await sidebar.hover();
  await repair.mouse.wheel(0, 360);
  await expect.poll(() => sidebar.evaluate(element => element.scrollTop)).toBeGreaterThan(sidebarStart);
  assert.deepEqual(await repairCanvas.boundingBox(), canvasBeforeScroll);
  assert.equal(await repair.evaluate(() => window.scrollY), 0);
  await repairControls.button('Fill this opening').click();
  await expect(repair.getByRole('status')).toContainText('The patch overlaps a separate closed shell.');
  await expect(repair.getByText('2 separate closed solids', { exact: true })).toBeVisible();
  await repairControls.button('Merge overlapping solids').click();
  await expect(repair.getByText('One closed solid', { exact: true })).toBeVisible();
  await repairControls.button('Undo mesh operation').click();
  await expect(repair.getByText('2 separate closed solids', { exact: true })).toBeVisible();
  await repairControls.button('Undo mesh operation').click();
  await expect(repairControls.button('Inspect problems')).toBeVisible();
  await repair.close();

  console.log('Previewing, applying and undoing sheet solidification');
  const sheet = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: 'en-US' });
  trackErrors(sheet);
  await sheet.goto(new URL('/meshtinker/', origin).href);
  const plane = new PlaneGeometry(30, 20, 2, 1);
  const planeStl = new STLExporter().parse(new Mesh(plane), { binary: true });
  plane.dispose();
  await selectModel(sheet, dialog => chooseFile(dialog, { name: 'sheet.stl', mimeType: 'model/stl', buffer: Buffer.from(planeStl.buffer) }));
  const sheetControls = getControls(sheet);
  await sheetControls.tab('Prepare').click();
  await openPanels(sheet, 'Manual repair');
  await sheetControls.button('Inspect problems').click();
  await sheet.getByRole('button', { name: 'Open sheet 1 6 edges', exact: true }).click();
  await expect(sheetControls.button('Fill this opening')).toHaveCount(0);
  await sheetControls.field('Sheet thickness (mm)').fill('0.5');
  await sheetControls.button('Preview solidify').click();
  await expect(sheetControls.button('Apply solidify')).toBeVisible();
  await sheetControls.button('Cancel preview').click();
  await expect(sheetControls.button('Undo mesh operation')).toHaveCount(0);
  await sheetControls.button('Preview solidify').click();
  await expect(sheetControls.button('Apply solidify')).toBeVisible();
  await sheetControls.field('Sheet thickness (mm)').fill('0.8');
  await expect(sheetControls.button('Apply solidify')).toHaveCount(0);
  await sheetControls.button('Preview solidify').click();
  await sheetControls.button('Apply solidify').click();
  await expect(sheet.getByText('One closed solid', { exact: true })).toBeVisible();
  await sheetControls.button('Undo mesh operation').click();
  await expect(sheetControls.button('Inspect problems')).toBeVisible();
  await sheet.close();

  console.log('Checking visible crease-angle shading on the Cat Sculpture');
  const cat = await browser.newPage({ viewport: { width: 1200, height: 800 }, locale: 'en-US' });
  trackErrors(cat);
  await cat.goto(new URL('/meshtinker/', origin).href);
  await selectModel(cat, async dialog => {
    await dialog.getByRole('tab', { name: 'Samples', exact: true }).click();
    await dialog.getByRole('button', { name: 'Cat Sculpture', exact: true }).click();
  });
  const catControls = getControls(cat);
  await catControls.tab('Prepare').click();
  await openPanels(cat, 'Surface shading');
  const angle = cat.getByRole('slider', { name: 'Crease angle (°)', exact: true });
  const recalculate = catControls.button('Recalculate normals');
  const catCanvas = cat.locator('.mesh-canvas canvas');
  async function catShadingAt(degrees) {
    await setRange(angle, degrees);
    await recalculate.click();
    await expect(recalculate).toBeEnabled({ timeout: 30000 });
    // Wait for the new mesh to be drawn after the worker finishes.
    await cat.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return decode(await catCanvas.screenshot());
  }
  const flat = await catShadingAt(0);
  const smooth = await catShadingAt(180);
  assert.equal(smooth.data.length, flat.data.length);
  let changed = 0;
  for (let i = 0; i < flat.data.length; i += flat.channels) {
    if (Math.abs(flat.data[i] - smooth.data[i]) > 1) changed++;
  }
  assert.ok(changed / (flat.width * flat.height) > .01, 'The crease angle should visibly change the cat’s shading');
  await cat.close();

  console.log('Posing the animated Toy Robot and repairing the result');
  const rig = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
  trackErrors(rig);
  await rig.goto(new URL('/meshtinker/', origin).href);
  await selectModel(rig, async dialog => {
    await dialog.getByRole('tab', { name: 'Samples', exact: true }).click();
    await dialog.getByRole('button', { name: 'Toy Robot', exact: true }).click();
    await dialog.getByRole('combobox', { name: 'Animation', exact: true }).selectOption({ index: 1 });
    const slider = dialog.getByRole('slider', { name: 'Pose time', exact: true });
    const track = await slider.boundingBox();
    assert.ok(track && Number(await slider.getAttribute('max')) > 0);
    await slider.click({ position: { x: track.width * .35, y: track.height / 2 } });
    assert.ok(Number(await slider.inputValue()) > 0);
  });
  const rigControls = getControls(rig);
  await rigControls.tab('Export').click();
  const basePose = glbContents((await download(rig, 'Download GLB')).data);
  await rigControls.tab('Load & Pose').click();
  await openPanels(rig, 'Joint pose');
  const rigJoint = rig.getByRole('combobox', { name: 'Joint', exact: true });
  const rigCanvas = rig.locator('.mesh-canvas canvas');
  await rigJoint.selectOption({ label: 'Forearm.L' });
  await rig.keyboard.press('Escape');
  await expect(rigJoint).toHaveValue('-1');
  await rigJoint.selectOption({ label: 'Forearm.L' });
  await rigCanvas.click({ position: { x: 32, y: 32 } });
  await expect(rigJoint).toHaveValue('-1');
  await rigJoint.selectOption({ label: 'Forearm.L' });
  const rigViewport = await rigCanvas.boundingBox();
  assert.ok(rigViewport);
  await rig.mouse.move(rigViewport.x + 32, rigViewport.y + 32);
  await rig.mouse.down();
  await rig.mouse.move(rigViewport.x + 68, rigViewport.y + 50, { steps: 4 });
  await rig.mouse.move(rigViewport.x + 32, rigViewport.y + 32, { steps: 4 });
  await rig.mouse.up();
  await expect(rigJoint.locator('option:checked')).toHaveText('Forearm.L');
  const axis = rig.getByRole('slider', { name: 'Local X (°)' });
  await setRange(axis, 28);
  await rigControls.button('Mirror to Forearm.R').click();
  await rig.getByRole('combobox', { name: 'Joint', exact: true }).selectOption({ label: 'Forearm.R' });
  await expect(axis).toHaveValue('28');
  await rigControls.button('Reset joint').click();
  await expect(axis).toHaveValue('0');
  await rigControls.button('Undo pose edit').click();
  await expect(axis).toHaveValue('28');
  await expectRobotColors(rig);
  await rig.screenshot({ path: `${artifacts}/meshtinker-pose-desktop.png` });

  console.log('Checking that GLB export bakes manual joint edits and embeds the source textures');
  await rigControls.tab('Export').click();
  await expectRobotColors(rig);
  const posedRobot = await download(rig, 'Download GLB');
  const posed = glbContents(posedRobot.data);
  const primitive = posed.json.meshes[0].primitives[0];
  const material = posed.json.materials[primitive.material];
  assert.equal(material.name, 'Toy Robot · Original Texture');
  assert.ok(Number.isInteger(primitive.attributes.TEXCOORD_0));
  for (const texture of [material.pbrMetallicRoughness.baseColorTexture, material.pbrMetallicRoughness.metallicRoughnessTexture]) {
    const image = posed.json.images[posed.json.textures[texture.index].source];
    assert.ok(posed.json.bufferViews[image.bufferView].byteLength > 0);
  }
  assert.notDeepEqual(vectorBytes(posed), vectorBytes(basePose));
  assert.equal(posed.json.skins, undefined);

  await rigControls.tab('Prepare').click();
  await openPanels(rig, 'Mesh condition');
  await expectRobotColors(rig);
  await expect(rigControls.button('Repair for printing')).toBeEnabled({ timeout: 30000 });
  await rigControls.button('Repair for printing').click();
  await expect(rigControls.button('Undo mesh operation')).toBeEnabled({ timeout: 90000 });
  console.log('Toy Robot:', await rig.locator('.mesh-condition').textContent());

  await expectRobotColors(rig);

  console.log('Checking that splitting preserves textures and gives the new faces their own material');
  await rigControls.tab('Cut & Connect').click();
  await expectRobotColors(rig);
  await openPanels(rig, 'Cut plane');
  await setRange(rig.getByRole('slider', { name: 'Tilt (°)' }), 12);
  await rigControls.button('Preview cut').click();
  await expect(panelHeader(rig, 'Cut parts')).toBeVisible({ timeout: 90000 });
  await expectRobotColors(rig);
  await rig.screenshot({ path: `${artifacts}/meshtinker-textured-cut.png` });

  await rigControls.tab('Export').click();
  await expectRobotColors(rig);
  const texturedParts = glbContents((await download(rig, 'Download GLB')).data).json;
  assert.equal(texturedParts.meshes.length, 2);
  for (const mesh of texturedParts.meshes) {
    const source = mesh.primitives.find(part => texturedParts.materials[part.material].name === material.name);
    assert.ok(source, 'Each half should retain the source material');
    assert.ok(Number.isInteger(source.attributes.TEXCOORD_0));
    const surface = texturedParts.materials[source.material].pbrMetallicRoughness;
    assert.ok(surface.baseColorTexture && surface.metallicRoughnessTexture);
    assert.ok(mesh.primitives.some(part => texturedParts.materials[part.material].name === 'Fabricated surfaces'));
  }

  console.log('Cutting the repaired walking Toy Robot');
  const wrapped = await browser.newPage({ viewport: { width: 1250, height: 850 }, locale: 'en-US' });
  trackErrors(wrapped);
  await wrapped.goto(new URL('/meshtinker/', origin).href);
  await selectModel(wrapped, async dialog => {
    await dialog.getByRole('tab', { name: 'Samples', exact: true }).click();
    await dialog.getByRole('button', { name: 'Toy Robot', exact: true }).click();
    await dialog.getByRole('combobox', { name: 'Animation', exact: true }).selectOption({ label: 'Walking' });
    const slider = dialog.getByRole('slider', { name: 'Pose time', exact: true });
    const track = await slider.boundingBox();
    assert.ok(track);
    await slider.click({ position: { x: track.width * .35, y: track.height / 2 } });
  });
  const wrapControls = getControls(wrapped);
  await wrapControls.tab('Prepare').click();
  await openPanels(wrapped, 'Mesh condition');
  await expect(wrapped.getByText('2 separate closed solids', { exact: true })).toBeVisible();
  await wrapControls.button('Inspect solids').click();
  const robotSolid = wrapped.getByRole('button', { name: /^Solid 2 / });
  await robotSolid.click();
  await expect(robotSolid).toHaveAttribute('aria-pressed', 'true');
  await wrapControls.button('Close solid inspector').click();
  // Keep the posed robot's undamaged head when its joints need local reconstruction.
  await wrapControls.tab('Export').click();
  const headTriangles = data => {
    const triangles = new Set();
    for (let at = 84; at < data.length; at += 50) {
      const corners = [at + 12, at + 24, at + 36];
      if (corners.every(i => data.readFloatLE(i + 4) > 12))
        triangles.add(corners.map(i => data.subarray(i, i + 12).toString('hex')).sort().join(''));
    }
    return triangles;
  };
  const headBefore = headTriangles((await download(wrapped, 'Download STL')).data);
  await wrapControls.tab('Prepare').click();
  await openPanels(wrapped, 'Mesh condition');
  await wrapControls.button('Repair for printing').click();
  await expect(wrapped.getByRole('progressbar', { name: 'Repair for printing', exact: true })).toBeVisible();
  await expect(wrapped.getByRole('progressbar', { name: 'Current step progress' })).toBeVisible();
  await expect(wrapControls.button('Undo mesh operation')).toBeEnabled({ timeout: 90000 });
  await expect(wrapped.getByText('2 separate closed solids', { exact: true })).toBeVisible();
  await wrapControls.tab('Export').click();
  const headAfter = headTriangles((await download(wrapped, 'Download STL')).data);
  const retained = [...headBefore].filter(face => headAfter.has(face)).length;
  assert.ok(headBefore.size > 1000 && retained > .98 * headBefore.size,
    `Local repair preserved ${retained} of ${headBefore.size} original head triangles`);
  const repairedRobot = glbContents((await download(wrapped, 'Download GLB')).data).json;
  assert.ok(repairedRobot.materials.some(material => material.pbrMetallicRoughness?.baseColorTexture));
  await wrapControls.tab('Prepare').click();
  await openPanels(wrapped, 'Mesh condition');
  console.log('Simplifying the repaired Toy Robot at 45% and 86%');
  const triangles = wrapped.locator('dt').filter({ hasText: /^Triangles$/ }).locator('+ dd');
  const originalCount = Number((await triangles.innerText()).replace(/[^0-9]/g, ''));
  for (const percent of [45, 86]) {
    await openPanels(wrapped, 'Simplify');
    await setRange(wrapped.getByRole('slider', { name: 'Target triangles (%)' }), percent);
    await wrapControls.button('Simplify').click();
    await expect(wrapped.getByRole('progressbar', { name: 'Simplify', exact: true })).toBeVisible();
    await expect(wrapped.getByRole('progressbar', { name: 'Current step progress' })).toBeVisible();
    await expect.poll(async () => Number((await triangles.innerText()).replace(/[^0-9]/g, '')),
      { timeout: 90000 }).toBeLessThan(originalCount * (percent + 1) / 100);
    await expect(wrapped.getByText('2 separate closed solids', { exact: true })).toBeVisible();
    for (const label of ['Open edges', 'Branching edges'])
      await expect(wrapped.getByText(label, { exact: true }).locator('+ dd')).toHaveText('0');
    await wrapControls.tab('Export').click();
    const simplified = glbContents((await download(wrapped, 'Download GLB')).data).json;
    assert.ok(simplified.materials.some(material => material.pbrMetallicRoughness?.baseColorTexture));
    await wrapControls.tab('Prepare').click();
    await openPanels(wrapped, 'Mesh condition');
    await wrapControls.button('Undo mesh operation').click();
    await expect.poll(async () => Number((await triangles.innerText()).replace(/[^0-9]/g, ''))).toBe(originalCount);
  }
  await wrapControls.tab('Cut & Connect').click();
  await openPanels(wrapped, 'Alignment pin');
  const pin = wrapped.getByRole('checkbox', { name: 'Add pin and socket', exact: true });
  await pin.check();
  await wrapControls.field('Across plane (mm)').fill('90');
  await wrapControls.button('Preview cut').click();
  await expect(wrapped.getByRole('alert')).toContainText('There is no material here for either the pin or the socket.', { timeout: 90000 });
  await pin.uncheck();
  await wrapControls.button('Preview cut').click();
  await expect(panelHeader(wrapped, 'Cut parts')).toBeVisible({ timeout: 90000 });
  await expectRobotColors(wrapped);
  await wrapped.close();

  console.log('Repairing an open STL on mobile in German dark mode');
  const mobile = await browser.newPage({ ...devices['iPhone 13'], locale: 'de-DE' });
  trackErrors(mobile);
  await mobile.goto(new URL('/meshtinker/', origin).href);
  await mobile.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  await mobile.getByRole('checkbox', { name: 'Dunkelmodus', exact: true }).check();
  await mobile.keyboard.press('Escape');
  await mobile.getByRole('button', { name: '3D-Modell auswählen', exact: true }).click();
  const openBox = new BoxGeometry(50, 40, 30);
  openBox.setDrawRange(0, 30);
  openBox.setIndex(Array.from(openBox.index.array).slice(0, 30));
  const openMesh = new Mesh(openBox);
  const file = new STLExporter().parse(openMesh, { binary: true });
  openBox.dispose();
  openMesh.material.dispose();
  const [chooser] = await Promise.all([
    mobile.waitForEvent('filechooser'), mobile.getByRole('button', { name: 'Modelldateien auswählen …', exact: true }).click(),
  ]);
  await chooser.setFiles({ name: 'open-box.stl', mimeType: 'model/stl', buffer: Buffer.from(file.buffer) });
  await mobile.getByRole('button', { name: 'Modell übernehmen', exact: true }).click();
  await mobile.getByRole('tab', { name: 'Vorbereiten', exact: true }).click();
  await expect(mobile.getByText('Offenes, uneinheitlich ausgerichtetes oder nicht mannigfaltiges Netz', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(panelHeader(mobile, 'Netzzustand').locator('..')).toHaveAttribute('open', '');
  await getControls(mobile).button('Für den Druck reparieren').click();
  await expect(mobile.getByText('Ein geschlossener Körper', { exact: true })).toBeVisible({ timeout: 90000 });
  await mobile.screenshot({ path: `${artifacts}/meshtinker-prepare-mobile.png`, fullPage: true });
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth), 390);
  await mobile.close();

  const touchRig = await browser.newPage({ ...devices['iPhone 13'], locale: 'en-US' });
  trackErrors(touchRig);
  await touchRig.goto(new URL('/meshtinker/', origin).href);
  await selectModel(touchRig, async dialog => {
    await dialog.getByRole('tab', { name: 'Samples', exact: true }).click();
    await dialog.getByRole('button', { name: 'Toy Robot', exact: true }).click();
  });
  await openPanels(touchRig, 'Joint pose');
  const touchJoint = touchRig.getByRole('combobox', { name: 'Joint', exact: true });
  await touchJoint.selectOption({ label: 'Forearm.L' });
  await touchRig.locator('.mesh-canvas canvas').tap({ position: { x: 25, y: 25 } });
  await expect(touchJoint).toHaveValue('-1');
  await touchRig.close();

  if (process.env.MESHTINKER_RIG_GLB) {
    console.log('Posing and repairing an additional local animated GLB');
    const local = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
    trackErrors(local);
    await local.goto(new URL('/meshtinker/', origin).href);
    await selectModel(local, dialog => chooseFile(dialog, process.env.MESHTINKER_RIG_GLB));
    await openPanels(local, 'Joint pose');
    const joint = local.getByRole('combobox', { name: 'Joint', exact: true });
    await joint.selectOption({ index: 4 });
    await setRange(local.getByRole('slider', { name: 'Local Z (°)' }), 12);
    const controls = getControls(local);
    await controls.tab('Export').click();
    const original = glbContents((await download(local, 'Download GLB')).data);
    await controls.tab('Prepare').click();
    await openPanels(local, 'Surface shading', 'Mesh condition');
    await setRange(local.getByRole('slider', { name: 'Crease angle (°)', exact: true }), 85);
    await controls.button('Recalculate normals').click();
    await expect(controls.button('Undo mesh operation')).toBeEnabled({ timeout: 30000 });
    await controls.tab('Export').click();
    const recalculated = glbContents((await download(local, 'Download GLB')).data);
    assert.deepEqual(vectorBytes(recalculated), vectorBytes(original));
    assert.notDeepEqual(vectorBytes(recalculated, 'NORMAL'), vectorBytes(original, 'NORMAL'));

    console.log('Checking that subdivision rounds the local model and keeps its UVs');
    async function exportWithSubdivision(strength) {
      await controls.tab('Prepare').click();
      await openPanels(local, 'Subdivide', 'Mesh condition');
      await setRange(local.getByRole('slider', { name: 'Smoothing strength (%)' }), strength);
      await setRange(local.getByRole('slider', { name: 'Subdivision crease angle (°)' }), 110);
      await controls.button('Subdivide ×4').click();
      await expect(controls.button('Undo mesh operation')).toBeEnabled({ timeout: 30000 });
      await expect(local.getByRole('alert')).toHaveCount(0);
      await controls.tab('Export').click();
      return glbContents((await download(local, 'Download GLB')).data);
    }

    const subtle = await exportWithSubdivision(5);
    await controls.tab('Prepare').click();
    await openPanels(local, 'Mesh condition');
    await controls.button('Undo mesh operation').click();
    const rounded = await exportWithSubdivision(100);
    assert.ok(vectorBytes(rounded).length > vectorBytes(original).length);
    assert.equal(vectorBytes(rounded).length, vectorBytes(subtle).length);
    assert.notDeepEqual(vectorBytes(rounded), vectorBytes(subtle));
    assert.deepEqual(vectorBytes(rounded, 'TEXCOORD_0', 2), vectorBytes(subtle, 'TEXCOORD_0', 2));

    await controls.tab('Prepare').click();
    await openPanels(local, 'Mesh condition');
    await controls.button('Undo mesh operation').click();
    await controls.button('Repair for printing').click();
    await expect(controls.button('Undo mesh operation')).toBeEnabled({ timeout: 90000 });
    console.log('Local GLB:', await local.locator('.mesh-condition').textContent());
  }
  if (process.env.MESHTINKER_KINOPIO_GLB) {
    console.log('Checking one-click repair, opaque color export and inflation for a local Kinopio idle pose');
    const local = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
    trackErrors(local);
    await local.goto(new URL('/meshtinker/', origin).href);
    await selectModel(local, async dialog => {
      await chooseFile(dialog, process.env.MESHTINKER_KINOPIO_GLB);
      await dialog.getByRole('combobox', { name: 'Animation', exact: true }).selectOption({ label: 'Wait' });
    });
    const controls = getControls(local);
    await controls.field('Largest dimension (mm)').fill('100');
    await controls.field('Largest dimension (mm)').press('Enter');
    await controls.tab('Export').click();
    const sourceSTL = (await download(local, 'Download STL')).data;
    await controls.tab('Prepare').click();
    await controls.button('Repair for printing').click();
    await expect(local.getByText('Reconstructed damaged surfaces and checked for openings and crossings.')).toBeVisible({ timeout: 60000 });
    await openPanels(local, 'Mesh condition');
    await expect(local.getByText('One closed solid', { exact: true })).toBeVisible();
    await openPanels(local, 'Manual repair');
    await controls.button('Inspect problems').click();
    await expect(local.getByText('No mesh problems or self-intersections found.')).toBeVisible();
    await local.screenshot({ path: `${artifacts}/meshtinker-kinopio-repaired.png` });
    await controls.tab('Export').click();
    const { data: stl } = await download(local, 'Download STL');
    const count = stl.readUInt32LE(80);
    assert.ok(count > 2000 && count < 20000, `Unexpected repaired triangle count ${count}`);
    compareKinopioSurfaces(sourceSTL, stl);
    assert.equal(stl.length, 84 + 50 * count);
    const edgeCounts = new Map();
    for (let triangle = 0; triangle < count; triangle++) {
      const vertices = [0, 1, 2].map(corner => {
        const offset = 84 + 50 * triangle + 12 * (corner + 1);
        return [0, 4, 8].map(axis => stl.readFloatLE(offset + axis)).join(',');
      });
      for (let corner = 0; corner < 3; corner++) {
        const a = vertices[corner], b = vertices[(corner + 1) % 3];
        assert.notEqual(a, b);
        const edge = a < b ? a + '|' + b : b + '|' + a;
        const record = edgeCounts.get(edge) ?? { count: 0, winding: 0 };
        record.count++;
        record.winding += a < b ? 1 : -1;
        edgeCounts.set(edge, record);
      }
    }
    assert.ok([...edgeCounts.values()].every(edge => edge.count === 2 && edge.winding === 0));
    const { json } = glbContents((await download(local, 'Download GLB')).data);
    assert.ok(json.images.length >= 1);
    assert.ok(json.materials.every(material => !material.alphaMode || material.alphaMode === 'OPAQUE'));
    await local.reload();
    await controls.tab('Tinker').click();
    await openPanels(local, 'Inflate / Deflate');
    const localVolume = local.getByRole('slider', { name: 'Target volume (%)' });
    await trackPressureRequests(local);
    await setRange(localVolume, 180);
    await expect(local.getByRole('progressbar', { name: 'Volume preview progress' })).toBeVisible();
    await setRange(localVolume, 500);
    await expect(controls.button('Apply deformation')).toBeEnabled({ timeout: 60000 });
    await expect(local.getByText('Preview volume 500%', { exact: true })).toBeVisible();
    assert.deepEqual(await local.evaluate(() => window.pressureRequests), [['start', 180], ['extend', 500]]);
    await local.screenshot({ path: `${artifacts}/meshtinker-kinopio-inflated.png` });
    await controls.button('Reset preview').click();
    await openPanels(local, 'Melt');
    for (const amount of [45, 70, 100]) {
      await setRange(local.getByRole('slider', { name: 'Melt amount (%)' }), amount);
      await expect(controls.button('Apply melt')).toBeEnabled({ timeout: 30000 });
    }
    await controls.button('Apply melt').click();
    await controls.tab('Prepare').click();
    await openPanels(local, 'Mesh condition');
    await expect(local.getByText('One closed solid', { exact: true })).toBeVisible();
    await openPanels(local, 'Manual repair');
    await controls.button('Inspect problems').click();
    await expect(local.getByText('No mesh problems or self-intersections found.')).toBeVisible();
    await controls.tab('Export').click();
    const melted = glbContents((await download(local, 'Download GLB')).data);
    assert.ok(melted.json.images.length >= 1);
    await local.close();
  }
  assert.deepEqual(errors, []);
  console.log('MeshTinker browser checks passed.');
} finally {
  await browser.close();
}
