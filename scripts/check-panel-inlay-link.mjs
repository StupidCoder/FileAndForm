import {expandSection, openExample, selectSceneView, setViewToggle} from './panelcraft-example.mjs';
import {decode} from 'fast-png';
import {expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
// A solid-colored veneer on the rectangular cabinet wall makes any exposed stock
// measurable. Every interior pixel between the two silhouette edges should be veneer.
function wallCoverage(png) {
  const {width, height, data, channels} = decode(png);
  let interior = 0,
    missing = 0;
  for (let y = 0; y < height; y++) {
    const painted = (x) => {
      const i = channels * (width * y + x);
      return data[i] > data[i + 1] + 50 && data[i + 2] > data[i + 1] + 50;
    };
    let left = 0,
      right = width - 1;
    while (left < width && !painted(left)) left++;
    while (right > left && !painted(right)) right--;
    if (right - left < 15) continue;
    for (let x = left + 2; x <= right - 2; x++) {
      interior++;
      if (!painted(x)) missing++;
    }
  }
  assert(interior > 1000, 'Expected the veneered cabinet wall to be visible');
  return missing / interior;
}

async function checkCabinetWall(panel, design) {
  const button = (name) => panel.getByRole('button', {name, exact: true});
  await openExample(panel, 'Cabinet shelves');
  await expect(panel.getByRole('treeitem').filter({hasText: 'Right wall'})).toBeVisible();
  const [file] = await Promise.all([panel.waitForEvent('download'), button('Save project').click()]);
  const cabinet = JSON.parse(await readFile(await file.path(), 'utf8'));
  for (const [layout, wallName] of [['Left', 'Left wall'], ['Orbit', 'Right wall']]) {
    const wall = cabinet.parts.find(part => part.name === wallName);
    const {width, height} = wall;
    const finish = {
      ...design,
      regions: [],
      panelOutline: [[{X: 0, Y: 0}, {X: width, Y: 0}, {X: width, Y: height}, {X: 0, Y: height}]],
      base: {...design.base, width, height, color: '#ff00ff', finish: 'solid'},
    };
    const veneered = {...cabinet, parts: cabinet.parts.map(part => part.id === wall.id
      ? {...part, inlays: {front: finish, back: finish}} : part)};
    await panel.locator('input[type=file]').setInputFiles({
      name: 'veneered-cabinet.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(veneered)),
    });
    await panel.getByRole('treeitem').filter({hasText: wallName}).click();
    await expect(panel.getByText('Inlay · ' + finish.name, {exact: false}).first()).toBeVisible();
    await setViewToggle(panel, 'Show inlay designs', true);
    // Keep the wall's editing handles out of the veneer sample.
    await panel.getByRole('treeitem').filter({hasText: 'Base'}).locator('.tree-name').click();
    await selectSceneView(panel, layout);
    const canvas = panel.getByRole('region', {name: layout, exact: true}).locator('canvas');
    const check = async () => {
      const missing = wallCoverage(await canvas.screenshot());
      assert(missing < 0.001, `${layout}: ${(100 * missing).toFixed(2)}% of veneer shows bare stock`);
    };
    await check();
    if (layout === 'Orbit') {
      await canvas.hover();
      await panel.mouse.wheel(0, 900);
      await check();
    }
  }
}
async function checkBezelGear(panel) {
  await openExample(panel, 'Screen panel');
  await panel.getByRole('treeitem').filter({hasText: 'Screen assembly'}).dblclick();
  await expandSection(panel, 'Panel layers');
  await panel.getByLabel('Layer order (back to front)').selectOption({label: '4 · Front bezel'});
  const [editor] = await Promise.all([
    panel.waitForEvent('popup'), panel.getByRole('button', {name: 'Edit front in InlayFit', exact: true}).click(),
  ]);
  const button = (name) => editor.getByRole('button', {name, exact: true});
  const field = (name) => editor.getByRole('spinbutton', {name, exact: true});
  await expect(editor.getByLabel('Project name')).toHaveValue('Front bezel');
  await button('Add shape').click();
  const picker = editor.getByRole('dialog', {name: 'Add shape', exact: true});
  await picker.getByRole('button', {name: 'Gear', exact: true}).click();
  await picker.getByRole('button', {name: 'Add shape', exact: true}).click();
  const outline = editor.locator('.inlay-selection-outline');
  const material = editor.locator('.inlay-stage--design .inlay-part');
  await expect(outline).toBeVisible();
  await expect(material).toHaveCount(0);

  async function drag(from, dx, dy) {
    await editor.mouse.move(from.x, from.y);
    await editor.mouse.down();
    await editor.mouse.move(from.x + dx, from.y + dy, {steps: 6});
    await editor.mouse.up();
  }
  async function grip(name) {
    return editor.locator(`[data-design-handle="${name}"]`).evaluate(el => {
      const {x, y} = new DOMPoint().matrixTransform(el.getScreenCTM());
      return {x, y};
    });
  }
  const size = +(await field('Size (mm)').inputValue());
  await drag(await grip('resize'), 12, 12);
  assert(+(await field('Size (mm)').inputValue()) > size);
  await button('Undo').click();
  await expect(field('Size (mm)')).toHaveValue(String(size));
  await drag(await grip('rotate'), 15, 2);
  assert(Math.abs(+(await field('Rotation (°)').inputValue())) > 1);
  await expect(field('Grain angle (°)')).toHaveValue('0');
  await button('Undo').click();
  await expect(field('Rotation (°)')).toHaveValue('0');

  const x = +(await field('X (mm)').inputValue());
  const edge = await outline.evaluate(el => {
    const matrix = el.getScreenCTM();
    const p = el.getPointAtLength(el.getTotalLength() * .2).matrixTransform(matrix);
    return {x: p.x, y: p.y, scale: matrix.a};
  });
  await drag(edge, x * .85 * edge.scale, 0);
  await expect(material).toHaveCount(1);
  assert(+(await field('X (mm)').inputValue()) > x);
  await button('Undo').click();
  await expect(material).toHaveCount(0);
  await expect(outline).toBeVisible();
  await editor.close();
}
export async function checkPanelInlayLink(browser, origin) {
  const ctx = await browser.newContext({locale: 'en-US', viewport: {width: 1360, height: 900}});
  const errors = [];
  ctx.on('page', (p) => p.on('pageerror', (err) => errors.push(err.message)));
  const panel = await ctx.newPage();
  const button = (p, name) => p.getByRole('button', {name, exact: true});
  // Start with an existing free-standing InlayFit design.
  const standalone = await ctx.newPage();
  await standalone.goto(origin + '/inlayfit/');
  await expect(standalone.getByLabel('Project name')).toHaveValue('Moon garden');
  const [backup] = await Promise.all([
    standalone.waitForEvent('download'),
    button(standalone, 'Save project').click(),
  ]);
  const motif = JSON.parse(await readFile(await backup.path(), 'utf8'));
  motif.name = 'Cabinet star';
  motif.regions = [
    {...motif.regions[2], stockX: 60, stockY: 50, shape: {...motif.regions[2].shape, x: 48, y: 39, size: 44}},
  ];
  await panel.goto(origin + '/panelcraft/');
  await openExample(panel, 'Empty base');
  await expandSection(panel, 'Veneer');
  const open = (side = 'front') =>
    Promise.all([panel.waitForEvent('popup'), button(panel, 'Edit ' + side + ' in InlayFit').click()]).then(
      ([editor]) => editor
    );
  const editor = await open();
  await expect(editor.getByLabel('Project name')).toHaveValue('Base');
  const [chooser] = await Promise.all([
    editor.waitForEvent('filechooser'),
    button(editor, 'Open project').click(),
  ]);
  await chooser.setFiles({
    name: 'star.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(motif)),
  });
  await expect(editor.getByLabel('Project name')).toHaveValue('Cabinet star');
  await button(editor, 'Apply to PanelCraft').click();
  await expect(editor.getByText(/Applied to PanelCraft\./)).toBeVisible();
  await expect(panel.getByText('Inlay · Cabinet star', {exact: true})).toBeVisible();
  await editor.getByRole('tab', {name: 'Cut layout', exact: true}).click();
  const [job] = await Promise.all([
    editor.waitForEvent('download'),
    button(editor, 'Download job (ZIP)').click(),
  ]);
  assert((await readFile(await job.path())).includes(Buffer.from('base-openings.svg')));
  await panel.bringToFront();
  const canvas = panel.getByRole('region', {name: 'Top', exact: true}).locator('canvas');
  await setViewToggle(panel, 'Show inlay designs', false);
  const bare = await canvas.screenshot();
  await setViewToggle(panel, 'Show inlay designs', true);
  await expect.poll(async () => !(await canvas.screenshot()).equals(bare)).toBe(true);
  await setViewToggle(panel, 'Show inlay designs', false);
  await expect.poll(async () => (await canvas.screenshot()).equals(bare)).toBe(true);
  const top = panel.getByRole('region', {name: 'Top', exact: true});
  await expect(top.getByText('Front face toward you')).toBeVisible();
  await button(panel, 'Edit front in InlayFit').hover();
  await expect.poll(async () => !(await canvas.screenshot()).equals(bare)).toBe(true);
  await button(panel, 'Edit back in InlayFit').focus();
  await expect(top.getByText('Back face points away')).toBeVisible();
  const backEditor = await open('back');
  await expect(backEditor.getByLabel('Project name')).toHaveValue('Base');
  await backEditor.getByLabel('Project name').fill('Inner veneer');
  await button(backEditor, 'Apply to PanelCraft').click();
  await expect(panel.getByText('Inlay · Inner veneer', {exact:true})).toBeVisible();
  await expect(panel.getByText('Inlay · Cabinet star', {exact:true})).toBeVisible();
  await backEditor.close();
  const [projectFile] = await Promise.all([
    panel.waitForEvent('download'),
    button(panel, 'Save project').click(),
  ]);
  const savedPath = await projectFile.path();
  await button(panel, 'Remove front inlay').click();
  await expect(panel.getByText('Inlay · Cabinet star', {exact:true})).toHaveCount(0);
  await expect(panel.getByText('Inlay · Inner veneer', {exact:true})).toBeVisible();
  await button(panel, 'Undo').click();
  await expect(panel.getByText('Inlay · Cabinet star', {exact: true})).toBeVisible();
  await panel.locator('input[type=file]').setInputFiles(savedPath);
  await editor.close();
  await panel.reload();
  await expect(panel.getByText('Inlay · Cabinet star', {exact: true})).toBeVisible();
  const reopened = await open();
  await expect(reopened.getByLabel('Project name')).toHaveValue('Cabinet star');
  await reopened.goto(origin + '/');
  const resumed = await open();
  await expect(resumed.getByLabel('Project name')).toHaveValue('Cabinet star');
  await standalone.reload();
  await expect(standalone.getByLabel('Project name')).toHaveValue('Moon garden');
  await checkCabinetWall(panel, motif);
  await checkBezelGear(panel);
  assert.deepEqual(errors, []);
  console.log(
    'PASS panel round trip, existing design, SVG job, optional 3D preview, separate faces, project persistence and independent InlayFit workspace'
  );
  await ctx.close();
}
