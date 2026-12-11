import {expandSection, openExample, selectSceneView, setViewToggle} from './panelcraft-example.mjs';
import {checkPanelInlayLink} from './check-panel-inlay-link.mjs';
import {chromium, expect} from '@playwright/test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const origin = process.argv[2] || 'http://127.0.0.1:4184';
const browser = await chromium.launch({channel: 'chrome'});
async function checkBendLab(browser, origin) {
  const page = await browser.newPage({locale: 'en-US'});
  try {
    await page.goto(origin + '/panelcraft/');
    const open = page.getByRole('button', {name:'Material tests', exact:true});
    await open.click();
    const lab = page.getByRole('dialog',{name:'Material tests'});
    const button = name => lab.getByRole('button',{name,exact:true});
    const tab = name => lab.getByRole('tab',{name,exact:true});
    const download = async () => {
      const panel = lab.getByRole('tabpanel');
      await expect(panel.locator('.test-results svg')).toHaveCount(0);
      await panel.evaluate(node => { node.scrollTop = node.scrollHeight; });
      const exportButton = button('Download SVG');
      await expect(exportButton).toBeInViewport({ratio: 1});
      await expect(button('Close')).toBeInViewport({ratio: 1});
      const [file] = await Promise.all([page.waitForEvent('download'), exportButton.click()]);
      return readFile(await file.path(), 'utf8');
    };
    await expect(lab.getByRole('tab')).toHaveCount(3);
    await expect(lab.getByRole('img',{name:'Testing a tab in a numbered slot'})).toBeVisible();
    await lab.getByLabel('Material',{exact:true}).selectOption('MDF');
    assert((await download()).includes('0.00'));
    await lab.getByLabel('Best-fitting wall').selectOption('2');
    await button('Save joint fit').click();
    await expect(lab.getByRole('status')).toContainText('-0.10 mm');
    await tab('Joint fit').press('ArrowRight');
    await expect(tab('Bend radius')).toBeFocused();
    await expect(lab.getByRole('img',{name:'Assembled former'})).toBeVisible();
    await lab.getByLabel('Trial inside radius (mm)').fill('20');
    await lab.getByLabel('Row spacing (mm)').fill('1.6');
    const wood=await download();
    assert(wood.includes('Score front') && wood.includes('Kerf bends'));
    await button('Save passing bend settings').click();
    await expect(lab.getByRole('status')).toContainText('R20 · Passed');
    await lab.getByLabel('Bend angle (°)').fill('60');
    await expect(lab.getByLabel('Saved jig settings')).toHaveCount(0);
    await lab.getByLabel('Bend angle (°)').fill('90');
    await tab('Veneer length').click();
    await expect(lab.locator('.wrap-guide svg')).toHaveCount(3);
    await expect(lab.getByRole('img',{name:'One full row and five exposed dashes at the stepped edge'})).toBeVisible();
    await expect(lab.getByLabel('Jig inside radius (mm)')).toHaveValue('20');
    const paper=await download();
    assert(!paper.includes('Score front') && !paper.includes('Kerf bends'));
    const dashes=lab.getByRole('spinbutton',{name:'Visible dashes'});
    for(const n of ['0','40','-1','1.5','41','']) {
      await dashes.fill(n);
      await expect(button('Record measurement')).toBeDisabled();
    }
    for(const name of ['Wengé 0.6 mm','Light veneer 0.6 mm']) {
      await lab.getByLabel('Tested facing (material and thickness)').fill(name);
      await dashes.fill('19');
      await expect(lab.getByLabel('Length correction')).toHaveText('+1.4 mm');
      await button('Record measurement').click();
      await expect(lab.getByText(name+' · +1.4 mm',{exact:true})).toBeVisible();
    }
    const light = lab.getByRole('group', {name:'Light veneer 0.6 mm'});
    await light.getByText('Fine-tune saved correction').click();
    await light.getByRole('button', {name:'Shorten by 0.05 mm'}).click();
    await expect(light.getByRole('status')).toContainText('+1.35 mm');
    await light.getByRole('button', {name:'Lengthen by 0.05 mm'}).click();
    await light.getByRole('button', {name:'Lengthen by 0.05 mm'}).click();
    await expect(light.getByRole('status')).toContainText('+1.45 mm');
    await expect(lab.getByRole('group', {name:'Wengé 0.6 mm'}).getByRole('status')).toContainText('+1.4 mm');
    const [strip] = await Promise.all([page.waitForEvent('download'),light.getByRole('button',{name:'Download verification strip (SVG)'}).click()]);
    assert(strip.suggestedFilename().includes('1.45mm.svg'));
    const stripSvg = await readFile(await strip.path(), 'utf8');
    assert(stripSvg.includes('outer verification R20') && !stripSvg.includes('Score front'));
    await button('Close').click();
    const [json] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Save project',exact:true}).click()]);
    const project=JSON.parse(await readFile(await json.path(),'utf8'));
    assert.equal(project.stockFits[0].allowance,-.1);
    assert.deepEqual(project.bendTrials.map(v=>[v.stock,v.thickness,v.angle,v.radius,v.pitch,v.slit,v.bridge,v.wraps.length]),[['MDF',3,90,20,1.6,12,2,2]]);
    await page.locator('input[type=file]').setInputFiles({name:'tests.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
    await open.click();
    await tab('Veneer length').click();
    await expect(lab.getByText('Wengé 0.6 mm · +1.4 mm',{exact:true})).toBeVisible();
    await expect(lab.getByRole('group',{name:'Light veneer 0.6 mm'}).getByRole('status')).toContainText('+1.45 mm');
    await lab.getByLabel('Stock thickness (mm)').fill('4');
    await expect(lab.getByLabel('Saved jig settings')).toHaveCount(0);
    await expect(lab.getByText('Wengé 0.6 mm · +1.4 mm',{exact:true})).toHaveCount(0);
  } finally {
    await page.close();
  }
}
async function checkBendSample(browser, origin) {
  const page = await browser.newPage({locale: 'en-US', viewport: {width: 1360, height: 900}});
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(origin + '/panelcraft/');
    await page.locator('input[type=file]').setInputFiles('public/panelcraft/bend-test.json');
    await page.getByRole('treeitem').filter({hasText: 'Bend test strip'}).locator('.tree-name').click();
    await expandSection(page, 'Properties');
    const button = (name) => page.getByRole('button', {name, exact: true});
    await button('Bend side view').click();
    const center = async (control) => {
      const box = await control.boundingBox();
      return {x: box.x + box.width / 2, y: box.y + box.height / 2};
    };
    const drag = async (control, dx, dy) => {
      const start = await center(button(control));
      await page.mouse.move(start.x,start.y);
      await page.mouse.down();
      await page.mouse.move(start.x+dx,start.y+dy,{steps:5});
    };
    await expandSection(page, 'Actions');
    await button('Add bend').click();
    // Work in screen coordinates on the projected leading flat, as a user would.
    const station = await page.locator('.bend-section').evaluate(path => {
      const [x0, y0, x1, y1] = path.getAttribute('d').match(/[-.\d]+/g).map(Number);
      const point = new DOMPoint((x0 + x1) / 2, (y0 + y1) / 2).matrixTransform(path.getScreenCTM());
      return {x: point.x, y: point.y};
    });
    await page.mouse.click(station.x, station.y);
    await button('Rotate first flat').hover();
    await expect(page.locator('.bend-moving-side')).toHaveAttribute('d', /L/);
    await drag('Rotate first flat', 90, 0);
    await expect(page.locator('.bend-band-preview')).toHaveAttribute('d', /L/);
    await page.mouse.up();
    await expect(page.getByLabel('Select bend')).toHaveValue('1');
    await button('Edit bend…').click();
    await expect(page.getByRole('dialog').getByLabel('Bend angle (°)', {exact:true})).toHaveValue('45');
    await button('Cancel').click();
    await button('Undo').click();
    await expect(page.getByLabel('Select bend')).toHaveCount(0);
    const feedback=page.locator('.assembly-snap-feedback');
    for (const control of ['Rotate first flat','Rotate last flat']) {
      await drag(control,58,18);
      await expect(feedback).toContainText('-61°');
      await page.mouse.up();
      await button('Undo').click();
      await drag(control,86,-40);
      await expect(feedback).toContainText('-45°');
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await page.keyboard.down('Alt');
      await drag(control,86,35);
      await expect(feedback).toContainText('-47°');
      await page.mouse.up();
      await page.keyboard.up('Alt');
      await button(control).dblclick();
      const exact=page.locator('.bend-exact:visible input');
      await expect(exact).toHaveValue('-47');
      await exact.press('Escape');
      await button('Undo').click();
    }
    await drag('Adjust inside radius',48,22);
    await expect(feedback).toContainText('30 mm');
    await page.mouse.up();
    await button('Undo').click();
    await drag('Adjust inside radius',14,-22);
    await expect(feedback).toContainText('26.4 mm');
    await page.mouse.up();
    await button('Undo').click();
    for (const [line, tip] of [['Move bend start','Extend first flat'],['Move bend end','Extend last flat']]) {
      const station = await center(button(line));
      const end = await center(button(tip));
      const opposite=button(tip==='Extend first flat'?'Extend last flat':'Extend first flat');
      const farBefore=await center(opposite);
      // Both flats on this sample are 50 mm. Pull the line 3 mm toward its tip.
      await drag(line, (end.x - station.x) * 3 / 50, (end.y - station.y) * 3 / 50);
      await page.mouse.up();
      const farAfter=await center(opposite);
      const fixedAxis=tip==='Extend first flat'?'y':'x';
      assert(Math.abs(farAfter[fixedAxis]-farBefore[fixedAxis])<0.1);
      await button(line).dblclick();
      const entry = page.locator('.bend-exact:visible input');
      assert(Math.abs(Number(await entry.inputValue()) - 47) < 0.25);
      await entry.press('Escape');
      await button('Rotate last flat').dblclick();
      await expect(entry).toHaveValue('-90');
      await entry.press('Escape');
      await button('Undo').click();
    }
    await button('Finish bend editing').click();
    await button('Edit bend…').click();
    const dialog = page.getByRole('dialog', {name: 'Bend panel · Bend test strip'});
    await expect(dialog.getByLabel('Bend angle (°)', {exact:true})).toHaveValue('-90');
    await expect(dialog.getByLabel('First flat (mm)')).toHaveValue('50');
    await dialog.getByLabel('First flat (mm)').fill('57');
    await expect(dialog.getByText(/Second flat 50 mm/)).toBeVisible();
    await dialog.getByRole('button',{name:'Apply'}).click();
    await button('Edit bend…').click();
    await expect(dialog.getByLabel('First flat (mm)')).toHaveValue('57');
    await expect(dialog.getByText(/Second flat 50 mm/)).toBeVisible();
    await dialog.getByRole('button',{name:'Cancel'}).click();
    await button('Undo').click();
    await button('Edit bend…').click();
    await dialog.getByRole('spinbutton', {name: 'Inside radius (mm)', exact: true}).fill('150');
    await expect(dialog.getByRole('button', {name: 'Apply'})).toBeDisabled();
    await dialog.getByRole('spinbutton', {name: 'Inside radius (mm)', exact: true}).fill('25');
    const knob = dialog.locator('circle[aria-label="Rotate last flat"]');
    const grip = await knob.boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.keyboard.down('Alt');
    await page.mouse.move(grip.x + grip.width / 2 + 6, grip.y + grip.height / 2 - 9, {steps: 4});
    await page.keyboard.up('Alt');
    await page.mouse.up();
    await expect(dialog.getByLabel('Bend angle (°)', {exact: true})).not.toHaveValue('-90');
    await dialog.getByLabel('Bend angle (°)').fill('-80');
    await dialog.getByRole('button', {name: 'Apply'}).click();
    await button('Undo').click();
    await expandSection(page, 'Veneer');
    for (const [side, width] of [
      ['front', 139.27],
      ['back', 145.18],
    ]) {
      const [editor] = await Promise.all([
        page.waitForEvent('popup'),
        button('Edit ' + side + ' in InlayFit').click(),
      ]);
      await expect(editor.getByLabel('Project name')).toHaveValue('Bend test strip');
      const [file] = await Promise.all([
        editor.waitForEvent('download'),
        editor.getByRole('button', {name: 'Save project', exact: true}).click(),
      ]);
      const project = JSON.parse(await readFile(await file.path(), 'utf8'));
      assert(Math.abs(project.base.width - width) < 0.02);
      assert.equal(project.panelOutline.length, 3);
      await editor.close();
    }
    await page.getByRole('tab', {name: 'Cut layout'}).click();
    await expandSection(page, 'Cut sheets');
    const choice = page.getByRole('combobox', {name: 'Stock page'});
    let cuts = false;
    for (let i = 0; i < (await choice.locator('option').count()); i++) {
      await choice.selectOption(String(i));
      const [file] = await Promise.all([page.waitForEvent('download'), button('Export page SVG').click()]);
      cuts ||= (await readFile(await file.path(), 'utf8')).includes('inkscape:label="Kerf bends"');
    }
    assert(cuts);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
async function checkPlaceholderPicker(browser, origin) {
  const page = await browser.newPage({locale: 'en-US'});
  try {
    await page.goto(origin + '/panelcraft/');
    const button = name => page.getByRole('button', {name, exact: true});
    const field = name => page.getByLabel(name, {exact: true});
    const picker = page.getByRole('dialog', {name: 'Add placeholder'});
    await button('Add placeholder').click();
    const confirmPlaceholder = picker.getByRole('button', {name: 'Add to scene', exact: true});
    await expect(confirmPlaceholder).toBeDisabled();
    await expect(picker.getByRole('button', {name: 'Box'})).toBeVisible();
    await expect(picker.getByRole('button', {name: 'Cylinder'})).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(page.getByRole('treeitem')).toHaveCount(0);

    await button('Add placeholder').click();
    await picker.getByRole('button', {name: 'Box', exact: true}).click();
    const orbit = picker.getByRole('region', {name: 'Orbit', exact: true}).locator('canvas');
    await expect(orbit).toBeVisible();
    await picker.getByLabel('Width (mm)', {exact: true}).fill('44');
    const beforeOrbit = await orbit.screenshot();
    const frame = await orbit.boundingBox();
    await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
    await page.mouse.down();
    await page.mouse.move(frame.x + frame.width / 2 + 55, frame.y + frame.height / 2 + 25, {steps: 5});
    await page.mouse.up();
    assert.notDeepEqual(await orbit.screenshot(), beforeOrbit);
    await confirmPlaceholder.click();
    await expandSection(page, 'Properties');
    await field('Name').fill('Mock enclosure');
    await expect(field('Width (mm)')).toHaveValue('44');
    await field('Depth (mm)').fill('23');
    await field('Placeholder height (mm)').fill('18');

    await button('Add Assembly').click();
    await expandSection(page, 'Properties');
    await field('Name').fill('Controls');
    await button('Add placeholder').click();
    await picker.getByRole('button', {name: 'Cylinder', exact: true}).click();
    const cylinderWidth = picker.getByLabel('Width (mm)', {exact: true});
    const cylinderDepth = picker.getByLabel('Depth (mm)', {exact: true});
    await expect(cylinderWidth).toHaveValue('30');
    await expect(cylinderDepth).toHaveValue('30');
    await cylinderWidth.fill('16');
    await expect(cylinderDepth).toHaveValue('30');
    await confirmPlaceholder.click();
    await expandSection(page, 'Properties');
    await expect(field('Width (mm)')).toHaveValue('16');
    await field('Depth (mm)').fill('12');
    await field('Z (mm)').fill('11');
    await field('Rotate X (°)').fill('25');
    await field('Rotate Y (°)').fill('-15');
    await field('Rotate Z (°)').fill('45');
    const mode = page.locator('.scene-transform-mode');
    await expect(mode).toHaveText('Move');
    await mode.click();
    await expect(mode).toHaveText('Rotate');
    const [file] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
    const saved = JSON.parse(await readFile(await file.path(), 'utf8'));
    const [box, assembly, cylinder] = saved.parts;
    assert.equal(box.parent, null);
    assert.deepEqual([box.name, box.width, box.height, box.thickness], ['Mock enclosure', 44, 23, 18]);
    assert.equal(cylinder.parent, assembly.id);
    assert.equal(cylinder.owner, assembly.id);
    assert.deepEqual([cylinder.width, cylinder.height, cylinder.angle], [16, 12, 45]);
    assert.deepEqual(cylinder.pose, {z: 11, tiltX: 25, tiltY: -15});
    await page.locator('input[type=file]').setInputFiles(await file.path());
    await expect(page.getByRole('treeitem', {name: /Controls/})).toBeVisible();

    await button('Add Part').click();
    const shapes = page.getByRole('dialog', {name: 'Add shape'});
    await shapes.getByRole('button', {name: 'Rectangle', exact: true}).click();
    await shapes.getByRole('button', {name: 'Add shape', exact: true}).click();
    await expandSection(page, 'Properties');
    await expect(field('Name')).toHaveValue('Rectangle');
    await expandSection(page, 'Actions');
    const actions = page.locator('.scene-sidebar details').filter({
      has: page.locator('summary').getByText('Actions', {exact: true}),
    });
    for (const name of ['Duplicate part', 'Create linked clone', 'Bend panel…', 'Split panel…', 'Extrude walls', 'Add bend']) {
      await expect(actions.getByRole('button', {name, exact: true})).toBeVisible();
    }
    await actions.getByRole('button', {name: 'Extrude walls', exact: true}).click();
    await expect(field('Wall inset (mm)')).toBeVisible();
    await button('Cancel').click();
    await actions.getByRole('button', {name: 'Add bend', exact: true}).click();
    await expect(button('Cancel bend')).toBeVisible();
    await button('Cancel bend').click();

    for (const [name, length] of [['Screw', 'Thread length (mm)'], ['Dowel', 'Length (mm)'], ['Hex nut', 'Thickness (mm)']]) {
      await button('Add placeholder').click();
      await picker.getByRole('button', {name, exact: true}).click();
      if (name === 'Screw') {
        await expect(picker.getByLabel('Head shape', {exact: true})).toHaveValue('hex');
        await expect(picker.getByLabel('Metric size', {exact: true})).toHaveValue('3');
        await expect(picker.getByLabel('Head across flats (mm)')).toHaveValue('5.5');
        await picker.getByLabel('Thread length (mm)').fill('15');
      }
      if (name === 'Hex nut') {
        await expect(picker.getByLabel('Metric size', {exact: true})).toHaveValue('3');
        await expect(picker.getByLabel('Thickness (mm)')).toHaveValue('2.4');
        await picker.getByLabel('Metric size', {exact: true}).selectOption('14');
        await expect(picker.getByLabel('Across flats (mm)')).toHaveValue('22');
        await expect(picker.getByLabel('Thickness (mm)')).toHaveValue('11');
      }
      await confirmPlaceholder.click();
      await expandSection(page, 'Properties');
      await expect(field('Name')).toHaveValue(name);
      await expect(field(length)).toBeVisible();
      await expect(field('Cut through intersecting panels')).toBeChecked();
      const cutClearance = field('Clearance (mm)');
      await expect(cutClearance).toHaveValue('0.2');
      if (name !== 'Screw') await cutClearance.fill('10');
      await cutClearance.blur();
      assert(await cutClearance.evaluate(input => {
        const label = document.getElementById(input.getAttribute('aria-labelledby')).getBoundingClientRect();
        const field = input.getBoundingClientRect();
        return label.right < field.left && Math.abs(label.top + label.bottom - field.top - field.bottom) < 2;
      }));
      if (name === 'Screw') await expect(field('Thread length (mm)')).toHaveValue('15');
    }
    const [hardwareFile] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
    await page.locator('input[type=file]').setInputFiles(await hardwareFile.path());
    await page.getByRole('treeitem', {name: /^Hex nut /}).click();
    await expandSection(page, 'Properties');
    await expect(field('Cut through intersecting panels')).toBeChecked();
    await expect(field('Clearance (mm)')).toHaveValue('10');
    await expect(field('Across flats (mm)')).toHaveValue('22');
  } finally {
    await page.close();
  }
}

async function checkConstructionViewports(browser, origin) {
  const page = await browser.newPage({locale: 'en-US', viewport: {width: 1440, height: 900}});
  try {
    await page.goto(origin + '/panelcraft/');
    const part = (id, name, u) => ({
      id, name, u, v: 0, angle: 0, kind: 'panel', owner: null, parent: null, opposite: null,
      clearance: 0, face: 1, stock: 'Birch', width: 40, height: 30, thickness: 3, tabWidth: 12, tabOffset: 0,
      pose: {z: 0, tiltX: 0, tiltY: 0}, paths: [[{X: 0, Y: 0}, {X: 1, Y: 0}, {X: 1, Y: 1}, {X: 0, Y: 1}]],
    });
    await page.locator('input[type=file]').setInputFiles({
      name: 'viewport-test.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({version: 1, joinery: 'overlap', stockFits: [],
        parts: [
          part('a', 'Left panel', -32),
          {...part('b', 'Right panel', 32), owner: 'other-assembly'},
          {...part('other-assembly', 'Other assembly', 0), kind: 'assembly', width: 1, height: 1},
        ]})),
    });
    const layout = page.getByLabel('Viewport layout', {exact: true});
    const view = index => page.getByLabel('Viewport ' + index, {exact: true});
    await selectSceneView(page, 'Top');
    const top = page.getByRole('region', {name: 'Top', exact: true}).locator('canvas');
    const fullView = await top.boundingBox();
    await top.click({position: {x: fullView.width * 0.65, y: fullView.height / 2}});
    await expect(page.getByRole('treeitem', {name: /Right panel/})).toHaveAttribute('aria-selected', 'true');
    const eye = name => page.getByRole('button', {name, exact: true});
    await eye('Hide Other assembly').click();
    await expect(eye('Hide Right panel')).toBeVisible();
    await eye('Isolate Other assembly').click();
    await expect(eye('Isolate Right panel')).toBeVisible();
    await eye('End isolation for Other assembly').click();
    await top.click({position: {x: fullView.width * 0.65, y: fullView.height / 2}});
    await layout.selectOption('Two views');
    await expect(view(2)).toHaveValue('Design');
    await view(1).selectOption('Top');
    const design = page.locator('.viewport-design-editor');
    await expect(design.getByText('Shapes', {exact: true})).toBeVisible();
    await expect(design.locator('.scene-tools')).toHaveCount(0);
    await expect(design.getByText('Design tools', {exact: true})).toHaveCount(0);
    await expect(design.locator('.viewport-design-tools').getByLabel('Preview face')).toBeVisible();
    const before = await top.boundingBox();
    for (const [name, fraction] of [['Left panel', 0.25], ['Right panel', 0.75]]) {
      await top.click({position: {x: before.width * fraction, y: before.height / 2}});
      await expect(design.locator('.flat-preview')).toHaveAttribute('aria-label', 'Design for ' + name);
    }
    const mode = page.locator('.scene-transform-mode');
    await expect(mode).toHaveText('Move');
    assert(await mode.evaluate(el => el.nextElementSibling?.getAttribute('aria-label') === 'Snap'));
    await mode.click();
    await expect(mode).toHaveText('Rotate');
    await mode.click();
    await expect(mode).toHaveText('Locked');
    const beforePan = await top.screenshot();
    const scene = () => page.evaluate(() => localStorage.getItem('fileandform.panelcraft.v1'));
    const beforeDrag = await scene();
    await page.mouse.move(before.x + before.width * 0.75, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width * 0.75 + 40, before.y + before.height / 2 + 20, {steps: 6});
    await page.mouse.up();
    assert.notDeepEqual(await top.screenshot(), beforePan);
    assert.equal(await scene(), beforeDrag);
    await expect(design.locator('.flat-preview')).toHaveAttribute('aria-label', 'Design for Right panel');
    await page.getByRole('button', {name: 'Fit views', exact: true}).click();
    await top.click({position: {x: before.width * 0.25, y: before.height / 2}});
    await expect(design.locator('.flat-preview')).toHaveAttribute('aria-label', 'Design for Left panel');
    await mode.click();
    await expect(mode).toHaveText('Move');
    const columns = page.getByRole('separator', {name: 'Resize viewport columns'});
    const handle = await columns.boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x - 85, handle.y + handle.height / 2, {steps: 5});
    await page.mouse.up();
    await expect.poll(async () => (await top.boundingBox()).width).toBeLessThan(before.width - 50);
    await layout.selectOption('Four views');
    const rows = page.getByRole('separator', {name: 'Resize viewport rows'});
    await rows.press('ArrowUp');
    await expect(rows).toHaveAttribute('aria-valuenow', '48');
    await view(4).selectOption('Design');
    await expandSection(page, 'Shape properties');
    await rows.press('End');
    const tools = page.locator('.viewport-design-tools');
    await expect.poll(() => tools.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
    assert(await tools.evaluate(el => el.getBoundingClientRect().bottom <=
      el.closest('.viewport-cell').getBoundingClientRect().bottom + 1));
    await tools.hover();
    await page.mouse.wheel(0, 180);
    await expect.poll(() => tools.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await layout.selectOption('One view');
    await view(1).selectOption('Design');
    await expect(page.locator('.viewport-cell')).toHaveCount(1);
    await layout.selectOption('Two views');
    await page.reload();
    await expect(layout).toHaveValue('Two views');
    await expect(view(1)).toHaveValue('Top');
    await expect(view(2)).toHaveValue('Design');
    await expect.poll(async () => (await top.boundingBox()).width).toBeLessThan(before.width - 50);
    const item = name => page.getByRole('treeitem', {name});
    const right = item(/Right panel/);
    const left = item(/Left panel/);
    const assembly = item(/Other assembly/);
    const savedRight = () => page.evaluate(() =>
      JSON.parse(localStorage.getItem('fileandform.panelcraft.v1')).parts.find(part => part.id === 'b'));
    expect(await savedRight()).toMatchObject({parent: null, owner: null, u: 32});
    await left.dragTo(assembly);
    await expect(left).toHaveAttribute('aria-level', '2');
    await right.dragTo(left);
    await expect(right).toHaveAttribute('aria-level', '3');
    await expect(right).toHaveAttribute('aria-selected', 'true');
    await expect.poll(savedRight).toMatchObject({parent: 'a', owner: 'other-assembly', u: 64});
    await page.getByRole('button', {name: 'Undo', exact: true}).click();
    await expect.poll(savedRight).toMatchObject({parent: null, owner: null, u: 32});
    await page.getByRole('button', {name: 'Redo', exact: true}).click();
    await expect.poll(savedRight).toMatchObject({parent: 'a', owner: 'other-assembly', u: 64});
  } finally {
    await page.close();
  }
}

function vertexScreenRadius(vertex) {
  return vertex.evaluate(el => {
    const matrix = el.getScreenCTM();
    return el.r.baseVal.value * Math.hypot(matrix.a, matrix.b);
  });
}

async function checkEmptyScene(page) {
  const button = (name) => page.getByRole('button', {name, exact: true});
  const rows = page.getByRole('treeitem');
  const field = (name) => page.getByLabel(name, {exact: true});
  const dialog = page.getByRole('dialog');
  await expect(rows).toHaveCount(0);
  await expect(button('Add Part')).toBeVisible();
  await expect(page.getByRole('tab', {name: 'Cut layout'})).toBeDisabled();
  await button('New project').click();
  await expect(dialog).toHaveCount(0);
  await button('Add Part').click();
  await dialog.getByRole('button', {name: 'Close', exact: true}).click();
  await expect(rows).toHaveCount(0);
  const [file] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
  const emptyFile = await file.path();
  const empty = JSON.parse(await readFile(emptyFile, 'utf8'));
  assert.deepEqual(empty.parts, []);
  assert.equal(empty.joinery, 'overlap');
  assert.equal(file.suggestedFilename(), 'scene.panelcraft.json');
  await field('Scene name').fill('Heart box / prototype');
  const [named] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
  assert.equal(named.suggestedFilename(), 'Heart box - prototype.panelcraft.json');
  const namedFile = await named.path();
  assert.equal(JSON.parse(await readFile(namedFile, 'utf8')).name, 'Heart box / prototype');
  await button('New project').click();
  await expect(field('Scene name')).toHaveValue('');
  await page.locator('input[type=file]').setInputFiles(namedFile);
  await expect(field('Scene name')).toHaveValue('Heart box / prototype');
  await page.locator('input[type=file]').setInputFiles(emptyFile);
  await expect(field('Scene name')).toHaveValue('');

  await button('Add Part').click();
  const customTab = dialog.getByRole('tab', {name: 'Custom', exact: true});
  await customTab.click();
  const custom = dialog.getByRole('tabpanel', {name: 'Custom', exact: true});
  const createPanel = dialog.getByRole('button', {name: 'Create panel', exact: true});
  await expect(dialog.locator('.model-sample-list')).toHaveCount(0);
  await expect(createPanel).toBeDisabled();
  const sketch = custom.locator('.panel-sketch');
  for (const [x, y] of [[-60, -45], [45, -35], [55, 40], [-55, 40]]) {
    const point = await sketch.evaluate((g, {x, y}) => {
      const screen = new DOMPoint(x, y).matrixTransform(g.getScreenCTM());
      return {x: screen.x, y: screen.y};
    }, {x, y});
    await page.mouse.click(point.x, point.y);
  }
  await dialog.getByRole('tab', {name: 'Procedural', exact: true}).click();
  await expect(dialog.locator('.model-sample-list')).toBeVisible();
  await customTab.click();
  await expect(sketch.locator('circle')).toHaveCount(4);
  await custom.getByRole('button', {name: 'Close contour', exact: true}).click();
  const customVertex = custom.locator('.panel-anchor').first();
  await expect.poll(() => vertexScreenRadius(customVertex)).toBeCloseTo(4.5);
  await custom.getByRole('button', {name: 'Zoom in', exact: true}).click();
  await expect.poll(() => vertexScreenRadius(customVertex)).toBeCloseTo(4.5);
  await custom.getByLabel('Fillet corner', {exact: true}).check();
  await createPanel.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Custom shape');
  const [customFile] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
  const customProject = JSON.parse(await readFile(await customFile.path(), 'utf8'));
  const [customPart] = customProject.parts;
  assert.equal(customPart.design[0].id, customPart.id + '-outline');
  assert.equal(customPart.design[0].contours[0][0].filletRadius, 5);
  await button('Undo').click();
  await expect(rows).toHaveCount(0);

  await button('Add Part').click();
  await dialog.getByRole('button', {name: 'Gear', exact: true}).click();
  await dialog.getByRole('button', {name: 'Add shape', exact: true}).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Gear');
  await button('Undo').click();
  await expect(button('Add Part')).toBeVisible();
  await button('Redo').click();
  await button('Delete Gear').click();
  await expect(rows).toHaveCount(0);
  await button('Undo').click();
  await page.reload();
  await expect(rows).toContainText('Gear');

  await button('New project').click();
  await expect(dialog).toContainText('You have unsaved changes in this project.');
  await expect(button('Keep editing')).toBeFocused();
  await button('Keep editing').click();
  await expect(rows).toContainText('Gear');
  await button('New project').click();
  await page.keyboard.press('Escape');
  await expect(rows).toContainText('Gear');
  await button('New project').click();
  await button('Start new scene').click();
  await expect(rows).toHaveCount(0);
  await button('New project').click();
  await expect(dialog).toHaveCount(0);
  // Open a populated file to check the saved-project path, too.
  await openExample(page, 'Empty base');
  await expect(button('Try overlap joinery')).toHaveCount(0);
  await expect(page.getByRole('tab')).toHaveText(['Construction', 'Verification', 'Cut layout']);
  await expect(page.locator('.scene-sidebar > details[open] > summary')).toHaveText(['Parts']);
  await expect(page.getByText('Overlap panels to join them.', {exact: true})).toHaveCount(0);
  assert(await field('Scene name').evaluate(input => {
    const text = input.labels[0].querySelector('span').getBoundingClientRect();
    const box = input.getBoundingClientRect();
    return text.right < box.left && Math.abs((text.top + text.bottom) - (box.top + box.bottom)) < 2;
  }));
  await expect(page.getByRole('navigation', {name: 'Assembly path'})).toHaveCount(0);
  await expandSection(page, 'Properties');
  const treeHeading = page.locator('summary').filter({hasText: 'Parts'});
  await treeHeading.focus();
  await treeHeading.press('Enter');
  await expect(rows).toHaveCount(0);
  await treeHeading.press('Enter');
  await expect(rows).toHaveCount(1);
  await field('Width (mm)').fill('115');
  await field('Width (mm)').blur();
  await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
  await button('New project').click();
  await expect(dialog).toHaveCount(0);
  await expect(rows).toHaveCount(0);
  await button('Add Part').click();
  await dialog.getByRole('button', {name: 'Gear', exact: true}).click();
  await dialog.getByRole('button', {name: 'Add shape', exact: true}).click();
  await field('Width (mm)').fill('120');
  await field('Depth (mm)').fill('120');
  const [gearFile] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
  const gear = JSON.parse(await readFile(await gearFile.path(), 'utf8'));
  // Keep the mounted-placeholder regression test on its original placement model.
  delete gear.joinery;
  delete gear.parts[0].pose;
  const base = gear.parts[0];
  gear.parts.push(...[-16, 16].map(u => ({
    ...base, id: 'mounted-box-' + u, name: 'Mounted box ' + u, kind: 'box', parent: base.id,
    width: 30, height: 30, thickness: 20, u, v: 0,
    paths: [[{X: 0, Y: 0}, {X: 1, Y: 0}, {X: 1, Y: 1}, {X: 0, Y: 1}]],
  })));
  await page.locator('input[type=file]').setInputFiles({
    name: 'mounted-gear.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(gear)),
  });
  await rows.filter({hasText: 'Mounted box 16'}).click();
  await expandSection(page, 'Placement');
  await expect(button('Delete Gear')).toBeDisabled();
  await setViewToggle(page, 'Snap', false);
  await selectSceneView(page, 'Top');
  await button('Fit views').click();
  const top = page.getByRole('region', {name: 'Top', exact: true}).locator('canvas');
  const before = await top.boundingBox();
  const mm = Math.min(before.width, before.height) / (1.28 * 120);
  const x = before.x + before.width / 2 + 16 * mm,
    y = before.y + before.height / 2;
  const collision = page.locator('.collision-hint');
  await expect(collision).toHaveCount(0);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 2.6 * mm, y, {steps: 4});
  await expect(collision).toContainText('Collision');
  assert.deepEqual(await top.boundingBox(), before);
  await expect(field('Across face (mm)')).toHaveValue('13.4');
  await page.mouse.move(x - 1.6 * mm, y);
  await expect(collision).toHaveCount(0);
  assert.deepEqual(await top.boundingBox(), before);
  await page.mouse.up();
  await page.locator('input[type=file]').setInputFiles(emptyFile);
  await expect(rows).toHaveCount(0);
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('fileandform.panelcraft.v1')).parts.length)).toBe(0);
  await page.reload();
  await expect(rows).toHaveCount(0);
  await selectSceneView(page, 'Four views');
}
async function checkTreeMoves(page) {
  const part = (name) => page.getByRole('treeitem').filter({has: page.getByText(name, {exact: true})});
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('fileandform.panelcraft.v1')).parts);
  const undo = page.getByRole('button', {name: 'Undo', exact: true});
  await openExample(page, 'Nested cabinet');
  await part('Electronics module').locator('.tree-disclosure').click();
  await part('HDD cage').locator('.tree-disclosure').click();
  const drive = part('Hard drive'), speaker = part('Speaker module');
  const before = await read();
  const original = before.find((p) => p.name === 'Hard drive');
  await drive.dragTo(speaker);
  await expect(drive).toHaveAttribute('aria-level', '2');
  await expect(drive).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Support', {exact: true})).toHaveValue(original.parent);
  await page.reload();
  await speaker.locator('.tree-disclosure').click();
  await expect(drive).toHaveAttribute('aria-level', '2');
  const base = part('Base');
  await drive.dragTo(base, {targetPosition: {x: 25, y: 2}});
  await expect(page.getByRole('treeitem').first()).toContainText('Hard drive');
  await expect(drive).toHaveAttribute('aria-level', '1');
  await drive.dragTo(speaker, {targetPosition: {x: 25, y: 2}});
  await expect(speaker).toHaveAttribute('aria-posinset', String(Number(await drive.getAttribute('aria-posinset')) + 1));
  await undo.click();
  await expect(page.getByRole('treeitem').first()).toContainText('Hard drive');
  await undo.click();
  await expect(drive).toHaveAttribute('aria-level', '2');
  await drive.scrollIntoViewIfNeeded();
  const box = await drive.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 12, y, {steps: 4});
  const projectDrop = page.getByText('Move to project level', {exact: true});
  await projectDrop.scrollIntoViewIfNeeded();
  const drop = await projectDrop.boundingBox();
  await page.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, {steps: 8});
  await page.mouse.up();
  await expect(drive).toHaveAttribute('aria-level', '1');
  await undo.click();
  await expect(drive).toHaveAttribute('aria-level', '2');
  await page.getByRole('button', {name: 'Redo', exact: true}).click();
  await expect(drive).toHaveAttribute('aria-level', '1');
  assert.equal((await read()).find((p) => p.id === original.id).parent, original.parent);
}
async function checkAssemblyPlacement(page) {
  // A pair of 3 mm walls on a 120 mm square base, like the end of the drive cage.
  await openExample(page, 'Cabinet shelves');
  const template = await page.evaluate(() => JSON.parse(localStorage.getItem('fileandform.panelcraft.v1')));
  const [base, side, end] = template.parts;
  Object.assign(base, {width: 120, height: 120});
  Object.assign(side, {name: 'Long wall', width: 60, height: 25, u: 0, v: 0, angle: 0});
  delete end.profileSource;
  Object.assign(end, {name: 'End wall', width: 30, height: 25, u: 35, v: 22, angle: 90});
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'L corner.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({...template, parts: [base, side, end]})),
    });
  const field = (name) => page.getByLabel(name, {exact: true});
  await selectSceneView(page, 'Top');
  await setViewToggle(page, 'Snap', true);
  await page.getByRole('treeitem').filter({hasText: 'End wall'}).click();
  await page.getByRole('button', {name: 'Fit views', exact: true}).click();
  const pane = page.getByRole('region', {name: 'Top', exact: true});
  const canvas = pane.locator('canvas');
  const box = await canvas.boundingBox();
  const scale = Math.min(box.width, box.height) / (1.28 * 120);
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x + 35 * scale, y + 22 * scale);
  await page.mouse.down();
  await page.mouse.move(x + 28.9 * scale, y + 16.9 * scale, {steps: 6});
  await expect(pane.getByText('Snapped to Long wall')).toBeVisible();
  await page.mouse.up();
  await expandSection(page, 'Attachment');
  await expect(field('Across face (mm)')).toHaveValue('28.5');
  await expect(field('Along face (mm)')).toHaveValue('16.5');
  await canvas.press('ArrowRight');
  await expect(field('Across face (mm)')).toHaveValue('29.5');
  await canvas.press('Shift+ArrowUp');
  await expect(field('Along face (mm)')).toHaveValue('11.5');
  const undo = page.getByRole('button', {name: 'Undo', exact: true});
  await undo.click();
  await undo.click();
  await undo.click();
  await expect(field('Across face (mm)')).toHaveValue('35');

  const rotate = pane.getByRole('button', {name: 'Rotate selected part'});
  const knob = await rotate.boundingBox();
  const px = x + 35 * scale,
    py = y + 22 * scale;
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(px + 42, py, {steps: 7});
  await page.mouse.up();
  await expect(field('Rotation (°)')).toHaveValue('0');
  await undo.click();
  await expect(field('Rotation (°)')).toHaveValue('90');

  // Stretch the wall to the base edge from above, keeping its left end fixed.
  await page.getByRole('treeitem').filter({hasText: 'Long wall'}).click();
  async function centerOf(region, label) {
    const button = region.getByRole('button', {name: label, exact: true});
    await expect(button).toBeVisible();
    const r = await button.boundingBox();
    return {x: r.x + r.width / 2, y: r.y + r.height / 2};
  }
  async function pull(from, dx, dy) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, {steps: 6});
  }
  await expect(pane.getByRole('button', {name: /^Resize /})).toHaveCount(2);
  const right = await centerOf(pane, 'Resize right');
  const left = await centerOf(pane, 'Resize left');
  await pull(right, 29.4 * scale, 0);
  await expect(pane.getByText('90 × 25 mm · Snapped to Base')).toBeVisible();
  await page.mouse.up();
  await expect(field('Width (mm)')).toHaveValue('90');
  await expect(field('Across face (mm)')).toHaveValue('15');
  assert.ok(Math.abs((await centerOf(pane, 'Resize left')).x - left.x) < 0.1);
  await undo.click();
  await expect(field('Width (mm)')).toHaveValue('60');
  await page.keyboard.down('Alt');
  await pull(right, 29.4 * scale, 0);
  assert.ok(Math.abs(Number(await field('Width (mm)').inputValue()) - 89.4) < 0.35);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(field('Width (mm)')).toHaveValue('60');

  // Resize a base corner freely in both dimensions. Its mounted wall stays put.
  await setViewToggle(page, 'Snap', false);
  await page.getByRole('treeitem').filter({hasText: 'Base'}).first().click();
  await expect(pane.getByRole('button', {name: /^Resize /})).toHaveCount(8);
  const bottomRight = await centerOf(pane, 'Resize bottom right');
  const topLeft = await centerOf(pane, 'Resize top left');
  await pull(bottomRight, 10 * scale, 7 * scale);
  await page.mouse.up();
  assert.ok(Math.abs(Number(await field('Width (mm)').inputValue()) - 130) < 0.35);
  assert.ok(Math.abs(Number(await field('Depth (mm)').inputValue()) - 127) < 0.35);
  const anchored = await centerOf(pane, 'Resize top left');
  assert.ok(Math.hypot(anchored.x - topLeft.x, anchored.y - topLeft.y) < 0.15);
  await page.getByRole('treeitem').filter({hasText: 'Long wall'}).click();
  assert.ok(Math.abs((await centerOf(pane, 'Resize left')).x - left.x) < 0.15);
  await undo.click();

  // In front view a corner changes wall height and width while leaving its foot seated.
  await selectSceneView(page, 'Front');
  const front = page.getByRole('region', {name: 'Front', exact: true});
  const topRight = await centerOf(front, 'Resize top right');
  const frontLeft = await centerOf(front, 'Resize left');
  const frontScale = (topRight.x - frontLeft.x) / 60;
  await pull(topRight, 8 * frontScale, -6 * frontScale);
  await page.mouse.up();
  assert.ok(Math.abs(Number(await field('Width (mm)').inputValue()) - 68) < 0.35);
  assert.ok(Math.abs(Number(await field('Height (mm)').inputValue()) - 31) < 0.35);
  await undo.click();
  await selectSceneView(page, 'Top');
  await setViewToggle(page, 'Snap', true);

  // Moving a single tab handle pins it. Cancel leaves the saved project untouched.
  await expandSection(page, 'Actions');
  await page.getByRole('button', {name: 'Edit joints', exact: true}).click();
  const joints = page.getByRole('dialog', {name: 'Edit joints'});
  await joints.getByLabel('Panel', {exact: true}).selectOption({label: 'Long wall'});
  await joints.getByLabel('Tab count', {exact: true}).fill('2');
  const pin = joints.locator('.joint-grip').filter({has: page.locator('title', {hasText: 'Tab position'})}).first();
  const pinBounds = await pin.boundingBox();
  await pull({x: pinBounds.x + pinBounds.width / 2, y: pinBounds.y + pinBounds.height / 2}, 10, 0);
  await page.mouse.up();
  await expect(joints.getByRole('button', {name: 'Redistribute pinned tabs'})).toBeVisible();
  await joints.getByRole('button', {name: 'Cancel', exact: true}).click();
  await page.getByRole('button', {name: 'Edit joints', exact: true}).click();
  await joints.getByLabel('Panel', {exact: true}).selectOption({label: 'Long wall'});
  await expect(joints.getByLabel('Tab count', {exact: true})).toHaveValue('1');
  await joints.getByRole('button', {name: 'Cancel', exact: true}).click();

  // The HDD cage is mounted on the reverse face of a shelf in a nested assembly.
  await openExample(page, 'Nested cabinet');
  await page.getByRole('treeitem').filter({hasText: 'Electronics module'}).dblclick();
  await page.getByRole('treeitem').filter({hasText: 'HDD cage'}).click();
  await expandSection(page, 'Attachment');
  const before = await field('Rotation (°)').inputValue();
  const handle = await rotate.boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 22, handle.y + handle.height / 2 + 25, {steps: 6});
  await expect(field('Rotation (°)')).not.toHaveValue(before);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(field('Rotation (°)')).toHaveValue(before);
  await selectSceneView(page, 'Four views');
}
try {
  const page = await browser.newPage({viewport: {width: 1360, height: 900}, locale: 'en-US'});
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(origin);
  const card = page.getByRole('link', {name: 'PanelCraft', exact: true});
  await expect
    .poll(() =>
      card
        .locator('xpath=ancestor::article')
        .locator('img')
        .evaluate((i) => i.naturalWidth)
    )
    .toBe(1260);
  await card.click();
  await expect(page).toHaveURL(/\/panelcraft\/$/);
  await checkPlaceholderPicker(browser, origin);
  await checkConstructionViewports(browser, origin);
  await checkEmptyScene(page);
  await checkTreeMoves(page);
  await checkAssemblyPlacement(page);
  await openExample(page, 'Nested cabinet');
  const button = (name) => page.getByRole('button', {name, exact: true});
  const member = (name) => page.getByRole('treeitem').filter({hasText: name});
  const moduleRow = member('Electronics module');
  const cageRow = member('HDD cage');
  await expect(page.getByRole('tree', {name: 'Parts'})).toBeVisible();
  await expect(moduleRow).toHaveAttribute('aria-expanded', 'false');
  await setViewToggle(page, 'Snap', false);
  const sideCanvas = page.getByRole('region', {name: 'Left', exact: true}).locator('canvas');
  const sideBox = await sideCanvas.boundingBox();
  const wallPoint = {x: sideBox.width / 2, y: sideBox.height * 0.28};
  await sideCanvas.click({position: wallPoint});
  await expect(member('Left wall')).toHaveAttribute('aria-selected', 'true');
  await button('Hide Left wall').click();
  const hiddenWall = await sideCanvas.screenshot();
  await setViewToggle(page, 'Show hidden parts translucently', true);
  assert.notDeepEqual(await sideCanvas.screenshot(), hiddenWall);
  await sideCanvas.click({position: wallPoint});
  await expect(member('Left wall')).not.toHaveAttribute('aria-selected', 'true');
  await button('Isolate Left wall').click();
  const isolatedCanvas = page.getByRole('region', {name: 'Orbit', exact: true}).locator('canvas');
  const withGuides = await isolatedCanvas.screenshot();
  await setViewToggle(page, 'Show hidden parts translucently', false);
  assert.notDeepEqual(await isolatedCanvas.screenshot(), withGuides);
  await button('End isolation for Left wall').click();
  await setViewToggle(page, 'Show hidden parts translucently', false);
  const speakerRow = member('Speaker module');
  await speakerRow.dblclick();
  await expect(speakerRow).toHaveAttribute('aria-expanded', 'true');
  await expect(member('Left retaining ring')).toBeVisible();
  await expect(member('Right speaker')).toContainText('Placeholder');
  await member('Base').click();
  await moduleRow.locator('.tree-disclosure').click();
  await cageRow.focus();
  await cageRow.press('ArrowRight');
  await expect(member('Hard drive')).toContainText('Placeholder');
  await button('Hide Hard drive').click();
  await button('Hide Electronics module').click();
  await expect(button('Isolate HDD cage')).toBeDisabled();
  await expect(button('Isolate Hard drive')).toBeDisabled();
  await setViewToggle(page, 'Show hidden parts translucently', true);
  await expect(button('Hide Left wall')).toBeEnabled();
  await button('Isolate Electronics module').click();
  await button('End isolation for Electronics module').click();
  await expect(button('Hide HDD cage')).toBeEnabled();
  await expect(button('Isolate Hard drive')).toBeEnabled();
  await button('Isolate Hard drive').click();
  await button('End isolation for Hard drive').click();
  await setViewToggle(page, 'Show hidden parts translucently', false);
  await button('Delete HDD cage and its contents').click();
  await expect(cageRow).toHaveCount(0);
  await button('Undo').click();
  await expect(member('Hard drive')).toBeVisible();
  await member('Base').click();
  await cageRow.press('ArrowLeft');
  await expect(member('Hard drive')).toHaveCount(0);
  await moduleRow.locator('.tree-disclosure').click();
  await expect(cageRow).toHaveCount(0);
  // The board belongs to the lower module. A drag on its front projection at project
  // level should raise the module, then the same gesture inside it should select the cage.
  async function frontGesture(centerY, extentY, extentX, hitY, drag, hitX = 0) {
    const canvas = page.getByRole('region', {name: 'Front', exact: true}).locator('canvas');
    const box = await canvas.boundingBox();
    const scale = box.height / (1.28 * Math.max(extentY, (extentX * box.height) / box.width));
    const x = box.x + box.width / 2 + hitX * scale,
      y = box.y + box.height / 2 + (centerY - hitY) * scale;
    if (!drag) {
      await page.mouse.dblclick(x, y);
      return;
    }
    const [dx, dy] = drag;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx * scale, y + dy * scale, {steps: 5});
    await page.mouse.up();
  }
  await frontGesture(91.5, 183, 230, 58, [0, -4]);
  await expect
    .poll(async () => Number(await page.getByLabel('Along face (mm)').inputValue()))
    .toBeCloseTo(-42, 0);
  await button('Undo').click();
  await frontGesture(91.5, 183, 230, 58);
  await expect(moduleRow).toHaveAttribute('aria-expanded', 'true');
  // Pick the board away from its center, where selection reveals transform handles.
  await frontGesture(39.5, 58, 219, 58, undefined, 10);
  await expect(page.getByLabel('Placeholder sketch')).toBeVisible();
  await expect(page.locator('.scene-tools strong')).toHaveText('Main board');
  await button('Done').click();
  await frontGesture(39.5, 58, 219, 24, [4, 0]);
  await expect(member('HDD cage')).toHaveAttribute('aria-selected', 'true');
  await expect
    .poll(async () => Number(await page.getByLabel('Along face (mm)').inputValue()))
    .toBeCloseTo(-110, 0);
  await button('Undo').click();
  await member('HDD cage').click();
  await page.getByLabel('Across face (mm)').fill('5');
  await cageRow.dblclick();
  await expect(cageRow).toHaveAttribute('aria-expanded', 'true');
  await expect(member('Hard drive')).toBeVisible();
  await expect(speakerRow).toBeVisible();
  await member('Hard drive').click();
  await expect(page.getByLabel('Placeholder height (mm)')).toBeVisible();
  await page.getByRole('tab', {name: 'Construction', exact: true}).click();
  await member('Base').click();
  const createActions = page.getByRole('group', {name: 'Parts', exact: true});
  await expect(createActions.getByRole('button', {name: 'Join', exact: true})).toBeVisible();
  for (const name of ['Add Part', 'Add Assembly', 'Add placeholder']) {
    await expect(createActions.getByRole('button', {name, exact: true})).toHaveAttribute('title', name);
  }
  await button('Add Assembly').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[role=treeitem][aria-selected=true] .tree-name')).toHaveText('Assembly');
  await expandSection(page, 'Properties');
  await page.getByRole('textbox', {name: 'Name', exact: true}).fill('Spare cradle');
  await expect(member('Spare cradle')).toHaveAttribute('aria-selected', 'true');
  await button('Add Part').click();
  const shapeDialog = page.getByRole('dialog', {name: 'Add shape'});
  await shapeDialog.getByRole('button', {name: 'Star', exact: true}).click();
  await shapeDialog.getByRole('button', {name: 'Add shape', exact: true}).click();
  await expect(page.getByLabel('Panel mounting')).toHaveValue('flat');
  await page.getByLabel('Panel mounting').selectOption('tab');
  await member('Spare cradle').click();
  await expandSection(page, 'Attachment');
  await page.getByLabel('Enclosing assembly').selectOption({label: 'Electronics module'});
  await page.getByLabel('Mount assembly on').selectOption({label: 'Electronics shelf'});
  await expect(moduleRow).toHaveAttribute('aria-expanded', 'true');
  const [nestedSave] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
  const nested = JSON.parse(await readFile(await nestedSave.path(), 'utf8'));
  const spare = nested.parts.find((p) => p.name === 'Spare cradle');
  assert.equal(spare.parent, nested.parts.find((p) => p.name === 'Electronics shelf').id);
  assert.equal(spare.owner, nested.parts.find((p) => p.name === 'Electronics module').id);
  await page.locator('input[type=file]').setInputFiles(await nestedSave.path());
  await openExample(page, 'Cabinet shelves');
  const height = page.getByLabel('Height from wall base (mm)');
  await height.fill('56');
  await height.press('Enter');
  await expect(page.locator('.issue').first()).toContainText('Main board');
  await expect(page.getByRole('status')).toContainText('Collision');
  await height.fill('110');
  await height.press('Enter');
  await expect(page.locator('.issue')).toHaveCount(0);
  await member('Main board').dblclick();
  const sketch = page.getByLabel('Placeholder sketch');
  const hole = (i) => sketch.locator('[data-hole="' + i + '"] circle').last();
  const measurement = sketch.locator('.hole-dimension text');
  await hole(1).click();
  await hole(2).click();
  await expandSection(page, 'Mounting holes');
  await button('Add dimension').click();
  await expect(measurement).toHaveText('60 mm');
  await measurement.dblclick();
  await page.getByLabel('Center distance (mm)').fill('54');
  await button('Apply').click();
  await expect(measurement).toHaveText('54 mm');
  const c = await hole(2).boundingBox();
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width / 2 - 12, c.y + c.height / 2 + 6, {steps: 5});
  await page.mouse.up();
  await expect(measurement).not.toHaveText('54 mm');
  const distance = await measurement.textContent();
  await button('Place hole').click();
  await sketch.click();
  await expect(hole(5)).toBeVisible();
  await sketch.press('Delete');
  await expect(hole(5)).toHaveCount(0);
  await expandSection(page, 'Primitives');
  await button('Add cylinder').click();
  await page.getByLabel('Name', {exact: true}).fill('Connector');
  await page.getByLabel('Elevation (mm)').fill('9');
  await button('Done').click();
  await expect(measurement).toHaveCount(0);
  await member('Main board').dblclick();
  await expect(measurement).toHaveText(distance);
  await page.getByLabel('Primitive', {exact: true}).selectOption({label: 'Connector'});
  await expect(page.getByLabel('Elevation (mm)')).toHaveValue('9');
  await button('Remove primitive').click();
  await button('Done').click();
  await member('Main board').click();
  const mountToggle = page.getByLabel('Cut screw holes in support');
  await expect(mountToggle).toBeChecked();
  await page.getByLabel('Hole center', {exact: true}).selectOption('2');
  await page.getByLabel('X from center (mm)').fill('27');
  await page.getByLabel('Support hole diameter (mm)').fill('4');
  const cutTab = page.getByRole('tab', {name: 'Cut layout', exact: true});
  const assembleTab = page.getByRole('tab', {name: 'Construction', exact: true});
  const cutProfile = page
    .locator('svg.flat-preview path')
    .filter({has: page.locator('title', {hasText: 'Electronics shelf'})});
  await mountToggle.uncheck();
  await cutTab.click();
  const shelfWithoutHoles = await cutProfile.getAttribute('d');
  await assembleTab.click();
  await mountToggle.check();
  await cutTab.click();
  assert.notEqual(await cutProfile.getAttribute('d'), shelfWithoutHoles);
  await assembleTab.click();
  await expect(page.getByText('Mount on panel', {exact: true})).toHaveCount(0);

  // Clone the left wall, attach it elsewhere, then edit its shared profile and detach it.
  const sceneRow = (name) => page.getByRole('treeitem').filter({has: page.getByText(name, {exact: true})});
  await sceneRow('Left wall').click();
  await expandSection(page, 'Actions');
  await button('Create linked clone').click();
  await page.getByLabel('Name', {exact: true}).fill('Spare side');
  await page.getByLabel('Support', {exact: true}).selectOption({label: 'Right wall'});
  await page.getByLabel('Rotation (°)', {exact: true}).fill('35');
  const cloneWidth = page.getByLabel('Width (mm)', {exact: true});
  await expect(cloneWidth).toBeDisabled();
  await sceneRow('Left wall').click();
  await cloneWidth.fill('142');
  await sceneRow('Spare side').click();
  await expect(cloneWidth).toHaveValue('142');
  await expect(page.getByLabel('Rotation (°)', {exact: true})).toHaveValue('35');
  await expect(page.getByLabel('Support', {exact: true}).locator('option:checked')).toHaveText('Right wall');
  await button('Edit shared design').click();
  await expect(page.getByText('Editing the original design of Left wall.')).toBeVisible();
  await expandSection(page, 'Shapes');
  await button('Unlock panel outline').click();
  await expandSection(page, 'Shape properties');
  await page.getByLabel('Corner radius (mm)', {exact: true}).fill('4');
  await sceneRow('Left wall').click();
  await expect(page.getByLabel('Corner radius (mm)', {exact: true})).toHaveValue('4');
  await sceneRow('Spare side').click();
  await button('Make independent').click();
  await expect(cloneWidth).toBeEnabled();
  await sceneRow('Left wall').click();
  await cloneWidth.fill('145');
  await sceneRow('Spare side').click();
  await expect(cloneWidth).toHaveValue('142');
  await openExample(page, 'Village');
  await selectSceneView(page, 'Four views');
  const tab = (name) => page.getByRole('tab', {name, exact: true});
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
  for (const name of ['Orbit', 'Top', 'Left', 'Front']) {
    await selectSceneView(page, name);
    await expect(page.locator('.scene-pane')).toHaveCount(1);
    await expect(page.getByRole('region', {name, exact: true}).locator('canvas')).toBeVisible();
  }
  await selectSceneView(page, 'Four views');
  await page.getByRole('button', {name: 'Expand view · Top'}).click();
  await expect(page.locator('.scene-pane canvas')).toHaveCount(1);
  await page.getByRole('button', {name: 'Restore views · Top'}).click();
  await expect(page.locator('.scene-pane canvas')).toHaveCount(4);
  await selectSceneView(page, 'Top');
  await page.reload();
  await expect(page.getByLabel('Viewport 1', {exact: true})).toHaveValue('Top');
  await page.getByRole('button', {name: 'Pick supporting face'}).click();
  const large = await top.boundingBox();
  await top.click({position: {x: large.width * 0.54, y: large.height * 0.59}});
  await expect(page.getByRole('button', {name: 'Cancel placement'})).toHaveCount(0);
  await page.getByRole('button', {name: 'Add Part', exact: true}).click();
  const picker = page.getByRole('dialog', {name: 'Add shape'});
  await picker.getByRole('button', {name: 'Star', exact: true}).click();
  await picker.getByRole('button', {name: 'Add shape', exact: true}).click();
  await expect(page.getByRole('treeitem')).toHaveCount(6);
  await tab('Construction').click();
  await field('Support').selectOption({label: 'Cottage'});
  await expect(field('Along face (mm)')).toHaveValue('-25');
  await page.reload();
  await expect(page.getByRole('treeitem')).toHaveCount(6);
  await openExample(page, 'Empty base');
  const glued = await page.evaluate(() => JSON.parse(localStorage.getItem('fileandform.panelcraft.v1')));
  const support = glued.parts[0];
  glued.parts.push({...support, id: 'legacy-glued-panel', name: 'Glued panel', parent: support.id,
    flat: true, glue: 'outline', width: 24, height: 24, u: 0, v: 0});
  await page.locator('input[type=file]').setInputFiles({
    name: 'legacy-glue.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(glued)),
  });
  await member('Glued panel').click();
  await expandSection(page, 'Attachment');
  await expect(field('Panel mounting')).toHaveValue('glue');
  await field('Score glue outline on support').uncheck();
  await field('Score glue outline on support').check();
  await field('Mounting face').selectOption('-1');
  await member('Base').click();
  await selectSceneView(page, 'Design');
  await button('Add label').click();
  await field('Score text').fill('LEFT');
  const labelHandle = page.locator('.panel-shape-handle').last();
  const screenPoint = await labelHandle.evaluate((el) => {
    const pt = el.getPointAtLength(2).matrixTransform(el.getScreenCTM());
    return {x: pt.x, y: pt.y};
  });
  const startX = await field('Shape X (mm)').inputValue();
  await page.mouse.move(screenPoint.x, screenPoint.y);
  await page.mouse.down();
  await page.mouse.move(screenPoint.x + 20, screenPoint.y + 10, {steps: 5});
  await page.mouse.up();
  await expect(field('Shape X (mm)')).not.toHaveValue(startX);
  await button('Add arrow').click();
  await field('Shape score face').selectOption('-1');
  await expect(field('Preview face')).toHaveValue('-1');
  await tab('Cut layout').click();
  await expandSection(page, 'Cut sheets');
  const [backJob] = await Promise.all([page.waitForEvent('download'), button('Export back scores').click()]);
  const reverseSvg = await readFile(await backJob.path(), 'utf8');
  assert.match(reverseSvg, /Score back/);
  assert.doesNotMatch(reverseSvg, /inkscape:label="Cut"/);
  const [frontJob] = await Promise.all([page.waitForEvent('download'), button('Export page SVG').click()]);
  const frontSvg = await readFile(await frontJob.path(), 'utf8');
  assert.match(frontSvg, /Score front/);
  assert.match(frontSvg, /inkscape:label="Cut"/);
  await openExample(page, 'Screen panel');
  await member('Screen assembly').dblclick();
  await expandSection(page, 'Panel layers');
  const layerOrder = field('Layer order (back to front)');
  await expect(layerOrder.locator('option')).toHaveCount(4);
  await layerOrder.selectOption({label: '4 · Front bezel'});
  await expect(field('Layer screw holes')).toHaveValue('hex');
  await button('Edit panel design').click();
  await button('Display opening').click();
  await field('Shape width (mm)').fill('78');
  await tab('Construction').click();
  await expandSection(page, 'Shared screw pattern');
  await field('Hex across flats (mm)').fill('6');
  await field('Screw X (mm)').fill('-49');
  await layerOrder.selectOption({label: '2 · Rear spacer frame'});
  await expect(field('Screw X (mm)')).toHaveValue('-49');
  await field('Stock thickness (mm)').fill('4');
  await button('Toward front').click();
  await expect(layerOrder.locator('option:checked')).toHaveText('3 · Rear spacer frame');
  await button('Add layer').click();
  await expect(layerOrder.locator('option')).toHaveCount(5);
  await button('Remove layer').click();
  await expect(layerOrder.locator('option')).toHaveCount(4);
  const [stackFile] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
  await page.locator('input[type=file]').setInputFiles(await stackFile.path());
  await tab('Cut layout').click();
  const stockSelector = page.getByRole('combobox', {name: 'Stock page'});
  async function downloadPages() {
    const pages = [];
    const count = await stockSelector.locator('option').count();
    await stockSelector.selectOption('0');
    await expect(button('Previous page')).toBeDisabled();
    for (let i = 0; i < count; i++) {
      if (i > 0) await button('Next page').click();
      await expect(stockSelector).toHaveValue(String(i));
      const [file] = await Promise.all([page.waitForEvent('download'), button('Export page SVG').click()]);
      pages.push(await readFile(await file.path(), 'utf8'));
    }
    await expect(button('Next page')).toBeDisabled();
    if (count > 1) {
      await button('Previous page').click();
      await expect(stockSelector).toHaveValue(String(count - 2));
    }
    return pages;
  }
  const screenPages = await downloadPages();
  assert.ok(screenPages.length > 1);
  const screenSvg = screenPages.join('');
  const [allPages] = await Promise.all([
    page.waitForEvent('download'),
    button('Export all pages (ZIP)').click(),
  ]);
  const archive = await readFile(await allPages.path());
  assert.equal(archive.readUInt32LE(0), 0x04034b50);
  for (const svg of screenPages) assert.ok(archive.includes(Buffer.from(svg)));
  for (const name of ['Screen back plate', 'Rear spacer frame', 'Front spacer frame', 'Front bezel'])
    assert.ok(screenSvg.includes('<title>' + name + '</title>'));
  await openExample(page, 'Empty base');
  await selectSceneView(page, 'Design');
  async function insertDesign(name) {
    await button('Insert shape…').click();
    const picker = page.getByRole('dialog', {name: 'Add shape'});
    await picker.getByRole('button', {name, exact: true}).click();
    await picker.getByRole('button', {name: 'Add shape', exact: true}).click();
  }
  await expect(page.getByRole('tree', {name: 'Parts'})).toBeVisible();
  await expect(tab('Design')).toHaveCount(0);
  await field('Preview face').selectOption('-1');
  await expect(field('Preview face')).toHaveValue('-1');
  await field('Preview face').selectOption('1');
  const rows = page.locator('.design-shapes li');
  await expect(rows).toHaveCount(1);
  await expect(button('Unlock panel outline')).toBeVisible();
  await expect(field('Shape X (mm)')).toBeDisabled();
  await expect(page.locator('.shape-transforms')).toHaveCount(0);
  await button('Edit points').click();
  const designVertex = page.locator('.panel-anchor').first();
  await expect.poll(() => vertexScreenRadius(designVertex)).toBeCloseTo(4.5);
  await expect(field('Fillet corner')).toBeEnabled();
  await expect(field('Shape X (mm)')).toBeDisabled();
  await button('Edit points').click();
  const lockedOutline = page.locator('.panel-shape-handle[data-locked]');
  const lockedBounds = await lockedOutline.boundingBox();
  const lockedX = lockedBounds.x + lockedBounds.width / 2;
  const lockedY = lockedBounds.y + lockedBounds.height / 2;
  await page.mouse.move(lockedX, lockedY);
  await page.mouse.down();
  await page.mouse.move(lockedX + 25, lockedY + 10, {steps: 4});
  await page.mouse.up();
  await expect(field('Shape X (mm)')).toHaveValue('0');
  await button('Unlock panel outline').click();
  await field('Shape X (mm)').fill('7');
  await field('Shape X (mm)').blur();
  await expect(field('Shape X (mm)')).toHaveValue('7');
  await button('Undo').click();
  await rows.first().locator('.shape-trash').click();
  await expect(rows).toHaveCount(0);
  await expect(page.locator('.flat-preview > g > path').first()).toHaveAttribute('d', '');
  await button('Undo').click();
  await expect(rows).toHaveCount(1);
  await button('Lock panel outline').click();
  await expect(field('Shape X (mm)')).toBeDisabled();
  await insertDesign('Circle');
  const circleRow = rows.filter({has: button('Circle')});
  await circleRow.locator('.shape-mode').click();
  await field('Shape width (mm)').fill('30');
  await field('Shape height (mm)').fill('30');
  await insertDesign('Rectangle');
  const flatOutline = page.locator('.panel-selected-outline');
  const sharpOutline = await flatOutline.getAttribute('d');
  await field('Corner radius (mm)').fill('3');
  await field('Corner radius (mm)').blur();
  await expect(flatOutline).not.toHaveAttribute('d', sharpOutline);
  await button('Undo').click();
  await expect(flatOutline).toHaveAttribute('d', sharpOutline);

  await field('Shape width (mm)').fill('36');
  await field('Shape height (mm)').fill('4');
  const rectRow = rows.filter({has: button('Rectangle')});
  await circleRow.locator('.shape-mode').click();
  await expect(circleRow.locator('.shape-mode')).toHaveClass(/score/);
  await circleRow.locator('.shape-mode').click();
  await circleRow.locator('.shape-mode').click();
  await button('Rectangle').click();
  const material = page.locator('.flat-preview > g > path').first();
  const contours = () => material.evaluate((el) => el.getAttribute('d').split('M').length - 1);
  await expect.poll(contours).toBe(3);
  await rectRow.dragTo(circleRow);
  await expect.poll(contours).toBe(2);
  await circleRow.dragTo(rectRow);
  await expect.poll(contours).toBe(3);
  await button('Circle').click();
  // Select the bridge by clicking its interior, then translate, resize and rotate it in place.
  const designGroup = page.locator('.flat-preview > g').first();
  const center = await atPoint(designGroup, 0, 0);
  await page.mouse.click(center.x, center.y);
  await expect(field('Shape name')).toHaveValue('Rectangle');
  async function dragScreen(start, dx, dy) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + dx, start.y + dy, {steps: 5});
    await page.mouse.up();
  }
  await dragScreen(center, 8, 2);
  await expect(field('Shape X (mm)')).not.toHaveValue('0');
  await button('Undo').click();
  const scaleGrip = page.locator('[data-scale="1,0"]');
  const grip = await scaleGrip.boundingBox();
  await dragScreen({x: grip.x + grip.width / 2, y: grip.y + grip.height / 2}, 16, 0);
  assert.ok(Number(await field('Shape width (mm)').inputValue()) > 36);
  await button('Undo').click();
  const rotation = await page.locator('.rotate-handle').boundingBox();
  await dragScreen({x: rotation.x + rotation.width / 2, y: rotation.y + rotation.height / 2}, 16, 2);
  assert.ok(Math.abs(Number(await field('Shape rotation (°)').inputValue())) > 1);
  await button('Undo').click();
  await button('Draw contour').click();
  await field('Shape operation').selectOption('score');
  const drawing = page.locator('.panel-sketch');
  async function atPoint(el, x, y) {
    return el.evaluate(
      (g, p) => {
        const a = new DOMPoint(p.x, p.y).matrixTransform(g.getScreenCTM());
        return {x: a.x, y: a.y};
      },
      {x, y}
    );
  }
  for (const [x, y] of [
    [-25, 10],
    [0, 20],
    [25, -10],
    [34, 30],
  ]) {
    const at = await atPoint(drawing, x, y);
    await page.mouse.click(at.x, at.y);
  }
  await button('Finish open line').click();
  const anchors = page.locator('.panel-anchor');
  const middle = anchors.nth(1);
  async function anchorPosition(index) {
    return anchors.nth(index).evaluate(el => {
      const p = new DOMPoint(el.cx.baseVal.value, el.cy.baseVal.value).matrixTransform(el.getScreenCTM());
      return {x: p.x, y: p.y};
    });
  }
  async function expectAnchor(index, target) {
    await expect.poll(async () => {
      const p = await anchorPosition(index);
      return Math.hypot(p.x - target.x, p.y - target.y);
    }).toBeLessThan(0.5);
  }
  const [first, moving, third, fourth] = await Promise.all([0, 1, 2, 3].map(anchorPosition));
  const guides = page.locator('.vertex-snap-guide');
  await page.mouse.move(moving.x, moving.y);
  await page.mouse.down();
  // Square both edges in one movement, before acquiring any other point.
  await page.mouse.move(first.x + 2, third.y - 2);
  await expectAnchor(1, {x: first.x, y: third.y});
  await expect(guides.locator('line')).toHaveCount(2);
  await page.mouse.move(fourth.x + 2, fourth.y + 2);
  await expectAnchor(1, fourth);
  await page.mouse.move(first.x + 2, fourth.y + 2);
  await expectAnchor(1, {x: first.x, y: fourth.y});
  await page.mouse.move(fourth.x + 2, fourth.y - 25);
  await expectAnchor(1, {x: fourth.x, y: fourth.y - 25});
  await page.mouse.up();
  await expect(guides).toHaveCount(0);
  await button('Undo').click();
  await expectAnchor(1, moving);

  // Click to one side of the segment and verify insertion at its perpendicular projection.
  const projected = {x: first.x * 0.6 + moving.x * 0.4, y: first.y * 0.6 + moving.y * 0.4};
  const edgeLength = Math.hypot(moving.x - first.x, moving.y - first.y);
  await page.mouse.dblclick(projected.x - 3 * (moving.y - first.y) / edgeLength,
    projected.y + 3 * (moving.x - first.x) / edgeLength);
  await expect(anchors).toHaveCount(5);
  // MouseEvent client coordinates are rounded to whole CSS pixels for double-clicks.
  const inserted = await anchorPosition(1);
  assert.ok(Math.hypot(inserted.x - projected.x, inserted.y - projected.y) < 1.5);
  await button('Undo').click();
  await expect(anchors).toHaveCount(4);
  await middle.click();
  await field('Smooth point').check();
  const tang = page.locator('.panel-tangent').last();
  const handle = await tang.boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 12, handle.y + handle.height / 2 + 6);
  await page.mouse.up();
  await field('Shape score face').selectOption('-1');
  const [designFile] = await Promise.all([page.waitForEvent('download'), button('Save project').click()]);
  const json = JSON.parse(await readFile(await designFile.path(), 'utf8'));
  const shapes = json.parts[0].design;
  assert.deepEqual(
    shapes.map((s) => s.operation),
    ['add', 'subtract', 'add', 'score']
  );
  assert.ok(shapes[3].open && shapes[3].contours[0][1].tangent);
  await page.locator('input[type=file]').setInputFiles(await designFile.path());
  await tab('Cut layout').click();
  const [bridgeCut] = await Promise.all([page.waitForEvent('download'), button('Export page SVG').click()]);
  const exported = await readFile(await bridgeCut.path(), 'utf8');
  assert.equal(exported.match(/<path d="([^"]+)"><title>Base/)[1].split('M').length - 1, 3);
  const [curveScore] = await Promise.all([
    page.waitForEvent('download'),
    button('Export back scores').click(),
  ]);
  assert.match(await readFile(await curveScore.path(), 'utf8'), /Score back/);
  await tab('Construction').click();
  await openExample(page, 'Organizer');
  const attachedPanel = page.getByRole('treeitem').nth(1);
  await attachedPanel.click();
  await expandSection(page, 'Properties');
  await expandSection(page, 'Actions');
  await expect(button('Build layers on this panel')).toHaveCount(0);
  await tab('Cut layout').click();
  const svg = (await downloadPages()).join('');
  assert.match(svg, /width="[\d.]+mm"/);
  assert.match(svg, /inkscape:groupmode="layer"/);
  assert.equal((svg.match(/<path /g) || []).length, 6);
  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', {name: 'Save project'}).click(),
  ]);
  await page.locator('input[type=file]').setInputFiles(await saved.path());
  await expect(tab('Construction')).toHaveAttribute('aria-selected', 'true');
  await openExample(page, 'Cabinet shelves');
  await sceneRow('Left wall').click();
  await expandSection(page, 'Actions');
  await button('Split panel…').click();
  const splitDialog = page.getByRole('dialog', {name: 'Split panel · Left wall'});
  await splitDialog.getByRole('button', {name: 'Add puzzle seam'}).click();
  await splitDialog.getByRole('combobox', {name: 'Seam direction', exact: true}).selectOption('x');
  await expect(splitDialog.getByRole('button', {name: 'Apply', exact: true})).toBeDisabled();
  await field('Distance from left (mm)').fill('44');
  const seamHandle = splitDialog.locator('.seam-handle');
  const seamGrip = await seamHandle.boundingBox();
  await page.mouse.move(seamGrip.x + seamGrip.width / 2, seamGrip.y + seamGrip.height / 2);
  await page.mouse.down();
  await page.mouse.move(seamGrip.x + seamGrip.width / 2 + 12, seamGrip.y + seamGrip.height / 2);
  await page.mouse.up();
  await expect(field('Distance from left (mm)')).not.toHaveValue('44');
  await splitDialog.getByRole('button', {name: 'Cancel'}).click();
  await button('Split panel…').click();
  await field('Work width (mm)').fill('120');
  await field('Work height (mm)').fill('110');
  await splitDialog.getByRole('button', {name: 'Split to fit'}).click();
  await expect(splitDialog.getByRole('status')).toContainText('pieces fit');
  await splitDialog.getByRole('button', {name: 'Apply', exact: true}).click();
  await tab('Cut layout').click();
  const cutSelector = page.getByRole('combobox', {name: 'Cut piece', exact: true});
  await expect(cutSelector.locator('option')).not.toHaveCount(1);
  const pieceId = await cutSelector.inputValue();
  const [cutPiece] = await Promise.all([page.waitForEvent('download'), button('Export piece SVG').click()]);
  const pieceSvg = await readFile(await cutPiece.path(), 'utf8');
  assert.match(pieceSvg, new RegExp('Left wall · ' + pieceId));
  assert.ok(Number(pieceSvg.match(/width="([\d.]+)mm"/)[1]) <= 120.001);
  assert.ok(Number(pieceSvg.match(/height="([\d.]+)mm"/)[1]) <= 110.001);
  await button('Undo').click();
  await expect(cutSelector).toHaveCount(0);
  await button('Redo').click();
  await expect(cutSelector).toBeVisible();
  await sceneRow('Right wall').click();
  await expect(cutSelector).toHaveCount(0);
  await page.reload();
  await tab('Cut layout').click();
  await sceneRow('Left wall').click();
  await expect(cutSelector).toBeVisible();
  await expandSection(page, 'Stock size');
  await expect(field('Stock width (mm)')).toHaveValue('120');
  const tooLarge = page.locator('.stock-warning');
  await expect(tooLarge).toContainText('Right wall');
  await expect(tooLarge).not.toContainText('Left wall');
  await tooLarge.getByRole('button', {name: /Right wall/}).click();
  await expect(page.getByRole('dialog', {name: 'Split panel · Right wall'})).toBeVisible();
  await button('Cancel').click();
  await field('Stock width (mm)').fill('300');
  await field('Stock height (mm)').fill('200');
  await expect(tooLarge).toHaveCount(0);
  await expect(button('Export all pages (ZIP)')).toBeEnabled();
  await field('Stock width (mm)').fill('10');
  await field('Stock height (mm)').fill('10');
  await expect(tooLarge).toBeVisible();
  await expect(button('Export page SVG')).toHaveCount(0);
  await expect(stockSelector).toHaveCount(0);
  await button('Undo').click();
  await expect(field('Stock height (mm)')).toHaveValue('200');
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  await page.locator('.language-select').selectOption('de');
  await page.locator('.settings-close').click();
  await expect(page.getByRole('tab', {name: 'Konstruktion'})).toBeVisible();
  const mobile = await browser.newPage({
    viewport: {width: 390, height: 844},
    isMobile: true,
    hasTouch: true,
    locale: 'en-US',
  });
  await mobile.goto(new URL('/panelcraft/', origin).href);
  await expect(mobile.getByLabel('Viewport layout')).toHaveValue('One view');
  await expect(mobile.getByLabel('Viewport 1', {exact: true})).toHaveValue('Orbit');
  await expect(mobile.locator('.scene-pane canvas')).toBeVisible();
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await openExample(mobile, 'Nested cabinet');
  await mobile
    .getByRole('treeitem')
    .filter({has: mobile.getByText('Left wall', {exact: true})})
    .locator('.tree-name')
    .click();
  await expandSection(mobile, 'Actions');
  await mobile.getByRole('button', {name: 'Split panel…'}).click();
  const mobileSplit = mobile.getByRole('dialog', {name: 'Split panel · Left wall'});
  await expect(mobileSplit.locator('svg').first()).toBeVisible();
  assert(await mobileSplit.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await mobileSplit.getByRole('button', {name: 'Cancel'}).click();
  assert.deepEqual(errors, []);
  await checkPanelInlayLink(browser, origin);
  await checkBendLab(browser, origin);
  await checkBendSample(browser, origin);
  console.log(
    'PASS: clean and unsaved New, scene tree reordering and reparenting, nested module and cage dragging, assembly creation and mounting, cabinet shelf placement, placeholder clearance, landing artwork, four and single views, dragging, undo, face placement, shared picker, nested supports, recovery, organizer SVG, shape list and canvas selection, drag ordering, operation cycling, canvas transforms, editable splines, ordered cut and bridge, back-face scoring, layer ordering, shared screen screws, four-sheet screen export, puzzle seam dragging, stock fit, single-piece SVG, project round-trip, German and mobile.'
  );
} finally {
  await browser.close();
}
