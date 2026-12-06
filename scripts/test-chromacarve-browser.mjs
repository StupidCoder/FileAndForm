import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices, expect } from '@playwright/test';
import { decode, encode } from 'fast-png';
import { glbFixture, packGLB } from './glb-fixtures.js';

const origin = process.argv[2] || 'http://127.0.0.1:4184';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
await mkdir('test-results', { recursive: true });

function animatedModel() {
  const { json, bin } = glbFixture({ skin: true });
  const samples = new Float32Array([0, 1, 0, 0, 0, 1, 0, 0.5, 0, Math.sqrt(0.75)]);
  const buffer = Buffer.concat([bin, Buffer.from(samples.buffer)]);
  const view = json.bufferViews.length;
  const input = json.accessors.length;
  json.bufferViews.push({ buffer: 0, byteOffset: bin.byteLength, byteLength: 8 },
    { buffer: 0, byteOffset: bin.byteLength + 8, byteLength: 32 });
  json.accessors.push({ bufferView: view, componentType: 5126, count: 2, min: [0], max: [1], type: 'SCALAR' },
    { bufferView: view + 1, componentType: 5126, count: 2, type: 'VEC4' });
  json.buffers[0].byteLength = buffer.length;
  json.animations = [{ name: 'Turn', samplers: [{ input, output: input + 1 }],
    channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }] }];
  return Buffer.from(packGLB(json, buffer));
}

const bitmap = Buffer.from(encode({
  width: 2, height: 2, channels: 4, depth: 8,
  data: Uint8Array.from([220, 30, 20, 255, 220, 30, 20, 255, 50, 180, 90, 255, 50, 180, 90, 255]),
}));

async function pickFile(page, button, files) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
  await chooser.setFiles(files);
}

async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), button.click()]);
  return readFile(await file.path());
}

async function viewerCoverage(viewer) {
  const { data, channels, width, height } = decode(await viewer.screenshot());
  let visiblePixels = 0;
  for (let i = 0; i < data.length; i += channels) {
    if (data[i] !== 255 || data[i + 1] !== 0 || data[i + 2] !== 255) visiblePixels += 1;
  }
  return visiblePixels / (width * height);
}

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, locale: 'en-US' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const button = name => page.getByRole('button', { name, exact: true });
  const tab = name => page.getByRole('tab', { name, exact: true });
  const dialog = name => page.getByRole('dialog', { name, exact: true });
  const depthMin = page.getByRole('slider', { name: 'Depth min', exact: true });
  const depthMax = page.getByRole('slider', { name: 'Depth max', exact: true });

  async function checkDepthSliders(initialMax) {
    for (const [slider, initial] of [[depthMin, 0], [depthMax, initialMax]]) {
      await expect(slider).toHaveAttribute('min', '0');
      await expect(slider).toHaveAttribute('max', '100');
      await expect(slider).toHaveAttribute('aria-valuetext', `${initial}%`);
    }
    await depthMin.press('ArrowRight');
    await depthMax.press('ArrowLeft');
    await expect(depthMin).toHaveValue('1');
    await expect(depthMax).toHaveAttribute('aria-valuetext', `${initialMax - 1}%`);
  }

  console.log('Opening the relief editor from the File & Form landing page');
  await page.goto(origin);
  await page.getByRole('link', { name: 'ChromaCarve', exact: true }).click();
  await expect(page).toHaveURL(new URL('/chromacarve/', origin).href);
  await expect(page.getByRole('heading', { name: 'File & Form - ChromaCarve' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Source on GitHub' })).toBeVisible();
  await expect(button('Settings')).toBeVisible();
  await expect(tab('Design')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('complementary')).toHaveCount(1);
  await tab('Design').press('ArrowRight');
  await expect(tab('Output')).toBeFocused();
  await expect(button('Download color PNG')).toBeDisabled();
  await button('Back to Design').click();
  await button('Set up background').click();
  await expect(button('Background')).toBeFocused();
  await expect(button('Open bitmap')).toBeVisible();
  await button('Foreground').click();
  await expect(page.getByText('No model selected', { exact: true })).toBeVisible();
  await expect(page.getByText('Depth and relief', { exact: true })).toHaveCount(0);

  const modelDialog = dialog('Select 3D model');
  const pickModels = async files => {
    await button('Select 3D model').click();
    await modelDialog.getByRole('tab', { name: 'File', exact: true }).click();
    await pickFile(page, modelDialog.getByRole('button', { name: 'Choose model files…', exact: true }), files);
  };
  console.log('Importing and posing a GLB in the shared dialog');
  await pickModels({ name: 'animated.glb', mimeType: 'model/gltf-binary', buffer: animatedModel() });
  await expect(modelDialog.getByLabel('Model preview. Use the arrow keys to rotate.')).toBeVisible();
  await expect(modelDialog.getByRole('slider', { name: 'Scale', exact: true })).toHaveCount(0);
  await expect(modelDialog.getByRole('slider', { name: 'Roll', exact: true })).toHaveCount(0);
  await expect(button('Use model')).toBeEnabled({ timeout: 20000 });
  await modelDialog.getByRole('combobox', { name: 'Animation' }).selectOption({ label: 'Turn' });
  await modelDialog.getByRole('slider', { name: 'Pose time' }).press('End');
  await modelDialog.getByRole('checkbox', { name: 'Smooth geometry' }).check();
  await expect(button('Use model')).toBeEnabled({ timeout: 20000 });
  await page.screenshot({ path: 'test-results/chromacarve-import.png' });
  await button('Use model').click();
  await expect(modelDialog).toHaveCount(0, { timeout: 20000 });
  await expect(page.locator('.viewer3d canvas')).toBeVisible();
  await expect(page.getByText('animated.glb', { exact: true })).toBeVisible();
  await page.getByText('Pose and placement', { exact: true }).click();
  const scale = page.getByRole('slider', { name: 'Scale', exact: true });
  const roll = page.getByRole('slider', { name: 'Roll', exact: true });
  await expect(page.getByRole('checkbox', { name: 'Smooth geometry' })).toHaveCount(0);
  await scale.press('ArrowRight');
  await roll.press('ArrowRight');
  await expect(scale).toHaveValue('1.05');
  await expect(roll).toHaveValue('1');
  await page.getByText('Pose and placement', { exact: true }).click();
  await page.getByText('Depth and relief', { exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Geometry mode' })).toHaveValue('relief');
  await checkDepthSliders(100);
  await expect(page.getByRole('slider', { name: 'Depth curve (γ)' })).toHaveCount(0);
  await page.getByText('Fine depth adjustments', { exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Depth curve (γ)' })).toBeVisible();
  await page.getByText('Depth and relief', { exact: true }).click();
  const previewSettings = page.getByText('Preview settings', { exact: true });
  const previewDepth = page.getByRole('slider', { name: 'Preview max depth (mm)', exact: true });
  const previewResolution = page.getByRole('slider', { name: 'Preview resolution (px / mm)', exact: true });
  await previewSettings.click();
  await expect(previewDepth).toHaveValue('5');
  await expect(previewDepth).toHaveAttribute('min', '1');
  await expect(previewDepth).toHaveAttribute('max', '10');
  await previewDepth.press('End');
  await expect(previewDepth).toHaveValue('10');
  await expect(previewResolution).toHaveValue('10');
  await expect(previewResolution).toHaveAttribute('min', '5');
  await expect(previewResolution).toHaveAttribute('max', '25');
  await previewResolution.press('Home');
  await expect(previewResolution).toHaveValue('5');
  await previewResolution.press('ArrowRight');
  await expect(previewResolution).toHaveValue('5.5');
  await expect(page.getByRole('checkbox', { name: 'Rotate light source' })).toBeChecked();
  await previewSettings.click();
  await button('Fit').click();

  console.log('Switching between imported colors, studio lighting and saved fills');
  await page.getByText('Color and material', { exact: true }).click();
  const fill = page.getByRole('combobox', { name: 'Fill', exact: true });
  const studioLighting = page.getByRole('checkbox', { name: 'Use studio lighting' });
  const intensity = page.getByRole('slider', { name: 'Studio intensity' });
  await expect(fill).toHaveValue('model-colors');
  await expect(fill.locator('option').nth(0)).toHaveText('Model colors');
  await expect(fill.locator('option').nth(1)).toHaveText('Solid color');
  await expect(studioLighting).toBeChecked();
  await studioLighting.uncheck();
  await expect(intensity).toHaveCount(0);
  await studioLighting.check();
  await intensity.press('ArrowRight');
  await fill.selectOption('solid');
  const color = page.getByLabel('Color', { exact: true });
  await expect(color).toBeVisible();
  await color.fill('#1273ab');
  await expect(studioLighting).toHaveCount(0);
  await fill.selectOption('model-colors');
  await expect(intensity).toHaveValue('1.05');
  await expect(color).toHaveCount(0);
  await fill.selectOption('solid');
  await expect(color).toHaveValue('#1273ab');
  await fill.selectOption('pattern:leather');
  await page.getByText('Customize material', { exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Seed' }).fill('1234');
  await fill.selectOption('model-colors');
  await fill.selectOption('pattern:leather');
  await page.getByText('Customize material', { exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Seed' })).toHaveValue('1234');
  await fill.selectOption('model-colors');
  await page.getByText('Color and material', { exact: true }).click();

  console.log('Verifying both PNG formats and round-tripping project settings');
  await button('Export options').click();
  await expect(tab('Output')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Map preview', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Color map' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Depth map' })).toBeVisible();
  await expect(page.locator('.viewer3d canvas')).not.toBeVisible();
  await expect(page.getByRole('complementary')).toHaveCount(1);
  const resolution = page.getByRole('spinbutton', { name: 'Resolution (px / mm)', exact: true });
  await resolution.fill('1.5');
  await resolution.press('Tab');
  await expect(page.getByText('150 × 150 px', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/chromacarve-output.png' });
  for (const [label, channels, depth] of [['Download depth PNG (16-bit)', 1, 16], ['Download color PNG', 4, 8]]) {
    const png = decode(await download(page, button(label)));
    assert.deepEqual([png.width, png.height, png.channels, png.depth], [150, 150, channels, depth]);
    assert(png.data.some(value => value > 0) && png.data.some(value => value === 0), label);
  }
  const projectFile = await download(page, button('Save project'));
  const saved = JSON.parse(projectFile);
  assert.equal(saved.project.output.previewMaxDepthMm, 10);
  assert.equal(saved.project.output.previewPixelsPerMm, 5.5);
  assert.deepEqual(saved.project.foreground.model.depth, { min: .01, max: .99 });
  assert.equal(saved.project.foreground.model.selection.source.name, 'animated.glb');
  assert.equal(saved.project.foreground.model.animationIndex, 0);
  assert.equal(saved.project.foreground.model.animationTime, 1);
  assert.equal(saved.project.foreground.model.scale, 1.05);
  assert.equal(saved.project.foreground.model.roll, 1);
  assert.equal(saved.project.foreground.model.smoothGeometry, true);
  await pickFile(page, button('Open'), { name: 'project.json', mimeType: 'application/json', buffer: projectFile });
  await expect(tab('Design')).toHaveAttribute('aria-selected', 'true');
  await expect(button('Foreground')).toHaveAttribute('aria-pressed', 'true');
  await previewSettings.click();
  await expect(previewDepth).toHaveValue('10');
  await expect(previewResolution).toHaveValue('5.5');
  await previewSettings.click();
  await button('Select 3D model').click();
  await expect(modelDialog.getByRole('combobox', { name: 'Animation' })).toHaveValue('0');
  await expect(modelDialog.getByRole('slider', { name: 'Pose time' })).toHaveValue('1');
  await expect(modelDialog.getByRole('checkbox', { name: 'Smooth geometry' })).toBeChecked();
  await modelDialog.getByRole('combobox', { name: 'Subdivision' }).selectOption('2');
  await expect(button('Use model')).toBeEnabled({ timeout: 20000 });
  await button('Use model').click();
  await expect(modelDialog).toHaveCount(0);
  const reappliedProject = JSON.parse(await download(page, button('Save project')));
  const reapplied = reappliedProject.project.foreground.model;
  assert.equal(reapplied.smoothingSegments, 2);
  assert.equal(reapplied.scale, 1.05);
  assert.equal(reapplied.roll, 1);
  const orientationDot = reapplied.rotationQuat.reduce((sum, value, index) => sum + value * saved.project.foreground.model.rotationQuat[index], 0);
  assert(Math.abs(orientationDot) > 1 - 1e-8, 'Reapplying import settings preserves the placed orientation');
  const legacyOutput = { ...reappliedProject.project.output, previewMaxDepthMm: .5, previewPixelsPerMm: 30 };
  await pickFile(page, button('Open'), { name: 'legacy-preview.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...reappliedProject, project: { ...reappliedProject.project, output: legacyOutput } })) });
  await previewSettings.click();
  await expect(previewDepth).toHaveValue('1');
  await expect(previewResolution).toHaveValue('25');
  await previewSettings.click();

  console.log('Checking bitmap import and the animated Toy Robot sample');
  await button('Background').click();
  await pickFile(page, button('Open bitmap'), { name: 'background.png', mimeType: 'image/png', buffer: bitmap });
  const imageDialog = dialog('Import bitmap');
  await expect(imageDialog.getByRole('img', { name: 'Adjusted image' })).toBeVisible();
  await imageDialog.getByRole('slider', { name: 'Brightness' }).press('ArrowRight');
  await button('Use image').click();
  await expect(imageDialog).toHaveCount(0);
  await expect(page.getByText('background.png', { exact: true })).toBeVisible();
  await page.getByText('Image adjustments', { exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Brightness' })).toBeVisible();
  await tab('Output').click();
  await expect.poll(() => page.getByRole('img', { name: 'Color map', exact: true }).evaluate(canvas => {
    const [red, green, blue, alpha] = canvas.getContext('2d').getImageData(0, 0, 1, 1).data;
    return alpha === 255 && red > green + 100 && red > blue + 100;
  })).toBe(true);
  await tab('Design').click();
  await expect(button('Background')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('slider', { name: 'Brightness' })).toBeVisible();

  console.log('Checking transparent background in the 3D preview, color map, and PNG');
  const backdrop = await page.addStyleTag({ content: '.stage:has(.viewer3d) { background: #ff00ff; }' });
  const viewer = page.locator('.viewer3d canvas');
  const enableBackground = page.getByRole('checkbox', { name: 'Enable background', exact: true });
  await expect.poll(() => viewerCoverage(viewer)).toBeGreaterThan(.3);
  const withBackground = await viewerCoverage(viewer);
  await enableBackground.uncheck();
  await expect.poll(() => viewerCoverage(viewer)).toBeLessThan(withBackground - .1);
  assert(await viewerCoverage(viewer) > .02, 'The foreground stays visible over the viewport backdrop');
  await enableBackground.check();
  await expect.poll(() => viewerCoverage(viewer)).toBeCloseTo(withBackground, 1);
  await enableBackground.uncheck();
  await backdrop.evaluate(element => element.remove());
  await page.screenshot({ path: 'test-results/chromacarve-transparent.png' });

  await tab('Output').click();
  const colorMap = page.getByRole('img', { name: 'Color map', exact: true });
  await expect(colorMap).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect.poll(() => colorMap.evaluate(canvas => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return data[3] === 0 && data.some((value, i) => i % 4 === 3 && value === 255);
  })).toBe(true);
  const png = decode(await download(page, button('Download color PNG')));
  assert.equal(png.channels, 4);
  assert.equal(png.data[3], 0);
  assert(png.data.some((value, i) => i % 4 === 3 && value === 255), 'PNG includes the opaque foreground');
  await tab('Design').click();
  await enableBackground.check();

  console.log('Reopening the working copy from the landing page with its model and bitmap');
  await button('Exit ChromaCarve').click();
  const exitDialog = page.getByRole('dialog', { name: 'Leave ChromaCarve?' });
  await expect(exitDialog.getByRole('button', { name: 'Stay in ChromaCarve' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Exit ChromaCarve')).toBeFocused();
  await button('Exit ChromaCarve').click();
  await exitDialog.getByRole('button', { name: 'Leave ChromaCarve', exact: true }).click();
  await expect(page).toHaveURL(new URL('/', origin).href);
  await page.getByRole('link', { name: 'ChromaCarve', exact: true }).click();
  await expect(page.getByText('animated.glb', { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.viewer3d canvas')).toBeVisible();
  await button('Background').click();
  await expect(page.getByText('background.png', { exact: true })).toBeVisible();
  await tab('Output').click();
  await expect.poll(() => page.getByRole('img', { name: 'Color map', exact: true }).evaluate(canvas => {
    const [red, green, blue, alpha] = canvas.getContext('2d').getImageData(0, 0, 1, 1).data;
    return alpha === 255 && red > green + 100 && red > blue + 100;
  })).toBe(true);
  await tab('Design').click();

  await button('Foreground').click();
  await button('Select 3D model').click();
  await modelDialog.getByRole('tab', { name: 'Samples', exact: true }).click();
  const toyRobot = modelDialog.getByRole('button', { name: 'Toy Robot', exact: true });
  await expect.poll(() => toyRobot.locator('img').evaluate(image => image.naturalWidth)).toBe(300);
  await toyRobot.click();
  await expect(button('Use model')).toBeEnabled({ timeout: 20000 });
  const robotAnimation = modelDialog.getByRole('combobox', { name: 'Animation', exact: true });
  const robotTime = modelDialog.getByRole('slider', { name: 'Pose time', exact: true });
  await expect(robotAnimation.locator('option')).toHaveText(['Rest pose', 'Walking', 'Waving']);
  await robotAnimation.selectOption({ label: 'Walking' });
  await robotTime.press('End');
  await expect(robotTime).toHaveAttribute('aria-valuetext', '1.60 seconds of 1.60');
  await robotAnimation.selectOption({ label: 'Waving' });
  await expect(button('Use model')).toBeEnabled({ timeout: 20000 });
  const robotPreview = modelDialog.locator('.model-sheet canvas');
  const robotStart = await robotPreview.screenshot();
  await robotTime.press('PageUp');
  await expect(button('Use model')).toBeEnabled({ timeout: 20000 });
  assert(Number(await robotTime.inputValue()) > 0);
  assert(!(await robotPreview.screenshot()).equals(robotStart), 'Scrubbing Waving changes the rendered pose');
  await modelDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('animated.glb', { exact: true })).toBeVisible();

  console.log('Checking OBJ materials and textures, and ASCII STL');
  await pickModels([
    { name: 'plate.obj', mimeType: 'text/plain', buffer: Buffer.from(
      'mtllib plate.mtl\nv -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nusemtl paint\nf 1/1 2/2 3/3\nf 1/1 3/3 4/4\n') },
    { name: 'plate.mtl', mimeType: 'text/plain', buffer: Buffer.from('newmtl paint\nKd 1 1 1\nmap_Kd texture.png\n') },
    { name: 'texture.png', mimeType: 'image/png', buffer: bitmap },
  ]);
  await expect(button('Use model')).toBeEnabled({ timeout: 20000 });
  await expect(modelDialog.getByText(/Missing or unreadable files/)).toHaveCount(0);
  await button('Use model').click();
  await expect(modelDialog).toHaveCount(0, { timeout: 20000 });
  await page.reload();
  await expect(page.getByText('plate.obj', { exact: true })).toBeVisible({ timeout: 20000 });
  await page.getByText('Color and material', { exact: true }).click();
  await expect(fill).toHaveValue('model-colors');
  await expect(studioLighting).toHaveCount(0);
  await pickModels({ name: 'sloped.stl', mimeType: 'model/stl', buffer: Buffer.from(
    'solid test\nfacet normal 0 -1 1\nouter loop\nvertex 0 0 0\nvertex 2 0 0\nvertex 0 2 2\nendloop\nendfacet\nendsolid test\n') });
  await expect(button('Use model')).toBeEnabled({ timeout: 20000 });
  await button('Use model').click();
  await expect(modelDialog).toHaveCount(0, { timeout: 20000 });
  await expect(page.getByText('sloped.stl', { exact: true })).toBeVisible();
  await expect(fill.locator('option[value="model-colors"]')).toHaveCount(0);
  await expect(fill).toHaveValue('pattern:leather');
  await page.getByText('Customize material', { exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Seed' })).toBeVisible();
  await button('Frame').click();
  await expect(page.getByRole('checkbox', { name: 'Enable frame' })).not.toBeChecked();
  await expect(page.getByText('Frame profile', { exact: true })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Enable frame' }).check();
  await expect(page.getByRole('spinbutton', { name: 'Border width (mm)' })).toBeVisible();
  await checkDepthSliders(50);

  console.log('Checking percentage depth for solid and tiled backgrounds');
  await button('Background').click();
  const backgroundSource = page.getByRole('combobox', { name: 'Source', exact: true });
  await backgroundSource.selectOption('solid');
  await page.getByText('Depth and relief', { exact: true }).click();
  const constantDepth = page.getByRole('slider', { name: 'Depth (constant)', exact: true });
  await expect(constantDepth).toHaveAttribute('min', '0');
  await expect(constantDepth).toHaveAttribute('max', '100');
  await expect(constantDepth).toHaveAttribute('aria-valuetext', '0%');
  await constantDepth.press('End');
  await expect(constantDepth).toHaveAttribute('aria-valuetext', '100%');
  await constantDepth.press('ArrowLeft');
  await expect(constantDepth).toHaveAttribute('aria-valuetext', '99%');
  await backgroundSource.selectOption('model');
  await button('Select 3D model').click();
  await modelDialog.getByRole('tab', { name: 'Procedural' }).click();
  await modelDialog.getByRole('button', { name: 'Sphere', exact: true }).click();
  await button('Use model').click();
  await page.getByText('Depth and relief', { exact: true }).click();
  await checkDepthSliders(50);

  console.log('Reopening procedural model parameters from a saved project');
  await button('Foreground').click();
  await button('Select 3D model').click();
  await modelDialog.getByRole('tab', { name: 'Procedural' }).click();
  await modelDialog.getByRole('button', { name: 'Torus knot', exact: true }).click();
  const windings = modelDialog.getByRole('slider', { name: 'Winding p' });
  await windings.press('ArrowRight');
  await modelDialog.getByRole('tab', { name: 'File', exact: true }).click();
  await expect(windings).toHaveValue('3');
  await expect(modelDialog.locator('.model-sheet canvas')).toBeVisible();
  await button('Use model').click({ timeout: 20000 });
  await expect(page.getByText('Torus knot', { exact: true })).toBeVisible();
  const proceduralProject = await download(page, button('Save project'));
  const { foreground, background, border } = JSON.parse(proceduralProject).project;
  assert.equal(foreground.model.selection.source.parameters.procP, 3);
  assert.equal(background.solidDepth, .99);
  assert.deepEqual(background.model.depth, { min: .01, max: .49 });
  assert.deepEqual(border.depth, { min: .01, max: .49 });
  const reopened = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  await reopened.goto(new URL('/chromacarve/', origin).href);
  await pickFile(reopened, reopened.getByRole('button', { name: 'Open', exact: true }),
    { name: 'procedural.json', mimeType: 'application/json', buffer: proceduralProject });
  await expect(reopened.getByText('Torus knot', { exact: true })).toBeVisible();
  await reopened.getByRole('button', { name: 'Select 3D model', exact: true }).click();
  await expect(reopened.getByRole('slider', { name: 'Winding p' })).toHaveValue('3');
  await reopened.close();
  await button('Frame').click();
  await page.getByRole('spinbutton', { name: 'Border width (mm)' }).fill('8');

  console.log('Checking the new-project confirmation, reload recovery, and mobile settings');
  await button('New').click();
  await expect(dialog('Discard changes?')).toBeVisible();
  await dialog('Discard changes?').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog('Discard changes?')).not.toBeVisible();
  await page.reload();
  await expect(page.getByText('Torus knot', { exact: true })).toBeVisible({ timeout: 20000 });
  await button('Frame').click();
  await expect(page.getByRole('spinbutton', { name: 'Border width (mm)' })).toHaveValue('8');
  await page.screenshot({ path: 'test-results/chromacarve-desktop.png' });
  assert.deepEqual(errors, [], 'Browser errors');

  const mobile = await browser.newPage({ ...devices['iPhone 13'], locale: 'en-US' });
  await mobile.goto(new URL('/chromacarve/', origin).href);
  await mobile.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = mobile.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('checkbox', { name: 'Dark mode' }).check();
  await settings.getByRole('combobox', { name: 'Language' }).selectOption('de');
  await mobile.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(mobile.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(mobile.getByRole('tab', { name: 'Entwurf', exact: true })).toBeVisible();
  await expect(mobile.getByRole('button', { name: 'Vordergrund', exact: true })).toBeVisible();
  await mobile.reload();
  await expect(mobile.locator('html')).toHaveAttribute('lang', 'de');
  await expect(mobile.locator('html')).toHaveAttribute('data-theme', 'dark');
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await mobile.screenshot({ path: 'test-results/chromacarve-mobile-de.png' });
  await mobile.getByRole('tab', { name: 'Ausgabe', exact: true }).tap();
  await expect(mobile.getByRole('heading', { name: 'Ausgabebilder exportieren' })).toBeVisible();
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  console.log('PASS: shared editor shell, imports, pose and smoothing, PNG export, project JSON, and mobile preferences.');
} finally {
  await browser.close();
}
