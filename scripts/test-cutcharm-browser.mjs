import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { glbFixture, packGLB } from './glb-fixtures.js';

const origin = process.argv[2] || 'http://127.0.0.1:4184';
const route = '/cutcharm/';
const recoveryKey = 'playground-ornament-v2';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
await mkdir('test-results', { recursive: true });

const ringSvg = '<svg xmlns="http://www.w3.org/2000/svg"><g transform="translate(20 40)"><path fill-rule="evenodd" d="M0 0H100V100H0Z M25 25H75V75H25Z"/></g></svg>';
const scoreSvg = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="none" d="M0 0L100 0"/></svg>';

function animatedGLB(curved = false) {
  const { json, bin } = glbFixture({ skin: true });
  Object.assign(json.accessors[json.meshes[0].primitives[0].attributes.POSITION], { min: [-1, 0, 0], max: [1, 2, 0] });
  const data = new Float32Array([0, 1, 0, 0, 0, 1, 0, .5, 0, Math.sqrt(.75)]);
  const bytes = Buffer.concat([bin, Buffer.from(data.buffer)]);
  if (curved) {
    const mesh = json.meshes[0].primitives[0];
    const normals = json.bufferViews[json.accessors[mesh.attributes.NORMAL].bufferView];
    const components = [[-.4, -.4], [.4, -.4], [.4, .4], [-.4, .4]]
      .flatMap(([x, y]) => [x, y, Math.sqrt(1 - x * x - y * y)]);
    components.forEach((value, i) => bytes.writeFloatLE(value, normals.byteOffset + 4 * i));
  }
  const view = json.bufferViews.length, input = json.accessors.length;
  json.bufferViews.push({ buffer: 0, byteOffset: bin.byteLength, byteLength: 8 },
    { buffer: 0, byteOffset: bin.byteLength + 8, byteLength: 32 });
  json.accessors.push({ bufferView: view, componentType: 5126, type: 'SCALAR', count: 2, min: [0], max: [1] },
    { bufferView: view + 1, componentType: 5126, type: 'VEC4', count: 2 });
  json.buffers[0].byteLength = bytes.length;
  json.animations = [{ name: 'Turn', samplers: [{ input, output: input + 1 }],
    channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }] }];
  return Buffer.from(packGLB(json, bytes));
}

async function fileAction(page, button, name, source, mimeType = 'image/svg+xml') {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
  await chooser.setFiles({ name, mimeType, buffer: Buffer.from(source) });
}

async function openShapePicker(page, method = 'click') {
  await page.getByRole('button', { name: 'Add shape', exact: true })[method]();
  return page.getByRole('dialog', { name: 'Add shape', exact: true });
}

async function pickShape(page, label, method = 'click') {
  const picker = await openShapePicker(page, method);
  if (label === 'Vector from 3D model') await picker.getByRole('tab', { name: 'File', exact: true })[method]();
  await picker.getByRole('button', { name: label, exact: true })[method]();
  if (label !== 'Vector from 3D model') await picker.getByRole('button', { name: 'Add shape', exact: true })[method]();
}

async function importAsset(page, option, name, source, mimeType, add = true) {
  if (option === 'Vector from 3D model') {
    await pickShape(page, option);
    const dialog = page.getByRole('dialog', { name: 'Select 3D model', exact: true });
    await dialog.getByRole('tab', { name: 'File', exact: true }).click();
    await fileAction(page, dialog.getByRole('button', { name: 'Choose model files…', exact: true }), name, source, mimeType);
  } else {
    const picker = await openShapePicker(page);
    await picker.getByRole('tab', { name: 'File', exact: true }).click();
    await fileAction(page, picker.getByRole('button', { name: option, exact: true }), name, source, mimeType);
    if (add && option.includes('(SVG)')) await picker.getByRole('button', { name: 'Add shape', exact: true }).click();
  }
}

async function downloadText(page, button, filename) {
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  assert.equal(download.suggestedFilename(), filename);
  return readFile(await download.path(), 'utf8');
}

async function screenPoint(svg, x, y) {
  return svg.evaluate((element, [x, y]) => {
    const point = new DOMPoint(x, y).matrixTransform(element.getScreenCTM());
    return { x: point.x, y: point.y };
  }, [x, y]);
}

async function checkWoodPixels(page, screenshot) {
  const { wood, background, width, height } = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    let wood = 0;
    let background = 0;
    let minX = canvas.width, minY = canvas.height, maxX = 0, maxY = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > data[i + 2] + 20) {
        wood++;
        const x = (i / 4) % canvas.width;
        const y = Math.floor(i / 4 / canvas.width);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      if (Math.abs(data[i] - data[i + 1]) < 10) background++;
    }
    return { wood: wood / (data.length / 4), background: background / (data.length / 4), width: maxX - minX, height: maxY - minY };
  }, screenshot.toString('base64'));
  assert(wood > .05 && background > .25, `Expected rendered wood and visible background (wood ${wood}, background ${background})`);
  return { width, height };
}

async function checkFirstOrnamentGuide(mobile) {
  const page = await browser.newPage(mobile
    ? { viewport: { width: 360, height: 720 }, isMobile: true, hasTouch: true, locale: 'de-DE', colorScheme: 'dark' }
    : { viewport: { width: 1280, height: 800 }, locale: 'en-US' });
  await page.goto(new URL(route, origin).href);
  const help = page.getByRole('button', { name: mobile ? 'Anleitung für den ersten Anhänger' : 'First ornament tutorial' });
  const guide = page.locator('.ornament-guide');
  const next = guide.getByRole('button', { name: mobile ? 'Weiter' : 'Next step' });
  const project = () => page.evaluate(key => localStorage.getItem(key), recoveryKey);
  await expect.poll(project).not.toBeNull();
  const original = await project();
  await help.click();
  await guide.getByRole('button', { name: mobile ? 'Zum Abfallraster' : 'Jump to waste grid' }).click();
  const grid = page.getByRole('checkbox', { name: mobile ? 'Abfallraster hinzufügen' : 'Add waste grid' });
  await expect(grid).toBeInViewport();
  await expect.poll(() => grid.evaluate(input => {
    const r = input.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === input;
  })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(help).toBeFocused();
  assert.equal(await project(), original);

  await help.click();
  if (!mobile) {
    await page.locator('.add-shape').click();
    const picker = page.getByRole('dialog', { name: 'Add shape', exact: true });
    await picker.getByRole('tab', { name: 'Procedural' }).click();
    await picker.getByRole('button', { name: 'Star', exact: true }).click();
    await picker.getByRole('button', { name: 'Add shape', exact: true }).click();
    await expect(picker).toHaveCount(0);
  }
  await next.click();
  await next.click();
  await page.locator('[data-guide="material"]').click();
  await next.click();
  await expect(page.locator('.guide-target [data-wood-row]')).toHaveCount(2);
  await next.click();
  await next.click();
  await expect(page.locator('details[open] [data-guide="connections"]')).toBeVisible();
  await next.click();
  await next.click();
  await grid.check();
  await guide.getByRole('button', { name: mobile ? 'Zurück' : 'Previous step' }).click();
  await next.click();
  await expect(grid).toBeChecked();
  await next.click();
  await guide.getByRole('button', { name: mobile ? 'Anleitung beenden' : 'Finish tutorial' }).click();
  await expect(guide).toHaveCount(0);
  await expect.poll(async () => JSON.parse(await project())?.wasteRelief?.enabled).toBe(true);
  await page.close();
}

try {
  console.log('Checking standing base placement, shape selection, assembly preview and export');
  const standing = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US' });
  await standing.goto(new URL(route, origin).href);
  await standing.locator('[data-guide="loop"]').click();
  await standing.getByLabel('Mount type').selectOption('stand');
  const design = standing.getByRole('img', { name: 'Ornament design preview' });
  await expect(design.locator('.loop-marker')).toBeVisible();
  for (const [view, distance, key] of [['front', [5, 0], 'tabOffset'], ['top', [3, 4], 'slotY']]) {
    await standing.getByLabel('Design view').selectOption(view);
    const marker = design.locator('.loop-marker');
    const x = Number(await marker.getAttribute('cx')), y = Number(await marker.getAttribute('cy'));
    const from = await screenPoint(design, x, y), to = await screenPoint(design, x + distance[0], y + distance[1]);
    await standing.mouse.move(from.x, from.y);
    await standing.mouse.down();
    await standing.mouse.move(to.x, to.y, { steps: 4 });
    await standing.mouse.up();
    await expect.poll(() => standing.evaluate(([storage, key]) => JSON.parse(localStorage.getItem(storage))?.stand?.[key] ?? 0,
      [recoveryKey, key])).toBeCloseTo(view === 'front' ? 5 : 4, 0);
  }
  await standing.getByRole('button', { name: 'Change base shape…' }).click();
  const basePicker = standing.getByRole('dialog', { name: 'Base outline' });
  await basePicker.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await basePicker.getByRole('button', { name: 'Use base shape' }).click();
  await standing.getByRole('button', { name: '3D preview' }).click();
  await expect(standing.locator('.three-preview canvas')).toBeVisible();
  await standing.getByRole('tab', { name: 'Cut layout' }).click();
  const [cutFile] = await Promise.all([standing.waitForEvent('download'), standing.getByRole('button', { name: 'Export SVG' }).click()]);
  assert((await readFile(await cutFile.path(), 'utf8')).includes('id="cut"'));
  await standing.close();

  console.log('Following the first ornament guide and finding the waste grid');
  await checkFirstOrnamentGuide(false);
  await checkFirstOrnamentGuide(true);
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', locale: 'en-US' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const workflow = page.getByRole('tablist', { name: 'CutCharm workflow' });
  const tab = name => workflow.getByRole('tab', { name, exact: true });
  const field = name => page.getByLabel(name, { exact: true });
  const select = name => page.getByRole('combobox', { name, exact: true });
  const notice = page.locator('.notice');
  const preview = page.getByRole('img', { name: 'Ornament design preview' });
  const material = preview.locator('.material-path');
  const score = preview.locator('.score-path');
  const scoreFill = preview.locator('.score-fill');
  const canvas = page.locator('.three-preview canvas');
  const stack = page.locator('.layer-name strong');
  const editModel = page.getByRole('region', { name: 'Properties', exact: true })
    .getByRole('button', { name: 'Edit 3D Model', exact: true });
  const exportSvg = button('Export SVG');
  const woodAt = (x, y) => material.evaluate((path, [x, y]) => path.isPointInFill(new DOMPoint(x, y)), [x, y]);
  const ready = () => expect(notice).not.toHaveText('Updating geometry…');
  const expectConnected = async () => {
    await ready();
    if (await exportSvg.isVisible()) await expect(exportSvg).toBeEnabled();
    else {
      await expect(material.first()).toHaveAttribute('d', /^M/);
      await expect(preview.locator('.connection-issue-path')).toHaveCount(0);
    }
  };
  const expectDisconnected = async () => {
    await ready();
    await expect(preview.locator('.connection-issue-path').first()).toBeVisible();
  };
  const downloadSvg = async () => {
    const previous = workflow.getByRole('tab', { selected: true });
    const name = await previous.textContent();
    await tab('Cut layout').click();
    const data = await downloadText(page, exportSvg, 'ornament.svg');
    if (name !== 'Cut layout') await tab(name).click();
    return data;
  };
  const add = async (shape, name, size) => {
    await pickShape(page, shape);
    if (name) await field('Name').fill(name);
    if (size && (shape === 'Circle' || shape === 'Rectangle')) {
      const width = field('Width (mm)'), height = field('Height (mm)');
      const aspect = Number(await height.inputValue()) / Number(await width.inputValue());
      await width.fill(String(size));
      await height.fill(String(size * aspect));
    } else if (size) await field('Size (mm)').fill(String(size));
    await ready();
  };
  const openControls = async title => {
    const summary = page.locator('.project-controls > summary').filter({ hasText: title });
    if (!await summary.evaluate(element => element.parentElement.open)) await summary.click();
  };
  const dragTo = async (from, to, checkGuide = false) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    if (checkGuide) await expect(preview.locator('.snap-guide')).toHaveCount(1);
    await page.mouse.up();
    await ready();
  };
  const checkProjectLinks = async () => {
    const footer = page.getByRole('contentinfo').getByRole('navigation', { name: 'Project links' });
    for (const [label, href] of [
      ['GPL-2.0', '/cutcharm/LICENSE.txt'],
      ['Source on GitHub', /^https:\/\/github\.com\/StupidCoder\/FileAndForm(?:\/tree\/[\da-f]{40})?$/i],
      ['Report an issue on GitHub', 'https://github.com/StupidCoder/FileAndForm/issues/new'],
    ]) {
      const link = footer.getByRole('link', { name: label, exact: true });
      await expect(link).toHaveAttribute('href', href);
      await expect(link).toHaveAttribute('target', '_blank');
    }
    await expect(footer.getByText('Having problems?', { exact: true })).toBeVisible();
    await expect(footer.getByRole('link')).toHaveCount(3);
    assert(await footer.evaluate(nav => {
      const contentRight = nav.getBoundingClientRect().right - parseFloat(getComputedStyle(nav).paddingRight);
      return Math.abs(contentRight - nav.lastElementChild.getBoundingClientRect().right) < 1;
    }), 'The project links must align to the right');
  };

  console.log('Checking project links on the landing page and in CutCharm');
  await page.goto(origin);
  await checkProjectLinks();
  const link = page.getByRole('link', { name: 'CutCharm', exact: true });
  const card = link.locator('xpath=ancestor::article');
  await expect.poll(() => card.locator('img').evaluate(image => image.naturalWidth)).toBe(1260);
  await card.click({ position: { x: 24, y: 24 } });
  await expect(page).toHaveURL(new URL(route, origin).href);
  await expect(page.getByRole('heading', { name: 'File & Form - CutCharm', exact: true })).toBeVisible();
  await expect(workflow.getByRole('tab')).toHaveText(['Design', 'Cut layout']);
  await expect(page.getByRole('tabpanel', { name: 'Design' }).getByRole('complementary')).toHaveCount(1);
  await checkProjectLinks();
  const mark = page.locator('.brand-mark');
  await expect(mark).toBeVisible();
  await expect.poll(() => mark.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
  await expectConnected();

  const inspector = page.getByRole('region', { name: 'Properties', exact: true });
  const canvasStage = page.getByRole('region', { name: 'Drawing workspace', exact: true });
  const loopSummary = page.locator('summary').filter({ hasText: 'Mounting' });
  const connectionsSummary = page.locator('summary').filter({ hasText: 'Connections' });
  const canvasBox = await canvasStage.boundingBox();
  const loopTop = (await loopSummary.boundingBox()).y;
  const connectionsTop = (await connectionsSummary.boundingBox()).y;
  assert((await inspector.boundingBox()).x >= canvasBox.x + canvasBox.width);
  const blankCanvasPoint = await screenPoint(preview, 65, 58);
  await page.mouse.click(blankCanvasPoint.x, blankCanvasPoint.y);
  await expect(inspector).toBeHidden();
  assert((await canvasStage.boundingBox()).width > canvasBox.width);
  const stockRow = page.locator('.wood-name');
  await stockRow.click();
  await expect(inspector.getByRole('heading', { name: 'Material layer', exact: true })).toBeVisible();
  const circle = await screenPoint(preview, 0, 0);
  await page.mouse.click(circle.x, circle.y);
  await expect(inspector.getByRole('combobox', { name: 'Fill pattern' })).toBeVisible();
  assert.equal((await loopSummary.boundingBox()).y, loopTop);
  assert.equal((await connectionsSummary.boundingBox()).y, connectionsTop);

  await expect(button('Add material')).toHaveAttribute('title', 'Add material');
  await expect(button('Add material').locator('svg')).toHaveCount(1);
  await expect(button('Raise layer')).toHaveCount(0);
  await expect(button('Lower layer')).toHaveCount(0);
  const circleActions = button('Actions for Circle');
  await expect(circleActions.locator('svg')).toHaveCount(1);
  const circleMenu = page.getByRole('menu', { name: 'Actions for Circle', exact: true });
  await circleActions.press('Enter');
  const duplicateCircle = circleMenu.getByRole('menuitem', { name: 'Duplicate shape' });
  await expect(duplicateCircle).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(circleMenu.getByRole('menuitem', { name: 'Delete shape' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(circleMenu).toBeHidden();
  await expect(circleActions).toBeFocused();
  await circleActions.press('Enter');
  await expect(duplicateCircle).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(circleMenu).toBeHidden();
  await circleActions.click();
  await page.screenshot({ path: 'test-results/cutcharm-layer-menu.png' });
  await duplicateCircle.click();
  await expect(stack.first()).toHaveText('Circle copy');
  await field('Corner radius (mm)').fill('1.5');
  await field('Corner radius (mm)').blur();
  await button('Delete Circle').click();
  await expect(stack).toHaveText(['Circle copy']);
  await expect(field('Corner radius (mm)')).toHaveValue('1.5');
  await button('Undo').click();
  await expect(stack).toHaveCount(2);
  await button('Actions for Circle copy').click();
  await page.getByRole('menuitem', { name: 'Delete shape', exact: true }).click();
  await expect(stack).toHaveText(['Circle']);

  const circleRow = page.locator('.layer-name').filter({ hasText: 'Circle' });
  await circleRow.click();
  await field('Name').selectText();
  await field('Name').press('Backspace');
  await expect(field('Name')).toHaveValue('');
  await field('Name').fill('Circle');
  await circleRow.press('Backspace');
  await expect(stack).toHaveCount(0);
  await button('Undo').click();
  await expect(stack).toHaveText(['Circle']);
  await circleRow.click();
  await preview.press('Delete');
  await expect(stack).toHaveCount(0);
  await button('Undo').click();
  await expect(stack).toHaveText(['Circle']);

  for (const view of ['Design', 'Cut layout']) {
    await tab(view).click();
    await expect(preview.locator('#grid path')).toHaveAttribute('vector-effect', 'non-scaling-stroke');
    await expect(preview.locator('#grid circle')).toHaveCount(0);
    await expect.poll(() => preview.locator('.canvas-grid').evaluate(grid => {
      const area = grid.getBoundingClientRect();
      const svgBounds = grid.ownerSVGElement.getBoundingClientRect();
      return Math.abs(area.width - svgBounds.width) < 1 && Math.abs(area.height - svgBounds.height) < 1;
    })).toBe(true);
  }
  await tab('Design').click();

  console.log('Checking Snowflake, Crescent moon, Bell, and Scalloped medallion');
  for (const [shape, setting, value] of [
    ['Snowflake', 'Branch pairs', '2'],
    ['Crescent moon', 'Thickness (%)', '33'],
    ['Bell', 'Rim flare (%)', '50'],
    ['Scalloped medallion', 'Scallops', '9'],
  ]) {
    await button('New').click();
    await add(shape, shape, 100);
    await expectConnected();
    const silhouette = await material.getAttribute('d');
    await field(setting).fill(value);
    await expect(material).not.toHaveAttribute('d', silhouette);
    await expectConnected();
    if (shape === 'Snowflake') {
      await select('Tip shape').selectOption('forked');
      await button('Randomize snowflake seed').click();
      await expect(field('Snowflake seed')).not.toHaveValue('0');
    } else if (shape === 'Crescent moon') {
      await field('Blunt tips').check();
    } else if (shape === 'Bell') {
      await field('Add clapper').uncheck();
    }
    await expectConnected();
  }

  console.log('Checking the five-point star default and seeded Ghost, Flower, Butterfly, Cloud, and Tree shapes');
  await button('New').click();
  await add('Star');
  await expect(field('Points')).toHaveValue('5');
  for (const [shape, control] of [
    ['Ghost', 'Face cutouts'], ['Flower', 'Petal rings'], ['Butterfly', 'Antennae'],
    ['Cloud', 'Flat base'], ['Tree', 'Trunk width (%)'],
  ]) {
    await button('New').click();
    await add(shape, shape, 100);
    await expectConnected();
    const key = shape.toLowerCase();
    const original = await material.getAttribute('d');
    await page.screenshot({ path: `test-results/ornament-shape-${key}.png` });
    await button(`Randomize ${key} seed`).click();
    await expect(field(`${shape} seed`)).not.toHaveValue('0');
    await expect(material).not.toHaveAttribute('d', original);
    await expectConnected();
    await field(`${shape} seed`).fill('0');
    await field(`${shape} seed`).press('Enter');
    await expect(material).toHaveAttribute('d', original);
    if (shape === 'Flower') await field(control).fill('3');
    else if (shape === 'Tree') {
      await field(control).fill('32');
      await expect(material).not.toHaveAttribute('d', original);
      const withBranches = await material.getAttribute('d');
      const branches = field('Side branches');
      await expect(branches).toBeChecked();
      await branches.uncheck();
      await expect(material).not.toHaveAttribute('d', withBranches);
      await expectConnected();
      await branches.check();
      await expect(material).toHaveAttribute('d', withBranches);
    } else if (shape === 'Cloud') {
      await field(control).check();
      await expect(material).not.toHaveAttribute('d', original);
      const flat = await material.getAttribute('d');
      await field('Puffs').fill('7');
      await expect(material).not.toHaveAttribute('d', flat);
    } else await field(control).uncheck();
    await expect(material).not.toHaveAttribute('d', original);
    await expectConnected();
  }

  console.log('Checking Tree crowns and leafless branches');
  const treeCrown = select('Crown shape');
  const leafyTree = await material.getAttribute('d');
  await expect(treeCrown).toHaveValue('rounded');
  for (const crown of ['spreading', 'tall', 'rounded']) {
    const previous = await material.getAttribute('d');
    await treeCrown.selectOption(crown);
    await expect(material).not.toHaveAttribute('d', previous);
    await expectConnected();
  }
  await expect(material).toHaveAttribute('d', leafyTree);
  await select('Tree style').selectOption('leafless');
  await expect(material).not.toHaveAttribute('d', leafyTree);
  await expect(field('Side branches')).toHaveCount(0);
  const leaflessTree = await material.getAttribute('d');
  await expect(field('Branch pairs')).toHaveValue('4');
  await field('Branch pairs').fill('6');
  await expect(material).not.toHaveAttribute('d', leaflessTree);
  const denserTree = await material.getAttribute('d');
  await field('Trunk length (%)').fill('128');
  await expect(material).not.toHaveAttribute('d', denserTree);
  await expectConnected();
  await select('Tree style').selectOption('leafy');
  await expect(field('Side branches')).toBeChecked();
  await expect(field('Branch pairs')).toHaveCount(0);
  await select('Tree style').selectOption('leafless');
  await expect(field('Branch pairs')).toHaveValue('6');
  await expect(field('Trunk length (%)')).toHaveValue('128');

  console.log('Checking Gingerbread Man and Easter Egg');
  await button('New').click();
  await add('Gingerbread Man', undefined, 100);
  await expectConnected();
  const decorated = await material.getAttribute('d');
  await page.screenshot({ path: 'test-results/cutcharm-gingerbread-man.png' });
  await field('Icing cutouts').uncheck();
  await expect(material).not.toHaveAttribute('d', decorated);
  await expectConnected();

  await button('New').click();
  await add('Egg', undefined, 110);
  await select('Mode').selectOption('outlined');
  await expectConnected();
  const eggRim = await material.getAttribute('d');
  await select('Fill pattern').selectOption('easter-egg');
  await expect(material).not.toHaveAttribute('d', eggRim);
  await expectConnected();
  await page.screenshot({ path: 'test-results/cutcharm-easter-egg.png' });
  const bandedEgg = await material.getAttribute('d');
  await field('Zigzags').fill('5');
  await expect(material).not.toHaveAttribute('d', bandedEgg);
  await expectConnected();
  await add('Egg', undefined, 110);
  await select('Mode').selectOption('scoring');
  await select('Score pattern').selectOption('easter-egg');
  await expect(scoreFill).toHaveAttribute('d', /^M/);
  await expectConnected();

  console.log('Checking Clover leaflets and reproducible seeds');
  await button('New').click();
  await add('Clover', undefined, 100);
  const clover = preview.locator('[data-canvas-layer]');
  const shamrock = await clover.getAttribute('d');
  await expect(select('Leaflets')).toHaveValue('3');
  await expect(field('Add stem')).toBeChecked();
  await field('Add stem').uncheck();
  await expect(clover).not.toHaveAttribute('d', shamrock);
  await page.reload();
  await expect(field('Add stem')).not.toBeChecked();
  await field('Add stem').check();
  await expect(clover).toHaveAttribute('d', shamrock);
  await select('Leaflets').selectOption('4');
  await expect(clover).not.toHaveAttribute('d', shamrock);
  const fourLeaf = await clover.getAttribute('d');
  await button('Randomize clover seed').click();
  await expect(clover).not.toHaveAttribute('d', fourLeaf);
  await field('Clover seed').fill('0');
  await field('Clover seed').press('Enter');
  await expect(clover).toHaveAttribute('d', fourLeaf);
  await expectConnected();

  console.log('Checking Hexagon grid, Star-and-cross lattice, Leaf veins, Truchet curves, and Guilloché');
  for (const [shape, pattern, setting, value] of [
    ['Circle', 'hexagon-grid', 'Tile size (mm)', '20'],
    ['Scalloped medallion', 'star-and-cross', 'Tile size (mm)', '20'],
    ['Leaf', 'leaf-veins', 'Minimum feature (mm)', '0.9'],
    ['Circle', 'truchet', 'Tile size (mm)', '14'],
    ['Circle', 'guilloche', 'Overlap (%)', '0'],
  ]) {
    await button('New').click();
    await add(shape, undefined, 110);
    await select('Mode').selectOption('outlined');
    await expectConnected();
    const frame = await material.getAttribute('d');
    await select('Fill pattern').selectOption(pattern);
    await expect(material).not.toHaveAttribute('d', frame);
    await expectConnected();
    const fill = await material.getAttribute('d');
    await field(setting).fill(value);
    await expect(material).not.toHaveAttribute('d', fill);
    await expectConnected();
    if (pattern === 'hexagon-grid') await page.screenshot({ path: 'test-results/cutcharm-hexagon-grid.png' });
    if (pattern === 'truchet') {
      await button('Randomize seed').click();
      await expect(field('Random seed')).not.toHaveValue('0');
      await expectConnected();
    }
  }

  console.log('Checking Leaf, Christmas tree, Egg, and Voronoi');
  for (const shape of ['Leaf', 'Christmas tree', 'Egg']) {
    await button('New').click();
    await openControls('Mounting');
    await field('Mount type').selectOption('none');
    await add(shape, shape, 120);
    await expectConnected();
    const key = shape.toLowerCase().replaceAll(' ', '-');
    await page.screenshot({ path: `test-results/ornament-shape-${key}.png` });
  }
  await select('Mode').selectOption('outlined');
  await select('Fill pattern').selectOption('voronoi');
  await expect(field('Cell density')).toHaveValue('24');
  await expect(field('Random seed')).toHaveValue('0');
  await expectConnected();
  const voronoi = await material.getAttribute('d');
  await button('Randomize seed').click();
  await expect(field('Random seed')).not.toHaveValue('0');
  await expect(material).not.toHaveAttribute('d', voronoi);
  await expectConnected();
  await field('Random seed').fill('0');
  await field('Random seed').press('Enter');
  await expect(material).toHaveAttribute('d', voronoi);
  await page.screenshot({ path: 'test-results/ornament-voronoi-egg.png' });

  console.log('Checking Bamboo spirals and the hanging loop defaults');
  await button('New').click();
  await openControls('Mounting');
  await expect(field('Hole diameter (mm)')).toHaveValue('2');
  await expect(field('Loop wall (mm)')).toHaveValue('2');
  await add('Star', 'Scrollwork star', 120);
  await select('Mode').selectOption('outlined');
  await expectConnected();
  const bareRim = await material.getAttribute('d');
  await select('Fill pattern').selectOption('branching-scrollwork');
  await expect(select('Fill pattern').locator('option:checked')).toHaveText('Bamboo spirals');
  await expect(field('Minimum feature (mm)')).toHaveValue('0.5');
  await expect(field('Maximum curls')).toHaveValue('24');
  await expect(material).not.toHaveAttribute('d', bareRim);
  await expectConnected();
  const scrollwork = await material.getAttribute('d');
  await button('Fit').click();
  await page.screenshot({ path: 'test-results/ornament-scrollwork.png' });
  await field('Minimum feature (mm)').fill('2');
  await expect(material).not.toHaveAttribute('d', scrollwork);
  await expectConnected();
  const coarse = await material.getAttribute('d');
  await button('Randomize seed').click();
  await expect(material).not.toHaveAttribute('d', coarse);
  await expectConnected();
  await tab('Cut layout').click();
  const scrollSvg = await downloadSvg();
  assert(scrollSvg.includes(`d="${await material.getAttribute('d')}"`));
  assert(!scrollSvg.includes('id="waste-relief"'));

  console.log('Checking waste relief preview, spacing, export, and recovery');
  const wasteGrid = field('Add waste grid');
  const wasteCuts = preview.locator('.waste-cuts');
  const contours = await material.getAttribute('d');
  await tab('Design').click();
  await expect(wasteGrid).toBeHidden();
  await expect(wasteCuts).toHaveCount(0);
  await tab('Cut layout').click();
  await expect(field('Cut color')).toBeVisible();
  await expect(field('Score color')).toBeVisible();
  await expect(wasteGrid).not.toBeChecked();
  await wasteGrid.check();
  await expect(field('Grid spacing (mm)')).toHaveValue('15');
  const wasteColor = field('Waste cut color');
  await expect(wasteColor).toHaveValue('#008000');
  await wasteColor.fill('#36654f');
  await expect(wasteCuts).toHaveAttribute('d', /^M/);
  const defaultGrid = await wasteCuts.getAttribute('d');
  await field('Grid spacing (mm)').fill('10');
  await field('Grid spacing (mm)').press('Enter');
  await expect(wasteCuts).not.toHaveAttribute('d', defaultGrid);
  await expect(material).toHaveAttribute('d', contours);
  await expect(wasteCuts).toHaveAttribute('stroke', '#36654f');
  await button('Fit').click();
  await page.screenshot({ path: 'test-results/ornament-waste-relief.png' });
  const reliefSvg = await downloadSvg();
  const reliefPath = await wasteCuts.getAttribute('d');
  assert(reliefSvg.includes(`<g id="waste-relief" fill="none" stroke="#36654f" stroke-width="0.01"><path d="${reliefPath}"/>`));
  assert(reliefSvg.indexOf('id="waste-relief"') < reliefSvg.indexOf('id="cut"'));
  await page.reload();
  await tab('Cut layout').click();
  await expect(wasteGrid).toBeChecked();
  await expect(field('Grid spacing (mm)')).toHaveValue('10');
  await expect(wasteColor).toHaveValue('#36654f');
  await expect(wasteCuts).toHaveAttribute('d', reliefPath);
  await tab('Design').click();
  await expect(wasteCuts).toHaveCount(0);
  await select('Mode').selectOption('solid');
  await add('Circle', 'Scored scrollwork', 72);
  await select('Mode').selectOption('scoring');
  await select('Score pattern').selectOption('branching-scrollwork');
  await expect(scoreFill).toHaveAttribute('d', /^M/);
  await expectConnected();

  console.log('Checking Floral Filigree symmetry, seeded variation, and scoring');
  await button('New').click();
  await add('Circle', undefined, 110);
  await select('Mode').selectOption('outlined');
  await expectConnected();
  const filigreeRim = await material.getAttribute('d');
  await select('Fill pattern').selectOption('floral-filigree');
  await expect(select('Fill pattern').locator('option:checked')).toHaveText('Floral Filigree');
  await expect(field('Symmetry axes')).toHaveValue('6');
  await expect(material).not.toHaveAttribute('d', filigreeRim);
  await expectConnected();
  await button('Fit').click();
  await page.screenshot({ path: 'test-results/cutcharm-floral-filigree.png' });
  const sixAxes = await material.getAttribute('d');
  await field('Symmetry axes').fill('8');
  await expect(material).not.toHaveAttribute('d', sixAxes);
  await expectConnected();
  const eightAxes = await material.getAttribute('d');
  await button('Randomize seed').click();
  await expect(material).not.toHaveAttribute('d', eightAxes);
  await expectConnected();
  const filigreeProject = JSON.parse(await downloadText(page, button('Save project'), 'ornament.ornament.json'));
  assert.equal(filigreeProject.woods[0].layers[0].filigreeAxes, 8);
  assert.notEqual(filigreeProject.woods[0].layers[0].patternSeed, 0);
  await button('New').click();
  await add('Circle', undefined, 110);
  await add('Circle', undefined, 110);
  await select('Mode').selectOption('scoring');
  await select('Score pattern').selectOption('floral-filigree');
  await expect(field('Symmetry axes')).toHaveValue('6');
  await expect(scoreFill).toHaveAttribute('d', /^M/);
  assert((await downloadSvg()).includes('id="score-fill"'));

  console.log('Checking outline-adaptive Flowering vines');
  await select('Score pattern').selectOption('flowering-vines');
  await expect(field('Flowers (%)')).toHaveValue('30');
  await expect(scoreFill).toHaveAttribute('d', /^M/);
  assert((await downloadSvg()).includes('id="score-fill"'));
  await button('New').click();
  await add('Star', undefined, 110);
  await select('Mode').selectOption('outlined');
  await expectConnected();
  const foliageRim = await material.getAttribute('d');
  await select('Fill pattern').selectOption('flowering-vines');
  await expect(field('Cell density')).toHaveValue('24');
  await expect(material).not.toHaveAttribute('d', foliageRim);
  await expectConnected();
  await button('Fit').click();
  await page.screenshot({ path: 'test-results/cutcharm-flowering-vines.png' });
  const defaultFoliage = await material.getAttribute('d');
  await field('Flowers (%)').fill('65');
  await expect(material).not.toHaveAttribute('d', defaultFoliage);
  await expectConnected();
  const moreFlowers = await material.getAttribute('d');
  await button('Randomize seed').click();
  await expect(material).not.toHaveAttribute('d', moreFlowers);
  await expectConnected();
  const foliageProject = JSON.parse(await downloadText(page, button('Save project'), 'ornament.ornament.json'));
  assert.equal(foliageProject.woods[0].layers[0].foliageFlowers, 65);

  console.log('Checking leaf styles and seed controls');
  await button('New').click();
  await add('Leaf', undefined, 120);
  const leafStyle = select('Leaf style');
  const leafSeed = field('Leaf seed');
  const leafOutline = preview.locator('[data-canvas-layer]');
  await expect(leafStyle).toHaveValue('smooth');
  await expect(leafStyle.locator('option')).toHaveText(['Smooth', 'Heart shaped', 'Ivy', 'Maple']);
  const leafPaths = new Set();
  for (const style of ['smooth', 'heart-shaped', 'ivy', 'maple']) {
    await leafStyle.selectOption(style);
    await expectConnected();
    leafPaths.add(await leafOutline.getAttribute('d'));
  }
  assert.equal(leafPaths.size, 4);
  const defaultMaple = await leafOutline.getAttribute('d');
  await button('Fit').click();
  await page.screenshot({ path: 'test-results/ornament-maple.png' });
  await button('Randomize leaf seed').click();
  await expect(leafSeed).not.toHaveValue('0');
  await expect(leafOutline).not.toHaveAttribute('d', defaultMaple);
  await leafSeed.fill('0');
  await leafSeed.press('Enter');
  await expect(leafOutline).toHaveAttribute('d', defaultMaple);

  console.log('Checking Christmas tree styles and seed controls');
  await button('New').click();
  await add('Christmas tree', undefined, 120);
  const treeStyle = select('Tree style');
  const treeSeed = field('Tree seed');
  const trunk = field('Add trunk');
  const treeOutline = preview.locator('[data-canvas-layer]');
  await expect(treeStyle).toHaveValue('detailed');
  await expect(trunk).toBeChecked();
  await treeStyle.selectOption('classic');
  const classicTree = await treeOutline.getAttribute('d');
  await expect(treeSeed).toHaveCount(0);
  await expect(trunk).toHaveCount(0);
  await treeStyle.selectOption('detailed');
  await trunk.uncheck();
  const detailedTree = await treeOutline.getAttribute('d');
  assert.notEqual(detailedTree, classicTree);
  await expectConnected();
  await expect(treeSeed).toHaveValue('0');
  await button('Fit').click();
  await page.screenshot({ path: 'test-results/ornament-tree-detailed.png' });
  await expect(trunk).not.toBeChecked();
  await trunk.check();
  await expect(treeOutline).not.toHaveAttribute('d', detailedTree);
  const treeWithTrunk = await treeOutline.getAttribute('d');
  await expectConnected();
  await button('Fit').click();
  await page.screenshot({ path: 'test-results/ornament-tree-detailed-with-trunk.png' });
  await trunk.uncheck();
  await expect(treeOutline).toHaveAttribute('d', detailedTree);
  await trunk.check();
  await button('Randomize tree seed').click();
  await expect(treeSeed).not.toHaveValue('0');
  await expect(treeOutline).not.toHaveAttribute('d', treeWithTrunk);
  const pickedSeed = await treeSeed.inputValue();
  const pickedTree = await treeOutline.getAttribute('d');
  await treeStyle.selectOption('classic');
  await expect(treeOutline).toHaveAttribute('d', classicTree);
  await treeStyle.selectOption('detailed');
  await expect(treeSeed).toHaveValue(pickedSeed);
  await expect(treeOutline).toHaveAttribute('d', pickedTree);
  await page.reload();
  await expect(treeStyle).toHaveValue('detailed');
  await expect(trunk).toBeChecked();
  await expect(treeSeed).toHaveValue(pickedSeed);
  await expect(treeOutline).toHaveAttribute('d', pickedTree);
  await treeSeed.fill('0');
  await treeSeed.press('Enter');
  await expect(treeOutline).toHaveAttribute('d', treeWithTrunk);
  await select('Mode').selectOption('outlined');
  await select('Fill pattern').selectOption('voronoi');
  await button('Randomize seed').click();
  await expect(field('Random seed')).not.toHaveValue('0');
  await expect(treeSeed).toHaveValue('0');
  await expect(treeOutline).toHaveAttribute('d', treeWithTrunk);

  console.log('Checking the gear tooth wall angle');
  await button('New').click();
  await add('Gear');
  const toothWallAngle = field('Tooth wall angle (°)');
  const gearOutline = preview.locator('[data-canvas-layer]');
  const originalGear = await gearOutline.getAttribute('d');
  await expect(field('Teeth')).toHaveValue('8');
  await expect(field('Inner radius ratio')).toHaveValue('0.7');
  await expect(toothWallAngle).toHaveValue('15');
  await toothWallAngle.fill('10');
  await toothWallAngle.press('Enter');
  await expect(toothWallAngle).toHaveValue('10');
  await expect(gearOutline).not.toHaveAttribute('d', originalGear);
  await ready();
  await expectConnected();

  console.log('Checking Cut mode and layer priority');
  await button('New').click();
  await openControls('Mounting');
  await field('Mount type').selectOption('none');
  await add('Circle', 'Stock', 100);
  await add('Circle', 'Opening', 40);
  await select('Mode').selectOption('cut');
  await expect.poll(() => woodAt(0, 0)).toBe(false);
  assert(await woodAt(35, 0), 'Cut mode preserves surrounding wood');
  await expect(page.locator('.layer-name').first()).toContainText('Cut');
  await expectConnected();
  await button('Undo').click();
  await expect(select('Mode')).toHaveValue('solid');
  await expect.poll(() => woodAt(0, 0)).toBe(true);

  console.log('Checking shape tools, priority, drag-and-drop, snapping, and keyboard movement');
  await button('New').click();
  await button('Export options').click();
  await expect(tab('Cut layout')).toHaveAttribute('aria-selected', 'true');
  await expect(exportSvg).toBeDisabled();
  await tab('Design').click();
  await openControls('Mounting');
  await field('Mount type').selectOption('none');
  await add('Circle', 'Disk', 110);
  await add('Star', 'Spiral star', 78);
  await field('Points').fill('6');
  await select('Mode').selectOption('outlined');
  await expect(field('Outline width (mm)')).toBeVisible();
  await ready();
  assert.equal(await woodAt(0, 0), false, 'An outlined shape clears the wood below it');
  await select('Fill pattern').selectOption('spiral');
  await expect(field('Spiral arms')).toBeVisible();
  await field('Turns').fill('0.6');
  await ready();
  assert.equal(await woodAt(0, 0), true, 'The spiral adds material back inside the star');
  await add('Circle', 'Outer ring', 130);
  await select('Mode').selectOption('outlined');
  await ready();
  await button('Fit').click();
  await expect(stack).toHaveText(['Outer ring', 'Spiral star', 'Disk']);
  assert.equal(await woodAt(0, 0), false);
  assert.equal(await woodAt(49, 0), false, 'The larger ring clears both layers beneath it');
  assert.equal(await woodAt(64, 0), true);
  await expectConnected();
  await page.screenshot({ path: 'test-results/ornament-editor.png' });

  const grip = await button('Reorder Outer ring').boundingBox();
  const bottom = await page.locator('.layer').last().boundingBox();
  await dragTo({ x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, { x: bottom.x + bottom.width / 2, y: bottom.y + bottom.height * .75 });
  await expect(stack).toHaveText(['Spiral star', 'Disk', 'Outer ring']);
  assert.equal(await woodAt(49, 0), true, 'Dropping the ring behind the disk restores disk material');
  await button('Undo').click();
  await expect(stack).toHaveText(['Outer ring', 'Spiral star', 'Disk']);
  await button('Redo').click();
  await expect(stack).toHaveText(['Spiral star', 'Disk', 'Outer ring']);

  await page.locator('.layer-name').filter({ hasText: 'Spiral star' }).click();
  await field('X (mm)').fill('8');
  await field('Y (mm)').fill('7');
  await ready();
  await dragTo(await screenPoint(preview, 14, 7), await screenPoint(preview, 6.2, 15), true);
  await expect(field('X (mm)')).toHaveValue('0');
  assert(Math.abs(Number(await field('Y (mm)').inputValue()) - 15) < .5);
  const y = Number(await field('Y (mm)').inputValue());
  await dragTo(await screenPoint(preview, 6, y), await screenPoint(preview, 18, .2), true);
  await expect(field('Y (mm)')).toHaveValue('0');
  const x = Number(await field('X (mm)').inputValue());
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  assert(Math.abs(Number(await field('X (mm)').inputValue()) - x - .5) < .002);
  await expect(field('Y (mm)')).toHaveValue('5');
  await field('Y (mm)').press('ArrowDown');
  await expect(field('X (mm)')).not.toHaveValue('0');

  console.log('Checking Heart, Maze variants, and the draggable pattern center');
  await button('New').click();
  await field('Mount type').selectOption('none');
  await add('Heart', 'Maze heart', 120);
  const heartOutline = await material.getAttribute('d');
  assert(heartOutline.split('L').length > 60, 'Heart should have a sampled curved outline');
  await select('Mode').selectOption('outlined');
  await select('Fill pattern').selectOption('maze');
  await expect(field('Maze density')).toHaveValue('5');
  await ready();
  await expect(select('Maze style')).toHaveValue('circular');
  await expectConnected();
  const circular = await material.getAttribute('d');
  await select('Maze style').selectOption('rectangular');
  await ready();
  const rectangular = await material.getAttribute('d');
  assert.notEqual(circular, rectangular);
  await expectConnected();
  await page.screenshot({ path: 'test-results/ornament-heart-maze-right-angle.png' });
  await field('Maze density').fill('7');
  await field('Maze density').press('Enter');
  await expect(material).not.toHaveAttribute('d', rectangular);
  await select('Maze style').selectOption('circular');
  await field('Rotation (°)').fill('90');
  await ready();
  const beforeOffset = await material.getAttribute('d');
  const centerHandle = preview.locator('.pattern-center-handle');
  await expect(centerHandle).toBeVisible();
  await dragTo(await screenPoint(preview, 0, 0), await screenPoint(preview, -6, 8));
  await expect.poll(async () => Math.abs(Number(await field('Pattern center X (mm)').inputValue()) - 8)).toBeLessThan(.5);
  await expect.poll(async () => Math.abs(Number(await field('Pattern center Y (mm)').inputValue()) - 6)).toBeLessThan(.5);
  await expect(field('X (mm)')).toHaveValue('0');
  await expect(field('Y (mm)')).toHaveValue('0');
  assert.notEqual(await material.getAttribute('d'), beforeOffset);
  await field('Rotation (°)').fill('0');
  await ready();
  const beforeRotation = await material.getAttribute('d');
  const unchangedOutline = await preview.locator('[data-canvas-layer]').getAttribute('d');
  await field('Pattern rotation (°)').fill('27');
  await field('Pattern rotation (°)').press('Enter');
  await expect(material).not.toHaveAttribute('d', beforeRotation);
  await expect(field('Rotation (°)')).toHaveValue('0');
  await expect(preview.locator('[data-canvas-layer]')).toHaveAttribute('d', unchangedOutline);
  await expectConnected();
  await page.screenshot({ path: 'test-results/ornament-heart-maze-circular.png' });
  await tab('Cut layout').click();
  const mazeSvg = await downloadSvg();
  assert(mazeSvg.includes(`d="${await material.getAttribute('d')}"`));
  await tab('Design').click();

  console.log('Checking twisted squares, twisted stars, and packed stars');
  await button('New').click();
  await field('Mount type').selectOption('none');
  await add('Star', 'Twisted square star', 120);
  await field('Points').fill('5');
  await field('Inner radius ratio').fill('0.46');
  await select('Mode').selectOption('outlined');
  await select('Fill pattern').selectOption({ label: 'Twisted shapes' });
  await expect(select('Base shape')).toHaveValue('square');
  await expect(field('Copies')).toHaveValue('13');
  await expect(field('Twist per copy (°)')).toHaveValue('14');
  await expectConnected();
  await page.screenshot({ path: 'test-results/ornament-twisted-squares.png' });
  const twistedSquares = await material.getAttribute('d');
  await field('Twist per copy (°)').fill('22');
  await expect(material).not.toHaveAttribute('d', twistedSquares);
  await expectConnected();
  await select('Base shape').selectOption('star');
  await field('Points').fill('12');
  await field('Inner radius ratio').fill('0.72');
  await expect(field('Star points')).toHaveValue('12');
  await expect(field('Star inner radius ratio')).toHaveValue('0.72');
  await ready();
  await expectConnected();
  await page.screenshot({ path: 'test-results/ornament-twisted-stars.png' });
  await field('Points').fill('6');
  await field('Inner radius ratio').fill('0.45');
  await select('Fill pattern').selectOption({ label: 'Packed shapes' });
  await expect(select('Base shape')).toHaveValue('star');
  await expect(field('Minimum size (mm)')).toHaveValue('3');
  await expect(field('Maximum size (mm)')).toHaveValue('32');
  await ready();
  await expectConnected();
  await page.screenshot({ path: 'test-results/ornament-packed-stars.png' });
  const packed = await material.getAttribute('d');
  await expect(field('Random seed')).toHaveValue('0');
  await button('Randomize seed').click();
  await expect(field('Random seed')).not.toHaveValue('0');
  await expect(material).not.toHaveAttribute('d', packed);
  await expectConnected();
  await field('Random seed').fill('0');
  await field('Random seed').press('Enter');
  await expect(material).toHaveAttribute('d', packed);
  await field('Maximum size (mm)').fill('23');
  await field('Minimum size (mm)').fill('7');
  await expect(material).not.toHaveAttribute('d', packed);
  await ready();
  let previousMotifs = await material.getAttribute('d');
  for (const shape of ['circle', 'square', 'heart']) {
    await select('Base shape').selectOption(shape);
    await expect(material).not.toHaveAttribute('d', previousMotifs);
    await expectConnected();
    previousMotifs = await material.getAttribute('d');
  }
  await page.screenshot({ path: 'test-results/ornament-packed-hearts.png' });

  console.log('Checking outline, solid and crosshatch scoring, SVG files, and project recovery');
  await button('New').click();
  await openControls('Mounting');
  await field('Mount type').selectOption('none');
  await add('Rectangle', 'Stock', 120);
  await expectConnected();
  const unscored = await material.getAttribute('d');
  await add('Circle', 'Mark', 50);
  await select('Mode').selectOption('scoring');
  await ready();
  await expect(material).toHaveAttribute('d', unscored);
  await expect(score).toHaveAttribute('d', /^M/);
  await select('Score pattern').selectOption('solid');
  await ready();
  await expect(field('Line spacing (mm)')).toHaveCount(0);
  await expect(score).toHaveAttribute('d', '');
  await expect(scoreFill).toHaveAttribute('d', /^M.*Z$/);
  await expect(material).toHaveAttribute('d', unscored);
  await tab('Cut layout').click();
  await expect(scoreFill).toHaveAttribute('fill', '#0000ff');
  const solidSvg = await downloadSvg();
  assert(solidSvg.includes(`<g id="score-fill"><path d="${await scoreFill.getAttribute('d')}" fill="#0000ff" fill-rule="evenodd" stroke="none"/>`));
  await tab('Design').click();
  await button('Zoom in').click();
  const drawingView = await preview.getAttribute('viewBox');
  await button('3D preview').click();
  const filledPixels = await canvas.screenshot();
  await field('Show Mark').uncheck();
  await ready();
  assert(!filledPixels.equals(await canvas.screenshot()), 'The filled score must appear on the 3D surface');
  await field('Show Mark').check();
  await button('Back to drawing').click();
  await expect(preview).toHaveAttribute('viewBox', drawingView);
  await expect(field('Name')).toHaveValue('Mark');
  await ready();
  await page.screenshot({ path: 'test-results/ornament-solid-scoring.png' });
  await select('Score pattern').selectOption('crosshatch');
  await expect(field('Line spacing (mm)')).toHaveValue('2');
  await field('Line spacing (mm)').fill('3');
  await field('Pattern angle (°)').fill('0');
  await ready();
  const crossedLines = (await score.getAttribute('d')).split('M').length;
  assert(crossedLines > 20);
  await expect(scoreFill).toHaveAttribute('d', '');
  await expect(material).toHaveAttribute('d', unscored);
  await page.screenshot({ path: 'test-results/ornament-scoring.png' });
  console.log('Checking shared scoring patterns');
  await select('Score pattern').selectOption('rays');
  await expect(field('Rays')).toBeVisible();
  await expect(scoreFill).toHaveAttribute('d', /^M/);
  const raysScore = await scoreFill.getAttribute('d');
  await field('Pattern rotation (°)').fill('23');
  await expect(scoreFill).not.toHaveAttribute('d', raysScore);
  const centeredRaysScore = await scoreFill.getAttribute('d');
  await expect(preview.locator('.pattern-center-handle')).toBeVisible();
  await dragTo(await screenPoint(preview, 0, 0), await screenPoint(preview, 5, 7));
  await expect.poll(async () => Math.abs(Number(await field('Pattern center X (mm)').inputValue()) - 5)).toBeLessThan(.5);
  await expect(scoreFill).not.toHaveAttribute('d', centeredRaysScore);
  await select('Score pattern').selectOption('spiral');
  await expect(field('Turns')).toBeVisible();
  await ready();
  const spiralScore = await scoreFill.getAttribute('d');
  await select('Score pattern').selectOption('grid');
  await expect(field('Grid divisions')).toBeVisible();
  await expect(scoreFill).not.toHaveAttribute('d', spiralScore);
  const squareGridScore = await scoreFill.getAttribute('d');
  await select('Score pattern').selectOption('hexagon-grid');
  await expect(field('Tile size (mm)')).toHaveValue('16');
  await expect(scoreFill).not.toHaveAttribute('d', squareGridScore);
  await expect(material).toHaveAttribute('d', unscored);
  await select('Score pattern').selectOption('maze');
  await select('Maze style').selectOption('rectangular');
  await ready();
  await expect(scoreFill).toHaveAttribute('d', /^M/);
  const originalMazeScore = await scoreFill.getAttribute('d');
  await button('Randomize seed').click();
  await expect(field('Random seed')).not.toHaveValue('0');
  await expect(scoreFill).not.toHaveAttribute('d', originalMazeScore);
  await ready();
  await expect(material).toHaveAttribute('d', unscored);
  await page.screenshot({ path: 'test-results/ornament-scoring-maze.png' });
  await tab('Cut layout').click();
  const mazeScoreSvg = await downloadSvg();
  assert(mazeScoreSvg.includes(`<g id="score-fill"><path d="${await scoreFill.getAttribute('d')}"`));
  await tab('Design').click();
  const mazeScore = await scoreFill.getAttribute('d');
  await select('Score pattern').selectOption({ label: 'Twisted shapes' });
  await expect(field('Twist per copy (°)')).toBeVisible();
  await ready();
  await expect(scoreFill).toHaveAttribute('d', /^M/);
  await expect(scoreFill).not.toHaveAttribute('d', mazeScore);
  const twistScore = await scoreFill.getAttribute('d');
  await select('Score pattern').selectOption({ label: 'Packed shapes' });
  await select('Base shape').selectOption('square');
  await expect(field('Minimum size (mm)')).toBeVisible();
  await ready();
  await expect(scoreFill).toHaveAttribute('d', /^M/);
  await expect(scoreFill).not.toHaveAttribute('d', twistScore);
  await select('Score pattern').selectOption('crosshatch');
  await ready();
  await importAsset(page, 'Vector as scoring (SVG)', 'line.svg', scoreSvg);
  await expect(stack.first()).toHaveText('line');
  await importAsset(page, 'Vector (SVG)', 'restricted.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>0</script></svg>', undefined, false);
  const restricted = page.getByRole('dialog', { name: 'Add shape', exact: true });
  await expect(restricted.getByRole('status')).toContainText('Unsupported SVG element: script');
  await restricted.getByRole('button', { name: 'Cancel', exact: true }).click();
  await importAsset(page, 'Vector (SVG)', 'ring.svg', ringSvg);
  await expect(stack.first()).toHaveText('ring');
  await field('Size (mm)').fill('60');
  await ready();
  assert.equal(await woodAt(0, 0), false, 'An imported hole clears lower material');
  await tab('Cut layout').click();
  const svgText = await downloadSvg();
  assert.match(svgText, /width="120mm"/);
  assert.match(svgText, /<g id="cut"[^>]+stroke="#ff0000"/);
  assert.match(svgText, /<g id="score"[^>]+stroke="#0000ff"/);
  assert(svgText.includes(`d="${await material.getAttribute('d')}"`));
  assert(svgText.includes(`d="${await score.getAttribute('d')}"`));
  const projectText = await downloadText(page, button('Save project'), 'ornament.ornament.json');
  const save = JSON.parse(projectText);
  assert.equal(save.version, 3);
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), recoveryKey)).toBe(JSON.stringify(save));
  await page.reload();
  await expect(stack).toHaveText(['ring', 'line', 'Mark', 'Stock']);
  await expectConnected();
  await fileAction(page, button('Open'), 'saved.ornament.json', projectText, 'application/json');
  await expect(notice).toHaveText('Project opened.');
  assert.deepEqual(JSON.parse(await downloadText(page, button('Save project'), 'ornament.ornament.json')), save);

  console.log('Checking bridge repairs, 3D orbit, and gravitational orientation');
  await button('New').click();
  await add('Circle', 'Frame', 120);
  await select('Mode').selectOption('outlined');
  await add('Circle', 'Island', 28);
  await openControls('Connections');
  const connections = page.locator('details.project-controls').filter({ has: page.locator('summary').filter({ hasText: 'Connections' }) });
  await expect(connections.locator('.connection-status')).toHaveText('2 pieces');
  await expect(connections.locator('.pair').getByRole('button')).toHaveText(['Suggest bridges', 'Draw bridge']);
  await expect(connections.locator('.field, .hint')).toHaveCount(0);
  await expectDisconnected();
  await button('Export options').click();
  await expect(exportSvg).toBeDisabled();
  await button('Go to Connections').click();
  await expect(tab('Design')).toHaveAttribute('aria-selected', 'true');
  await expect(connections.locator('summary')).toBeFocused();
  const disconnectedPiece = connections.getByRole('button', { name: /^Disconnected piece 1/ });
  await expect(disconnectedPiece).toHaveAttribute('aria-pressed', 'true');
  await disconnectedPiece.click();
  await expect(preview.locator('.connection-issue-path.selected')).toHaveCount(0);
  await disconnectedPiece.click();
  await expect(preview.locator('.connection-issue-path.selected')).toBeVisible();
  await expect(preview.locator('.scale-handle')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/cutcharm-connection-issue.png' });
  await button('Draw bridge').click();
  await expect(tab('Design')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.stage-footer')).toContainText('Choose the first bridge endpoint');
  await button('Cancel bridge').click();
  await button('Suggest bridges').click();
  const accept = page.getByRole('button', { name: /^Accept \d+$/ });
  await expect(accept).toBeVisible();
  await button('Discard').click();
  await expect(accept).toHaveCount(0);
  await button('Suggest bridges').click();
  await accept.click();
  await expectConnected();
  await expect(connections.locator('.connection-status')).toHaveText('Connected');
  await expect(connections.getByRole('button')).toHaveText(['Suggest bridges', 'Draw bridge']);

  const bridgeHits = preview.locator('.bridge-hit');
  const clickBridge = async () => {
    const position = await bridgeHits.first().evaluate(path => {
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
      return { x: point.x, y: point.y };
    });
    await page.mouse.click(position.x, position.y);
    await expect(page.getByRole('heading', { name: 'Bridge 1', exact: true })).toBeVisible();
  };
  await clickBridge();
  await expect(preview.locator('.bridge-line.selected')).toHaveCount(1);
  await page.keyboard.press('Delete');
  await expect(bridgeHits).toHaveCount(0);
  await expectDisconnected();
  await button('Undo').click();
  await expectConnected();
  await page.locator('.layer-name').filter({ hasText: 'Island' }).click();
  await field('X (mm)').fill('35');
  await expect(notice).toHaveText('Removed a detached bridge.');
  await expect(bridgeHits).toHaveCount(0);
  await expectDisconnected();
  await button('Undo').click();
  await expect(bridgeHits).toHaveCount(1);
  await expectConnected();
  await clickBridge();
  await button('Delete bridge').click();
  await expect(bridgeHits).toHaveCount(0);
  await ready();
  await button('Draw bridge').click();
  const start = await screenPoint(preview, 0, 0);
  const end = await screenPoint(preview, 58, 0);
  await page.mouse.click(start.x, start.y);
  await page.mouse.click(end.x, end.y);
  await expectConnected();
  await clickBridge();
  const bridgeWidth = field('Width (mm)');
  await expect(bridgeWidth).toHaveValue('2');
  const withDefaultBridge = await material.getAttribute('d');
  await bridgeWidth.fill('3');
  await bridgeWidth.press('Tab');
  await expect(material).not.toHaveAttribute('d', withDefaultBridge);
  await expectConnected();
  const bridgeEnds = preview.locator('.bridge-endpoint-handle');
  await expect(bridgeEnds).toHaveCount(2);
  const bridgeEnd = endpoint => preview.locator(`.bridge-endpoint-handle[data-endpoint="${endpoint}"]`);
  const endpointPosition = endpoint => bridgeEnd(endpoint).evaluate(handle => {
    const point = new DOMPoint(handle.cx.baseVal.value, handle.cy.baseVal.value).matrixTransform(handle.getScreenCTM());
    return { x: point.x, y: point.y };
  });
  const originalEndX = await field('End X').inputValue();
  const originalEndY = await field('End Y').inputValue();
  await dragTo(await endpointPosition('a'), await screenPoint(preview, 5, -3));
  await expect.poll(async () => Math.abs(Number(await field('Start X').inputValue()) - 5)).toBeLessThan(.4);
  await expect.poll(async () => Math.abs(Number(await field('Start Y').inputValue()) + 3)).toBeLessThan(.4);
  await expect(field('End X')).toHaveValue(originalEndX);
  await expect(field('End Y')).toHaveValue(originalEndY);
  const movedStartX = await field('Start X').inputValue();
  await dragTo(await endpointPosition('b'), await screenPoint(preview, 58, 7));
  await expect.poll(async () => Math.abs(Number(await field('End Y').inputValue()) - 7)).toBeLessThan(.4);
  await expectConnected();
  await button('Undo').click();
  await expect(field('End Y')).toHaveValue(originalEndY);
  await expect(field('Start X')).toHaveValue(movedStartX);
  await expectConnected();

  const heldStart = await endpointPosition('a');
  const loose = await screenPoint(preview, 30, -12);
  await page.mouse.move(heldStart.x, heldStart.y);
  await page.mouse.down();
  await page.mouse.move(loose.x, loose.y, { steps: 6 });
  await expectDisconnected();
  await ready();
  await expect(bridgeEnds).toHaveCount(2);
  await page.mouse.up();
  await expect(notice).toHaveText('Removed a detached bridge.');
  await expect(bridgeHits).toHaveCount(0);
  await button('Undo').click();
  await expectConnected();
  await expect(notice).toBeHidden();
  await clickBridge();
  await expect(field('Start X')).toHaveValue(movedStartX);
  await page.screenshot({ path: 'test-results/ornament-bridge-edit.png' });

  console.log('Checking anchored wheel zoom and panning in both 2D views');
  const viewBox = async () => (await preview.getAttribute('viewBox')).split(' ').map(Number);
  await button('Fit').click();
  const initialView = await viewBox();
  const anchor = await screenPoint(preview, 25, 12);
  await page.mouse.move(anchor.x, anchor.y);
  await page.mouse.wheel(0, -240);
  await expect.poll(async () => (await viewBox())[2]).toBeLessThan(initialView[2]);
  const anchored = await screenPoint(preview, 25, 12);
  assert(Math.hypot(anchor.x - anchored.x, anchor.y - anchored.y) < 1);
  await preview.focus();
  await page.keyboard.down('Space');
  await dragTo(anchor, { x: anchor.x + 50, y: anchor.y + 25 });
  await page.keyboard.up('Space');
  const panned = await screenPoint(preview, 25, 12);
  assert(Math.abs(panned.x - anchored.x - 50) < 1 && Math.abs(panned.y - anchored.y - 25) < 1);
  await expect(bridgeHits).toHaveCount(1);
  await button('Pan').click();
  await dragTo(anchor, { x: anchor.x - 25, y: anchor.y });
  assert(Math.abs((await screenPoint(preview, 25, 12)).x - panned.x + 25) < 1);
  await button('Pan').click();
  await button('Fit').click();
  const beforeBlankPan = await viewBox();
  const blank = await preview.evaluate(svg => {
    const box = svg.getBoundingClientRect();
    const positions = [[.1, .1], [.9, .1], [.1, .9], [.9, .9]];
    for (const [horizontal, vertical] of positions) {
      const x = box.left + horizontal * box.width, y = box.top + vertical * box.height;
      const hit = document.elementFromPoint(x, y);
      if (hit === svg || hit?.matches('.canvas-grid')) return { x, y };
    }
  });
  assert(blank, 'Expected empty canvas space outside the shapes');
  await dragTo(blank, { x: blank.x + 27, y: blank.y + 16 });
  assert((await viewBox())[0] < beforeBlankPan[0] && (await viewBox())[1] < beforeBlankPan[1]);
  const designCamera = await viewBox();
  await tab('Cut layout').click();
  const cutStart = await viewBox();
  const unchangedCut = await material.getAttribute('d');
  await page.mouse.move(anchor.x, anchor.y);
  await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await viewBox())[2]).toBeLessThan(cutStart[2]);
  const cutZoom = await viewBox();
  await dragTo(anchor, { x: anchor.x + 36, y: anchor.y - 28 });
  assert((await viewBox())[0] < cutZoom[0] && (await viewBox())[1] > cutZoom[1]);
  await expect(material).toHaveAttribute('d', unchangedCut);
  await expect(bridgeHits).toHaveCount(0);
  await button('Fit').click();
  assert.deepEqual(await viewBox(), cutStart);
  await tab('Design').click();
  assert.deepEqual(await viewBox(), designCamera);

  await button('New').click();
  const circlePicker = await openShapePicker(page);
  await expect(circlePicker.getByRole('button', { name: 'Ellipse', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(circlePicker).toBeHidden();
  const uniformScaling = page.getByRole('checkbox', { name: 'Uniform scaling' });
  const width = field('Width (mm)'), height = field('Height (mm)');
  const resizeBy = async (dx, dy) => {
    const handle = await preview.locator('.scale-handle').boundingBox();
    const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
    const from = await screenPoint(preview, 0, 0), to = await screenPoint(preview, dx, dy);
    await dragTo(start, { x: start.x + to.x - from.x, y: start.y + to.y - from.y });
  };
  const dimensions = async (w, h) => {
    assert(Math.abs(Number(await width.inputValue()) - w) < .4, `Expected width near ${w} mm`);
    assert(Math.abs(Number(await height.inputValue()) - h) < .4, `Expected height near ${h} mm`);
  };
  await add('Circle', 'Circle to ellipse', 80);
  await expect(uniformScaling).not.toBeChecked();
  await uniformScaling.check();
  await expect(height).toHaveValue('80');
  await height.fill('100');
  await expect(width).toHaveValue('100');
  await uniformScaling.uncheck();
  await width.fill('120');
  await expect(height).toHaveValue('100');
  await button('Fit').click();
  await resizeBy(10, 0);
  await dimensions(140, 100);
  await uniformScaling.check();
  await resizeBy(-7, -5);
  await dimensions(126, 90);

  await button('New').click();
  await add('Rectangle', 'Rotated rectangle', 80);
  await expect(uniformScaling).not.toBeChecked();
  await field('Rotation (°)').fill('90');
  await uniformScaling.uncheck();
  await button('Fit').click();
  await resizeBy(-10, 0);
  await dimensions(80, 72);
  await page.reload();
  await expect(uniformScaling).not.toBeChecked();
  await dimensions(80, 72);

  await button('New').click();
  await add('Circle', 'Wide ellipse', 140);
  await uniformScaling.uncheck();
  await height.fill('70');
  await ready();
  await openControls('Mounting');
  await expect(select('Loop placement')).toHaveValue('auto');
  await button('Fit').click();
  await button('3D preview').click();
  const front = await canvas.screenshot();
  const upright = await checkWoodPixels(page, front);
  assert(upright.width > upright.height * 1.5, 'The automatically balanced ellipse must hang horizontally');
  assert(front.equals(await canvas.screenshot()), 'Reduced motion keeps the 3D preview static');
  const box = await canvas.boundingBox();
  await dragTo({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: box.x + box.width / 2 + 40, y: box.y + box.height / 2 - 25 });
  const orbit = await canvas.screenshot();
  assert(!front.equals(orbit), 'Dragging must orbit the model');
  await canvas.hover();
  await page.mouse.wheel(0, -120);
  assert(!orbit.equals(await canvas.screenshot()), 'Scrolling must zoom the model');
  await expect(tab('Design')).toHaveAttribute('aria-selected', 'true');
  await expect(select('Loop placement')).toBeVisible();
  await select('Loop placement').selectOption('manual');
  await ready();
  await expect(page.getByRole('slider', { name: 'Position around outline' })).toHaveCount(0);
  const marker = preview.locator('.loop-marker');
  const handle = await preview.locator('.loop-handle').boundingBox();
  await dragTo({ x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, await screenPoint(preview, 72, 0));
  assert(Math.abs(Number(await marker.getAttribute('cx')) - 71) < .1);
  assert(Math.abs(Number(await marker.getAttribute('cy'))) < .1);
  await page.screenshot({ path: 'test-results/ornament-loop-placement.png' });
  await button('3D preview').click();
  const tilt = await checkWoodPixels(page, await canvas.screenshot());
  assert(tilt.height > tilt.width * 1.5, 'A side-mounted ellipse must hang vertically');
  await page.screenshot({ path: 'test-results/ornament-hanging.png' });

  const noWebGL = await browser.newPage({ locale: 'en-US' });
  await noWebGL.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.startsWith('webgl') ? null : getContext.call(this, type, ...args);
    };
  });
  await noWebGL.goto(new URL(route, origin).href);
  await noWebGL.getByRole('button', { name: '3D preview', exact: true }).click();
  await expect(noWebGL.getByText('3D preview needs WebGL.')).toBeVisible();
  await expect(noWebGL.getByRole('img', { name: 'Ornament design preview' })).toBeVisible();
  const modelFixture = animatedGLB();
  await importAsset(noWebGL, 'Vector from 3D model', 'fixture.glb', modelFixture, 'model/gltf-binary');
  await expect(noWebGL.getByRole('dialog', { name: 'Select 3D model' }).getByRole('status')).toHaveText('Model import needs WebGL. You can still import a bitmap.');
  await noWebGL.close();

  console.log('Checking bitmap import, edge preview, editable tones, undo and SVG export');
  const pixels = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const ctx = canvas.getContext('2d');
    for (let y = 0; y < 96; y += 8) for (let x = 0; x < 96; x += 8) {
      ctx.fillStyle = (x / 8 + y / 8) % 2 ? '#ccc' : '#fff';
      ctx.fillRect(x, y, 8, 8);
    }
    ctx.fillStyle = '#171717';
    ctx.fillRect(20, 12, 56, 72);
    ctx.fillStyle = '#eeeeee';
    ctx.fillRect(25, 17, 46, 62);
    ctx.fillStyle = '#737373';
    ctx.fillRect(34, 30, 28, 33);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await button('New').click();
  await openControls('Mounting');
  await field('Mount type').selectOption('none');
  await importAsset(page, 'Bitmap (PNG, JPG)', 'checker.png', Buffer.from(pixels, 'base64'), 'image/png');
  const bitmap = page.getByRole('dialog', { name: 'Add shape', exact: true });
  await expect(bitmap.getByText('Detected border colors.')).toBeVisible();
  await expect(bitmap.getByRole('button', { name: 'Add 2 layers' })).toBeEnabled();
  await bitmap.getByLabel('Size (mm)', { exact: true }).fill('96');
  await bitmap.getByRole('combobox', { name: 'Details' }).selectOption('edges');
  await expect(bitmap.locator('.bitmap-edges')).toHaveAttribute('d', /^M/);
  await expect(bitmap.getByRole('button', { name: 'Add 2 layers' })).toBeEnabled();
  await bitmap.getByRole('combobox', { name: 'Details' }).selectOption('tones');
  await bitmap.getByRole('checkbox', { name: /^Tone 2/ }).check();
  await bitmap.getByRole('button', { name: 'Add 3 layers' }).click();
  await expect(bitmap).toHaveCount(0);
  await expect(stack).toHaveText(['checker tone 2', 'checker tone 1', 'checker silhouette']);
  await expectConnected();
  await expect(scoreFill).toHaveAttribute('d', /^M/);
  await page.locator('.layer-name').filter({ hasText: 'checker tone 2' }).click();
  await expect(select('Mode')).toHaveValue('scoring');
  await expect(select('Score pattern')).toHaveValue('solid');
  const bitmapSvg = await downloadSvg();
  assert(bitmapSvg.includes('height="96mm"') && bitmapSvg.includes('id="score-fill"'));
  const bitmapProject = JSON.parse(await downloadText(page, button('Save project'), 'ornament.ornament.json'));
  assert(bitmapProject.woods[0].layers.every(layer => layer.svgViewBox?.h === 72));
  assert.deepEqual(bitmapProject.woods[0].layers.map(layer => layer.size), [96, 96, 96]);
  await button('Undo').click();
  await expect(stack).toHaveCount(0);
  await button('Redo').click();
  await expect(stack).toHaveCount(3);

  await importAsset(page, 'Bitmap (PNG, JPG)', 'invalid.png', '<svg/>', 'image/png');
  await expect(bitmap.getByRole('status')).toHaveText('Choose a PNG, JPEG or WebP image.');
  await expect(bitmap.getByRole('button', { name: /^Add / })).toBeDisabled();
  await bitmap.getByRole('button', { name: 'Cancel' }).click();

  console.log('Checking the shared sample library and separate add and edit flows');
  await button('New').click();
  await expect(editModel).toHaveCount(0);
  const sampleRequests = [];
  const sampleRequest = request => {
    const pathname = new URL(request.url()).pathname;
    if (/^\/sample-models\/.*\.glb$/.test(pathname)) sampleRequests.push(pathname);
  };
  page.on('request', sampleRequest);
  await expect(button('Select 3D model')).toHaveCount(0);
  await pickShape(page, 'Vector from 3D model');
  const samplePicker = page.getByRole('dialog', { name: 'Select 3D model', exact: true });
  const fileTab = samplePicker.getByRole('tab', { name: 'File', exact: true });
  const samplesTab = samplePicker.getByRole('tab', { name: 'Samples', exact: true });
  const proceduralTab = samplePicker.getByRole('tab', { name: 'Procedural', exact: true });
  const pickerSize = await samplePicker.boundingBox();
  const emptyModel = samplePicker.locator('.model-picker-3d .bitmap-sheet');
  await expect(emptyModel).toBeVisible();
  const previewSize = await emptyModel.boundingBox();
  await fileTab.press('ArrowRight');
  await expect(samplesTab).toBeFocused();
  await samplesTab.press('ArrowRight');
  await expect(proceduralTab).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => samplePicker.locator('img').evaluateAll(images =>
    images.length === 9 && images.every(image => image.complete && image.naturalWidth))).toBe(true);
  assert.deepEqual(await samplePicker.boundingBox(), pickerSize);
  assert.deepEqual(await emptyModel.boundingBox(), previewSize);
  await samplesTab.click();
  const modelStrip = samplePicker.locator('.model-sample-list');
  await samplePicker.getByRole('button', { name: 'More models', exact: true }).click();
  await expect.poll(() => modelStrip.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  await samplePicker.getByRole('button', { name: 'Previous models', exact: true }).click();
  const oscarThumbnail = samplePicker.getByRole('button', { name: 'Oscar statue', exact: true }).locator('img');
  await expect(oscarThumbnail).toBeVisible();
  await expect.poll(() => samplePicker.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth))).toBe(true);
  const cornerAlpha = await oscarThumbnail.evaluate(image => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, 1, 1).data[3];
  });
  assert.equal(cornerAlpha, 0, 'Sample thumbnails should blend with the gallery background');
  assert.deepEqual(sampleRequests, []);
  await page.screenshot({ path: 'test-results/cutcharm-sample-models.png' });
  await samplePicker.getByRole('button', { name: 'Rose', exact: true }).click();
  const sampleImport = page.getByRole('dialog', { name: 'Select 3D model', exact: true });
  await sampleImport.getByRole('button', { name: 'Vectorize', exact: true }).click();
  assert.deepEqual(await sampleImport.boundingBox(), pickerSize);
  await expect(sampleImport.getByRole('img', { name: 'Traced paths' })).toBeVisible({ timeout: 15_000 });
  assert.deepEqual(sampleRequests, ['/sample-models/rose-v2.glb']);
  await sampleImport.getByRole('combobox', { name: 'Details', exact: true }).selectOption('none');
  await sampleImport.getByRole('button', { name: 'Add layer', exact: true }).click();
  await expect(stack).toContainText('Rose silhouette');
  const roseId = await stack.first().locator('xpath=ancestor::li[@data-layer-id]').getAttribute('data-layer-id');
  await editModel.click();
  await expect(samplePicker.getByRole('button', { name: 'Rose', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await samplePicker.getByRole('button', { name: 'Vectorize', exact: true }).click();
  await expect(samplePicker.getByRole('combobox', { name: 'Details' })).toHaveValue('none');
  await samplePicker.getByRole('spinbutton', { name: 'Size (mm)' }).fill('85');
  await samplePicker.getByRole('button', { name: 'Back to model' }).click();
  await samplePicker.getByRole('button', { name: 'Vectorize', exact: true }).click();
  await expect(samplePicker.getByRole('spinbutton', { name: 'Size (mm)' })).toHaveValue('85');
  await samplePicker.getByRole('button', { name: 'Update traced layers' }).click();
  await expect(stack).toHaveCount(1);
  const editedRose = JSON.parse(await downloadText(page, button('Save project'), 'ornament.ornament.json'));
  assert.equal(editedRose.woods[0].layers[0].id, roseId);
  assert.equal(editedRose.woods[0].layers[0].size, 85);
  await pickShape(page, 'Vector from 3D model');
  await expect(samplePicker.getByRole('tab', { name: 'File', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(samplePicker.getByRole('button', { name: 'Vectorize', exact: true })).toBeDisabled();
  await samplePicker.getByRole('tab', { name: 'Procedural', exact: true }).click();
  await samplePicker.getByRole('button', { name: 'Torus', exact: true }).click();
  await samplePicker.getByRole('slider', { name: 'Tube thickness' }).press('ArrowRight');
  await samplePicker.getByRole('button', { name: 'Vectorize', exact: true }).click();
  await expect(samplePicker.getByRole('checkbox', { name: 'Update the existing traced layers' })).toHaveCount(0);
  await samplePicker.getByRole('combobox', { name: 'Details', exact: true }).selectOption('none');
  await samplePicker.getByRole('button', { name: 'Add layer', exact: true }).click();
  await expect(stack).toHaveCount(2);
  const savedModels = await downloadText(page, button('Save project'), 'ornament.ornament.json');
  assert.deepEqual(JSON.parse(savedModels).woods[0].layers[0], editedRose.woods[0].layers[0]);
  await fileAction(page, button('Open'), 'models.ornament.json', savedModels, 'application/json');
  await expect(stack).toHaveCount(2);
  await editModel.click();
  await expect(samplePicker.getByRole('slider', { name: 'Tube thickness' })).toHaveValue('0.14');
  await samplePicker.getByRole('button', { name: 'Cancel', exact: true }).click();
  page.off('request', sampleRequest);

  console.log('Checking animated GLB import, pose scrubbing, orbit, and editable layers');
  await button('New').click();
  await field('Mount type').selectOption('none');
  await importAsset(page, 'Vector from 3D model', 'fixture.glb', modelFixture, 'model/gltf-binary');
  const glb = page.getByRole('dialog', { name: 'Select 3D model' });
  const animation = glb.getByRole('combobox', { name: 'Animation' });
  const modelPath = glb.locator('.bitmap-silhouette');
  const vectorize = glb.getByRole('button', { name: 'Vectorize', exact: true });
  await vectorize.click();
  const addModel = glb.getByRole('button', { name: 'Add 2 layers' });
  await expect(addModel).toBeEnabled();
  await expect(animation).toHaveValue('-1');
  const rest = await modelPath.getAttribute('d');
  await animation.selectOption({ label: 'Turn' });
  const poseTime = glb.getByRole('slider', { name: 'Pose time' });
  await poseTime.press('End');
  await expect(poseTime).toHaveValue('1');
  await expect(modelPath).not.toHaveAttribute('d', rest);
  await expect(addModel).toBeEnabled();
  const pose = await modelPath.getAttribute('d');
  const modelBox = await glb.locator('canvas').boundingBox();
  await dragTo({ x: modelBox.x + modelBox.width / 2, y: modelBox.y + modelBox.height / 2 },
    { x: modelBox.x + modelBox.width / 2 + 32, y: modelBox.y + modelBox.height / 2 - 15 });
  await expect(modelPath).not.toHaveAttribute('d', pose);
  await expect(addModel).toBeEnabled();
  await addModel.click();
  await expect(stack).toHaveText(['fixture tone 1', 'fixture silhouette']);
  await expectConnected();
  const modelSvg = await downloadSvg();
  assert(modelSvg.includes('id="cut"') && modelSvg.includes('id="score-fill"'));
  await stack.filter({ hasText: 'fixture tone 1' }).click();
  await editModel.click();
  await expect(poseTime).toHaveValue('1');
  await glb.getByRole('button', { name: 'Cancel', exact: true }).click();
  await button('Undo').click();
  await expect(stack).toHaveCount(0);

  await importAsset(page, 'Vector from 3D model', 'invalid.glb', 'invalid', 'model/gltf-binary');
  await expect(glb.getByRole('status')).toHaveText('Choose a valid GLB 2.0 model.');
  await glb.getByRole('button', { name: 'Cancel' }).click();

  console.log('Checking geometry smoothing on a skinned model and the traced silhouette');
  await importAsset(page, 'Vector from 3D model', 'curved.glb', animatedGLB(true), 'model/gltf-binary');
  await vectorize.click();
  await glb.getByRole('combobox', { name: 'Details' }).selectOption('none');
  const addSmoothed = glb.getByRole('button', { name: 'Add layer', exact: true });
  const smooth = glb.getByRole('checkbox', { name: 'Smooth geometry' });
  await expect(addSmoothed).toBeEnabled();
  const originalSilhouette = await modelPath.getAttribute('d');
  await expect(smooth).not.toBeChecked();
  await smooth.check();
  const strength = glb.getByRole('slider', { name: 'Smoothing strength' });
  await expect(glb.getByRole('combobox', { name: 'Subdivision' })).toHaveValue('4');
  await expect(modelPath).not.toHaveAttribute('d', originalSilhouette);
  await strength.press('Home');
  await expect(modelPath).toHaveAttribute('d', originalSilhouette);
  await strength.press('End');
  await expect(modelPath).not.toHaveAttribute('d', originalSilhouette);
  await animation.selectOption({ label: 'Turn' });
  await expect(addSmoothed).toBeEnabled();
  const originalPose = await modelPath.getAttribute('d');
  await poseTime.press('End');
  await expect(modelPath).not.toHaveAttribute('d', originalPose);
  await expect(addSmoothed).toBeEnabled();
  await expect(smooth).toBeChecked();
  await addSmoothed.click();
  await expect(stack).toHaveText(['curved silhouette']);
  await button('Undo').click();
  await expect(stack).toHaveCount(0);

  console.log('Checking binary and ASCII STL and OBJ import');
  const vertices = [[-2, -1, 0], [1, -1, 0], [0, 2, 1]];
  const binarySTL = Buffer.alloc(84 + 50);
  binarySTL.writeUInt32LE(1, 80);
  vertices.flat().forEach((value, i) => binarySTL.writeFloatLE(value, 96 + 4 * i));
  const asciiSTL = [
    'solid sample', 'facet normal 0 0 1', 'outer loop',
    ...vertices.map(vertex => 'vertex ' + vertex.join(' ')),
    'endloop', 'endfacet', 'endsolid sample',
  ].join('\n');
  const obj = [
    'mtllib ignored.mtl', 'o sample',
    ...vertices.map(vertex => 'v ' + vertex.join(' ')),
    'usemtl Example', 'f -3 -2 -1',
  ].join('\r\n');
  const meshInputs = [
    ['binary.STL', binarySTL, 'model/stl'],
    ['ascii.stl', asciiSTL, 'model/stl'],
    ['sample.obj', obj, 'model/obj'],
  ];
  for (const [fileName, source, mimeType] of meshInputs) {
    await importAsset(page, 'Vector from 3D model', fileName, source, mimeType);
    await expect(glb.getByRole('combobox', { name: 'Animation' })).toHaveCount(0);
    await vectorize.click();
    await glb.getByRole('combobox', { name: 'Details' }).selectOption('none');
    const addSilhouette = glb.getByRole('button', { name: 'Add layer', exact: true });
    await expect(addSilhouette).toBeEnabled();
    const before = await modelPath.getAttribute('d');
    await glb.getByLabel('Model preview. Use the arrow keys to rotate.', { exact: true }).press('ArrowRight');
    await expect(modelPath).not.toHaveAttribute('d', before);
    await addSilhouette.click();
    await expect(stack).toHaveText([fileName.split('.')[0] + ' silhouette']);
    await expectConnected();
    await button('Undo').click();
    await expect(stack).toHaveCount(0);
  }
  const corruptSTL = Buffer.from(binarySTL);
  corruptSTL.writeUInt32LE(0xffffffff, 80);
  await importAsset(page, 'Vector from 3D model', 'invalid.stl', corruptSTL, 'model/stl');
  await expect(glb.getByRole('status')).toHaveText('Choose a valid STL mesh.');
  await expect(vectorize).toBeDisabled();
  await glb.getByRole('button', { name: 'Cancel' }).click();

  console.log('Checking OBJ materials, texture attachment, and local file resolution');
  const texturedOBJ = [
    'mtllib materials/Fixture colors.mtl',
    'v -3 -2 0', 'v 0 -2 0', 'v 0 2 0', 'v -3 2 0', 'v 3 -2 .7', 'v 3 2 .7',
    'vt 0 0', 'vt 1 0', 'vt 1 1', 'vt 0 1',
    'usemtl Grain', 'f 1/1 2/2 3/3 4/4',
    'usemtl Paint', 'f 2/1 5/2 6/3 3/4',
  ].join('\n');
  const mtl = { name: 'Fixture colors.mtl', mimeType: 'text/plain', buffer: Buffer.from([
    'newmtl Grain', 'Kd 0.9 0.9 0.9', 'map_Kd https://textures.invalid/Grain%20map.png',
    'newmtl Paint', 'Kd 0.85 0.18 0.1',
  ].join('\n')) };
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 32, 32);
    context.fillStyle = '#111';
    context.fillRect(0, 0, 16, 16);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const texture = { name: 'Grain map.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
  const objFile = { name: 'textured.obj', mimeType: 'model/obj', buffer: Buffer.from(texturedOBJ) };
  let externalTextureRequests = 0;
  await page.route('https://textures.invalid/**', route => {
    externalTextureRequests++;
    return route.abort();
  });
  const addSurfaceFiles = async (control, files) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), control.click()]);
    assert(chooser.isMultiple());
    await chooser.setFiles(files);
  };
  await importAsset(page, 'Vector from 3D model', objFile.name, objFile.buffer, objFile.mimeType);
  await vectorize.click();
  const modelTone = glb.locator('.bitmap-tone');
  const modelCanvas = glb.locator('.model-sheet canvas');
  const attachFiles = glb.getByRole('button', { name: 'Add MTL or textures…', exact: true });
  const missingFiles = glb.getByText(/^Missing or unreadable files:/);
  await expect(missingFiles).toHaveText('Missing or unreadable files: Fixture colors.mtl');
  await expect(addModel).toBeEnabled();
  const plain = await modelCanvas.screenshot();
  await addSurfaceFiles(attachFiles, [mtl]);
  await expect(missingFiles).toHaveText('Missing or unreadable files: Grain map.png');
  await expect(addModel).toBeEnabled();
  const painted = await modelCanvas.screenshot();
  assert(!painted.equals(plain), 'MTL diffuse colors must change the preview');
  const paintedTone = await modelTone.getAttribute('d');
  await addSurfaceFiles(attachFiles, [texture]);
  await expect(addModel).toBeEnabled();
  await expect(missingFiles).toHaveCount(0);
  await expect(modelTone).not.toHaveAttribute('d', paintedTone);
  const textured = await modelCanvas.screenshot();
  assert(!textured.equals(painted), 'The PNG must change the rendered texture');
  await glb.getByRole('button', { name: 'Cancel' }).click();

  await pickShape(page, 'Vector from 3D model');
  await addSurfaceFiles(glb.getByRole('button', { name: 'Choose model files…', exact: true }), [texture, mtl, objFile]);
  await vectorize.click();
  await expect(addModel).toBeEnabled();
  await expect(missingFiles).toHaveCount(0);
  assert(textured.equals(await modelCanvas.screenshot()), 'Batch and incremental import must render the same materials');
  await addModel.click();
  await expect(stack).toHaveText(['textured tone 1', 'textured silhouette']);
  await expectConnected();
  assert.equal(externalTextureRequests, 0, 'Texture references must resolve through selected local files');
  await page.unroute('https://textures.invalid/**');

  console.log('Checking the two-level Layers list, stacked 3D preview, and combined SVG layout');
  await button('New').click();
  await openControls('Mounting');
  await field('Mount type').selectOption('none');
  await stockRow.click();
  await field('Name').fill('Maple');
  await field('Stock thickness (mm)').fill('4');
  await add('Circle', 'Backing disc', 110);
  await add('Star', 'Front star', 68);
  await button('Add material').click();
  await field('Name').fill('Walnut');
  await field('Stock thickness (mm)').fill('6');
  await field('Material color').fill('#7d4931');
  const woodNames = page.locator('.wood-name strong');
  const woodRow = name => page.locator('[data-wood-row]').filter({ hasText: name });
  const gripFor = name => button(`Reorder ${name}`).boundingBox();
  await expect(woodNames).toHaveText(['Walnut', 'Maple']);
  const starGrip = await gripFor('Front star');
  const walnutRow = await woodRow('Walnut').boundingBox();
  await dragTo({ x: starGrip.x + starGrip.width / 2, y: starGrip.y + starGrip.height / 2 },
    { x: walnutRow.x + walnutRow.width / 2, y: walnutRow.y + walnutRow.height / 2 });
  await expect(page.getByRole('list', { name: 'Shapes in Walnut' })).toContainText('Front star');
  await expect(page.getByRole('list', { name: 'Shapes in Maple' })).toHaveText(/Backing disc/);
  await expect(material.last()).toHaveAttribute('fill', '#7d4931');
  await expectConnected();
  await page.screenshot({ path: 'test-results/ornament-woods-design.png' });

  const walnutGrip = await gripFor('Walnut');
  const mapleRow = await woodRow('Maple').boundingBox();
  await dragTo({ x: walnutGrip.x + walnutGrip.width / 2, y: walnutGrip.y + walnutGrip.height / 2 },
    { x: mapleRow.x + mapleRow.width / 2, y: mapleRow.y + mapleRow.height * .75 });
  await expect(woodNames).toHaveText(['Maple', 'Walnut']);
  await expect(material.last()).toHaveAttribute('fill', '#d6ad70');
  await button('Undo').click();
  await expect(woodNames).toHaveText(['Walnut', 'Maple']);
  await expect(material.last()).toHaveAttribute('fill', '#7d4931');
  await ready();

  await button('Reorder Walnut').press('ArrowDown');
  await expect(woodNames).toHaveText(['Maple', 'Walnut']);
  await button('Reorder Walnut').press('ArrowUp');
  await expect(woodNames).toHaveText(['Walnut', 'Maple']);
  await ready();

  await button('3D preview').click();
  const stacked = await canvas.screenshot();
  await checkWoodPixels(page, stacked);
  await page.screenshot({ path: 'test-results/ornament-woods-3d.png' });
  await field('Show Walnut').uncheck();
  await ready();
  assert(!stacked.equals(await canvas.screenshot()), 'The front wood must render as a separate slab');
  await field('Show Walnut').check();
  await ready();

  await tab('Cut layout').click();
  await expect(material).toHaveCount(2);
  await expect(preview.locator('.cut-layout-label title')).toHaveText(['Maple', 'Walnut']);
  const boxes = await material.evaluateAll(paths => paths.map(path => {
    const { x, y, width, height } = path.getBBox();
    return { x, y, width, height };
  }));
  assert(Math.abs(boxes[1].x - (boxes[0].x + boxes[0].width) - 10) < .01);
  assert(Math.abs(boxes[1].y - boxes[0].y) < .01);
  const stackSvg = await downloadSvg();
  assert.match(stackSvg, /id="material-1-maple"[^>]+inkscape:label="Maple"/);
  assert.match(stackSvg, /id="material-2-walnut"[^>]+inkscape:label="Walnut"/);
  for (const path of await material.evaluateAll(nodes => nodes.map(node => node.getAttribute('d')))) {
    assert(stackSvg.includes(`d="${path}"`), 'Export must match the cut preview path coordinates');
  }
  assert(!stackSvg.includes('id="layout-guides"'));
  await field('Include layout guides in SVG').check();
  const annotatedSvg = await downloadSvg();
  assert(annotatedSvg.includes('id="layout-guides"'));
  const separator = await preview.locator('.cut-layout-divider').getAttribute('d');
  assert(annotatedSvg.includes(`d="${separator}"`));
  assert.equal(annotatedSvg.split('<g id="layout-guides"')[0], stackSvg.replace('</svg>', ''));
  await page.screenshot({ path: 'test-results/ornament-woods-cut-layout.png' });
  const stackedProject = JSON.parse(await downloadText(page, button('Save project'), 'ornament.ornament.json'));
  assert.deepEqual(stackedProject.woods.map(wood => [wood.name, wood.thickness, wood.layers[0].name]),
    [['Maple', 4, 'Backing disc'], ['Walnut', 6, 'Front star']]);

  console.log('Checking loop placement on the middle material layer');
  await button('New').click();
  await page.locator('.wood-name').click();
  await field('Name').fill('Back');
  await add('Circle', 'Backing', 70);
  await button('Add material').click();
  await field('Name').fill('Middle');
  await add('Circle', 'Core', 102);
  await button('Add material').click();
  await field('Name').fill('Front');
  await add('Circle', 'Face', 85);
  await openControls('Mounting');
  const loopMaterial = select('Loop material');
  await expect(loopMaterial).toHaveValue('');
  await loopMaterial.selectOption({ label: 'Middle' });
  await ready();
  await page.reload();
  await openControls('Mounting');
  await expect(loopMaterial.locator('option:checked')).toHaveText('Middle');
  await button('3D preview').click();
  await expect(canvas).toBeVisible();

  await tab('Cut layout').click();
  await expect(preview.locator('.cut-layout-label title')).toHaveText(['Back', 'Middle', 'Front']);
  const middleSvg = await downloadSvg();
  for (const [index, layer, expectedHeight] of [[0, 'back', 70], [1, 'middle', 106], [2, 'front', 85]]) {
    const height = await material.nth(index).evaluate(path => path.getBBox().height);
    assert(Math.abs(height - expectedHeight) < .01, `Unexpected outline height for ${layer}: ${height} mm`);
    assert(middleSvg.includes(`id="material-${index + 1}-${layer}-cut"`));
  }
  await tab('Design').click();
  await field('Show Middle').uncheck();
  await expect(page.getByText('The selected layer needs visible material for the loop.')).toBeVisible();
  await field('Show Middle').check();
  await expect(page.getByText('The selected layer needs visible material for the loop.')).toBeHidden();
  await woodRow('Middle').click({ button: 'right' });
  const middleMenu = page.getByRole('menu', { name: 'Actions for Middle' });
  await expect(middleMenu.getByRole('menuitem', { name: 'Duplicate shape' })).toHaveCount(0);
  await middleMenu.getByRole('menuitem', { name: 'Delete material layer' }).click();
  await expect(woodNames).toHaveText(['Front', 'Back']);
  await expect(loopMaterial).toHaveValue('');
  await button('Undo').click();
  await expect(loopMaterial.locator('option:checked')).toHaveText('Middle');

  console.log('Checking the shape picker and its material destination');
  await woodRow('Back').click({ button: 'right' });
  await page.getByRole('menu', { name: 'Actions for Back' }).getByRole('menuitem', { name: 'Add shape…' }).click();
  const backPicker = page.getByRole('dialog', { name: 'Add shape', exact: true });
  await expect(backPicker).toHaveAccessibleDescription('Add to Back');
  await expect(backPicker.getByRole('tab')).toHaveText(['File', 'Procedural', 'Text', 'Custom']);
  await backPicker.getByRole('tab', { name: 'File', exact: true }).click();
  await expect(backPicker.locator('.model-sample-list').getByRole('button')).toHaveText([
    'Bitmap (PNG, JPG)', 'Vector (SVG)', 'Vector as scoring (SVG)', 'Vector from 3D model',
  ]);
  await page.screenshot({ path: 'test-results/cutcharm-shape-picker.png' });
  await backPicker.getByRole('tab', { name: 'Text', exact: true }).click();
  await backPicker.getByRole('button', { name: 'Pacifico', exact: true }).click();
  await backPicker.getByRole('textbox', { name: 'Text', exact: true }).fill('Frohe Noël');
  await expect(backPicker.getByRole('img', { name: 'Vector preview', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/cutcharm-shape-picker-text.png' });
  await backPicker.getByRole('button', { name: 'Add shape', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Shapes in Back' })).toContainText('Frohe Noël');
  await expect(page.getByRole('list', { name: 'Shapes in Front' })).not.toContainText('Frohe Noël');

  await woodRow('Middle').click({ button: 'right' });
  await page.getByRole('menu', { name: 'Actions for Middle' }).getByRole('menuitem', { name: 'Add shape…' }).click();
  const middlePicker = page.getByRole('dialog', { name: 'Add shape', exact: true });
  await expect(middlePicker).toHaveAccessibleDescription('Add to Middle');
  await middlePicker.getByRole('tab', { name: 'File', exact: true }).click();
  await fileAction(page, middlePicker.getByRole('button', { name: 'Vector (SVG)', exact: true }), 'core.svg', ringSvg);
  await middlePicker.getByRole('button', { name: 'Add shape', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Shapes in Middle' })).toContainText('core');
  await expect(page.getByRole('list', { name: 'Shapes in Back' })).not.toContainText('core');
  await expect(editModel).toHaveCount(0);

  await woodRow('Front').click({ button: 'right' });
  await page.getByRole('menu', { name: 'Actions for Front' }).getByRole('menuitem', { name: 'Add shape…' }).click();
  const frontPicker = page.getByRole('dialog', { name: 'Add shape', exact: true });
  await expect(frontPicker).toHaveAccessibleDescription('Add to Front');
  await frontPicker.getByRole('tab', { name: 'File', exact: true }).click();
  await fileAction(page, frontPicker.getByRole('button', { name: 'Bitmap (PNG, JPG)', exact: true }),
    'front-checker.png', Buffer.from(pixels, 'base64'), 'image/png');
  await frontPicker.getByRole('button', { name: 'Add 2 layers' }).click();
  await expect(page.getByRole('list', { name: 'Shapes in Front' })).toContainText('front-checker silhouette');
  await expect(page.getByRole('list', { name: 'Shapes in Middle' })).not.toContainText('front-checker');

  await woodRow('Back').click({ button: 'right' });
  await page.getByRole('menu', { name: 'Actions for Back' }).getByRole('menuitem', { name: 'Add shape…' }).click();
  await backPicker.getByRole('tab', { name: 'File', exact: true }).click();
  await backPicker.getByRole('button', { name: 'Vector from 3D model', exact: true }).click();
  await samplePicker.getByRole('tab', { name: 'Procedural', exact: true }).click();
  await samplePicker.getByRole('button', { name: 'Torus', exact: true }).click();
  await samplePicker.getByRole('button', { name: 'Vectorize', exact: true }).click();
  await samplePicker.getByRole('button', { name: 'Add layer', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Shapes in Back' })).toContainText('Torus silhouette');
  await expect(page.getByRole('list', { name: 'Shapes in Front' })).not.toContainText('Torus silhouette');

  console.log('Checking mobile layout and touch controls');
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-US' });
  await mobile.goto(new URL(route, origin).href);
  await expect(mobile.getByRole('heading', { name: 'File & Form - CutCharm', exact: true })).toBeVisible();
  const mobileTab = name => mobile.getByRole('tab', { name, exact: true });
  await mobileTab('Cut layout').tap();
  await expect(mobile.getByRole('button', { name: 'Export SVG' })).toBeEnabled();
  await mobileTab('Design').tap();
  await mobile.screenshot({ path: 'test-results/ornament-mobile.png' });
  for (const width of [320, 390, 768, 820]) {
    await mobile.setViewportSize({ width, height: 844 });
    assert(await mobile.locator('.studio, .workspace, .viewbar, .panel-heading').evaluateAll(elements =>
      elements.every(element => element.scrollWidth <= element.clientWidth)), `Controls must fit at ${width}px`);
  }
  await mobile.setViewportSize({ width: 390, height: 844 });
  const layersToggle = mobile.getByRole('button', { name: 'Layers', exact: true });
  const propertiesToggle = mobile.getByRole('button', { name: 'Properties', exact: true });
  const propertiesSheet = mobile.getByRole('dialog', { name: 'Properties', exact: true });
  const closeProperties = propertiesSheet.getByRole('button', { name: 'Close', exact: true });
  await layersToggle.tap();
  await expect(mobile.getByRole('list', { name: 'Material layers' })).toBeHidden();
  await expect(propertiesSheet).toBeHidden();
  await propertiesToggle.tap();
  await expect(propertiesSheet.getByRole('combobox', { name: 'Fill pattern' })).toBeVisible();
  await mobile.screenshot({ path: 'test-results/cutcharm-properties-mobile.png' });
  await mobile.keyboard.press('Escape');
  await expect(propertiesSheet).toBeHidden();
  await expect(propertiesToggle).toBeFocused();
  await layersToggle.tap();
  await mobile.getByRole('button', { name: 'Actions for Circle', exact: true }).tap();
  const mobileMenu = mobile.getByRole('menu', { name: 'Actions for Circle', exact: true });
  const menuBounds = await mobileMenu.boundingBox();
  assert(menuBounds.x >= 0 && menuBounds.y >= 0 && menuBounds.x + menuBounds.width <= 390 && menuBounds.y + menuBounds.height <= 844);
  await mobile.screenshot({ path: 'test-results/cutcharm-layer-menu-mobile.png' });
  await mobileMenu.getByRole('menuitem', { name: 'Duplicate shape' }).tap();
  await expect(mobile.locator('.layer-name strong').first()).toHaveText('Circle copy');
  await mobile.getByRole('button', { name: 'Actions for Circle copy', exact: true }).tap();
  await mobile.getByRole('menuitem', { name: 'Delete shape', exact: true }).tap();
  await expect(mobile.locator('.layer-name strong')).toHaveText(['Circle']);
  await mobile.getByRole('button', { name: 'New', exact: true }).tap();
  const mobilePicker = await openShapePicker(mobile, 'tap');
  await expect(mobilePicker).toBeVisible();
  assert(await mobilePicker.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
  await mobile.screenshot({ path: 'test-results/cutcharm-shape-picker-mobile.png' });
  await mobilePicker.getByRole('button', { name: 'Christmas tree', exact: true }).tap();
  await mobilePicker.getByRole('button', { name: 'Add shape', exact: true }).tap();
  await propertiesToggle.tap();
  await mobile.getByRole('combobox', { name: 'Tree style' }).selectOption('detailed');
  await mobile.getByRole('checkbox', { name: 'Add trunk' }).check();
  await mobile.getByRole('button', { name: 'Randomize tree seed' }).tap();
  await expect(mobile.getByLabel('Tree seed', { exact: true })).not.toHaveValue('0');
  await closeProperties.tap();
  await mobile.getByRole('button', { name: 'Fit', exact: true }).tap();
  for (const handle of ['.scale-handle', '.rotate-handle']) {
    await expect.poll(() => mobile.locator(handle).evaluate(node => node.getBBox().width / (2 * Number(node.getAttribute('r'))))).toBeCloseTo(2, 1);
  }
  await mobile.screenshot({ path: 'test-results/ornament-tree-mobile.png', fullPage: true });

  await pickShape(mobile, 'Leaf', 'tap');
  await propertiesToggle.tap();
  await mobile.getByRole('combobox', { name: 'Leaf style' }).selectOption('ivy');
  await mobile.getByRole('button', { name: 'Randomize leaf seed' }).tap();
  await expect(mobile.getByLabel('Leaf seed', { exact: true })).not.toHaveValue('0');
  await closeProperties.tap();

  await pickShape(mobile, 'Star', 'tap');
  await expect(mobile.locator('.layer-name strong').first()).toHaveText('Star');
  await propertiesToggle.tap();
  await mobile.getByRole('combobox', { name: 'Mode', exact: true }).selectOption('scoring');
  await expect(mobile.getByRole('combobox', { name: 'Score pattern' })).toBeVisible();
  await closeProperties.tap();
  await importAsset(mobile, 'Bitmap (PNG, JPG)',
    'checker.png', Buffer.from(pixels, 'base64'), 'image/png');
  const mobileBitmap = mobile.getByRole('dialog', { name: 'Add shape', exact: true });
  await expect(mobileBitmap.getByRole('button', { name: 'Add 2 layers' })).toBeEnabled();
  assert(await mobileBitmap.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
  await mobileBitmap.getByRole('button', { name: 'Cancel' }).tap();
  await importAsset(mobile, 'Vector from 3D model', 'fixture.glb', modelFixture, 'model/gltf-binary');
  const mobileGLB = mobile.getByRole('dialog', { name: 'Select 3D model' });
  await mobileGLB.getByRole('combobox', { name: 'Animation' }).selectOption({ label: 'Turn' });
  await expect(mobileGLB.getByRole('slider', { name: 'Pose time' })).toBeVisible();
  await mobileGLB.getByRole('checkbox', { name: 'Smooth geometry' }).check();
  await expect(mobileGLB.getByRole('combobox', { name: 'Subdivision' })).toBeVisible();
  await mobileGLB.getByRole('button', { name: 'Vectorize', exact: true }).tap();
  await expect(mobileGLB.getByRole('button', { name: 'Add 2 layers' })).toBeEnabled();
  const mobileVector = mobileGLB.getByRole('img', { name: 'Traced paths', exact: true });
  const mobileModel = mobileGLB.locator('.model-sheet canvas');
  await expect(mobileVector).toBeVisible();
  await expect(mobileModel).toBeHidden();
  const previews = mobileGLB.getByRole('group', { name: 'Preview', exact: true });
  await previews.getByRole('button', { name: '3D preview', exact: true }).tap();
  await expect(mobileModel).toBeVisible();
  await expect(mobileVector).toBeHidden();
  await previews.getByRole('button', { name: 'Vector preview', exact: true }).tap();
  await expect(mobileVector).toBeVisible();
  assert(await mobileGLB.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
  await mobile.screenshot({ path: 'test-results/ornament-glb-mobile.png' });
  await mobileGLB.getByRole('button', { name: 'Cancel' }).tap();
  await mobile.getByRole('button', { name: 'Add material' }).tap();
  await mobileTab('Cut layout').tap();
  await expect(mobileTab('Cut layout')).toHaveAttribute('aria-selected', 'true');
  await expect(mobile.getByRole('combobox', { name: 'Cut material' })).toHaveCount(0);
  assert(await mobile.locator('.viewbar').evaluate(element => element.scrollWidth <= element.clientWidth));
  await mobile.getByRole('button', { name: 'Exit CutCharm' }).tap();
  const mobileExit = mobile.getByRole('dialog', { name: 'Leave CutCharm?' });
  await expect(mobileExit).toBeVisible();
  await mobileExit.getByRole('button', { name: 'Stay in CutCharm' }).tap();
  await expect(mobileExit).toBeHidden();
  await mobile.getByRole('button', { name: 'Exit CutCharm' }).tap();
  await mobileExit.getByRole('button', { name: 'Leave CutCharm', exact: true }).tap();
  await expect(mobile.locator(`a[href="${route}"]`)).toBeVisible();

  console.log('Checking shared preferences, German editor labels, dark previews, and fullscreen');
  const settings = mobile.getByRole('button', { name: 'Settings', exact: true });
  await settings.tap();
  await mobile.getByRole('checkbox', { name: 'Dark mode' }).check();
  await mobile.getByRole('combobox', { name: 'Language' }).selectOption('de');
  await mobile.getByRole('button', { name: 'Schließen', exact: true }).tap();
  const projectLinks = mobile.getByRole('contentinfo').getByRole('navigation', { name: 'Projektlinks' });
  await expect(projectLinks.getByRole('link', { name: 'Quellcode auf GitHub' })).toBeVisible();
  await expect(projectLinks.getByText('Gibt es Probleme?', { exact: true })).toBeVisible();
  await expect(projectLinks.getByRole('link', { name: 'Problem auf GitHub melden' })).toBeVisible();
  await mobile.getByRole('link', { name: 'CutCharm', exact: true }).tap();
  await expect(mobile.locator('html')).toHaveAttribute('lang', 'de');
  await expect(mobile.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(mobile.getByRole('button', { name: 'Exportoptionen' })).toBeVisible();
  await expect(projectLinks.getByRole('link', { name: 'Problem auf GitHub melden' })).toBeInViewport();
  await expect(mobile.getByRole('button', { name: 'Material hinzufügen' })).toBeVisible();
  await mobileTab('Schnittansicht').tap();
  await expect(mobile.getByRole('heading', { name: 'Exporteinstellungen' })).toBeVisible();
  await mobileTab('Entwurf').tap();
  await mobile.getByRole('button', { name: 'CutCharm verlassen' }).tap();
  const germanExit = mobile.getByRole('dialog', { name: 'CutCharm verlassen?' });
  await expect(germanExit).toBeVisible();
  await germanExit.getByRole('button', { name: 'In CutCharm bleiben' }).tap();
  await mobile.getByRole('button', { name: 'Form hinzufügen', exact: true }).tap();
  const germanPicker = mobile.getByRole('dialog', { name: 'Form hinzufügen' });
  await expect(germanPicker.getByRole('button', { name: 'Kreis', exact: true })).toBeVisible();
  await germanPicker.getByRole('tab', { name: 'Datei', exact: true }).tap();
  await expect(germanPicker.getByRole('tabpanel', { name: 'Datei' }).locator('.model-sample-list').getByRole('button')).toHaveText([
    'Bild (PNG, JPG)', 'Vektor (SVG)', 'Vektor als Gravur (SVG)', 'Vektor aus 3D-Modell',
  ]);
  await germanPicker.getByRole('button', { name: 'Schließen', exact: true }).tap();
  await mobile.locator('.layer-name').first().tap();
  await mobile.locator('.layer.selected[data-layer-id] .layer-menu-trigger').tap();
  await expect(mobile.getByRole('menu').getByRole('menuitem')).toHaveText(['Form duplizieren', 'Form löschen']);
  await mobile.keyboard.press('Escape');
  await mobile.getByRole('button', { name: '3D-Vorschau', exact: true }).tap();
  await expect(mobile.getByRole('button', { name: 'Zurück zur Zeichnung' })).toBeVisible();
  await expect(mobile.locator('.three-preview canvas')).toBeVisible();
  await expect(mobile.locator('.three-preview')).toHaveCSS('background-color', 'rgb(25, 45, 37)');
  await mobile.screenshot({ path: 'test-results/cutcharm-dark-mobile-de.png' });
  await mobile.reload();
  await expect(mobile.getByRole('button', { name: 'Einstellungen' })).toBeVisible();
  await expect(mobile.locator('html')).toHaveAttribute('data-theme', 'dark');
  await mobile.getByRole('button', { name: 'Einstellungen' }).tap();
  await mobile.getByRole('checkbox', { name: 'Dunkelmodus' }).uncheck();
  await mobile.getByRole('combobox', { name: 'Sprache' }).selectOption('en');
  await mobile.getByRole('button', { name: 'Close', exact: true }).tap();
  await expect(mobile.getByRole('button', { name: 'Export options' })).toBeVisible();
  await expect(mobile.locator('html')).toHaveAttribute('data-theme', 'light');
  await mobile.setViewportSize({ width: 320, height: 710 });
  assert(await mobile.getByRole('banner').evaluate(bar => bar.scrollWidth <= bar.clientWidth));
  const siteFooter = mobile.getByRole('contentinfo');
  await expect(siteFooter).toBeInViewport();
  assert(await siteFooter.evaluate(bar => bar.scrollWidth <= bar.clientWidth));
  const footer = await mobile.locator('.stage-footer').boundingBox();
  const layers = await mobile.getByRole('complementary', { name: 'Design controls' }).boundingBox();
  assert(footer.y + footer.height <= layers.y, 'The stage footer must fit above the Layers panel on narrow screens');

  await button('Fullscreen').click();
  await expect(button('Exit fullscreen')).toBeVisible();
  await button('Exit fullscreen').click();
  await expect(button('Fullscreen')).toBeVisible();

  console.log('Checking the project toolbar and exit confirmation');
  const exitPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  await exitPage.goto(new URL(route, origin).href);
  const header = exitPage.getByRole('banner');
  await expect(header).toHaveCount(1);
  const toolbar = header.getByRole('group', { name: 'Project controls' });
  for (const label of ['New', 'Open', 'Save project', 'Export options', 'Undo', 'Redo', 'Exit CutCharm']) {
    await expect(toolbar.getByRole('button', { name: label, exact: true })).toHaveAttribute('title', label);
  }
  await expect(header.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(exitPage.getByRole('list', { name: 'Material layers' })).toContainText('Material 1');
  const exit = toolbar.getByRole('button', { name: 'Exit CutCharm' });
  const confirmExit = exitPage.getByRole('dialog', { name: 'Leave CutCharm?' });
  await exit.click();
  await expect(exitPage).toHaveURL(new URL('/', origin).href);
  await exitPage.locator(`a[href="${route}"]`).click();

  const name = exitPage.getByRole('region', { name: 'Properties' }).getByLabel('Name', { exact: true });
  await name.fill('Felt ornament');
  await toolbar.getByRole('button', { name: 'Export options' }).click();
  await expect(exitPage.getByRole('tab', { name: 'Cut layout' })).toHaveAttribute('aria-selected', 'true');
  await downloadText(exitPage, exitPage.getByRole('button', { name: 'Export SVG' }), 'ornament.svg');
  await exit.click();
  await expect(confirmExit.getByRole('button', { name: 'Stay in CutCharm' })).toBeFocused();
  await exitPage.keyboard.press('Escape');
  await expect(confirmExit).toBeHidden();
  await expect(exitPage).toHaveURL(new URL(route, origin).href);
  await toolbar.getByRole('button', { name: 'Undo' }).click();
  await exit.click();
  await expect(exitPage).toHaveURL(new URL('/', origin).href);

  await exitPage.locator(`a[href="${route}"]`).click();
  await name.fill('Foam ornament');
  await exitPage.reload();
  await exit.click();
  await expect(confirmExit).toBeVisible();
  await exitPage.screenshot({ path: 'test-results/cutcharm-exit-dialog.png' });
  await confirmExit.getByRole('button', { name: 'Stay in CutCharm' }).click();
  await expect(name).toHaveValue('Foam ornament');
  await downloadText(exitPage, toolbar.getByRole('button', { name: 'Save project' }), 'ornament.ornament.json');
  await exit.click();
  await expect(exitPage).toHaveURL(new URL('/', origin).href);
  await exitPage.close();

  assert.deepEqual(errors, []);
  console.log('PASS: shape editor, leaf and Christmas tree styles, uniform and independent scaling, scoring, bitmap, SVG and 3D model import, project files, bridge editing, 2D navigation, 3D and mobile.');
} finally {
  await browser.close();
}
