import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices, expect } from '@playwright/test';
import { BoxGeometry, Mesh } from 'three';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

const origin = process.argv[2] || 'http://127.0.0.1:4184';
const geometry = new BoxGeometry(2, 1, 1.5);
const mesh = new Mesh(geometry);
const binary = new STLExporter().parse(mesh, { binary: true });
const model = { name: 'block.stl', mimeType: 'model/stl', buffer: Buffer.from(binary.buffer) };
geometry.dispose();
mesh.material.dispose();

const browser = await chromium.launch({ channel: 'chrome', headless: true });
await mkdir('test-results', { recursive: true });

async function useModel(page, open, apply) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), open.click()]);
  await chooser.setFiles(model);
  await expect(apply).toBeEnabled({ timeout: 15000 });
}

async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return { name: file.suggestedFilename(), data: await readFile(await file.path()) };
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
  await page.getByRole('link', { name: 'Open SliceStack', exact: true }).click();
  await expect(page).toHaveURL(new URL('/slicestack/', origin).href);
  await expect(page.getByRole('heading', { name: 'File & Form - SliceStack' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Source on GitHub' })).toBeVisible();
  await expect(button('Settings')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);

  await useModel(page, button('Open 3D model'), button('Slice model'));
  const dialog = page.getByRole('dialog', { name: 'Import 3D model', exact: true });
  await expect(dialog.getByRole('heading', { name: 'Physical setup' })).toBeVisible();
  await field('Longest side (mm)').fill('60');
  await field('Measured plywood thickness (mm)').fill('5');
  await button('Slice model').click();
  await expect(dialog).toHaveCount(0, { timeout: 15000 });
  await expect(page.getByRole('status').filter({ hasText: 'Cross-sections ready' })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('6 / 6', { exact: true })).toBeVisible();
  await expect(page.locator('.comparison-canvas canvas')).toBeVisible();
  await page.screenshot({ path: 'test-results/slicestack-compare.png' });

  console.log('Inspecting cross-sections, assembly and hidden markings');
  await tab('Cross-sections').click();
  await expect(page.getByRole('img', { name: /Layer 4 cross-section/ })).toBeVisible();
  const layer = page.getByRole('slider', { name: 'Layer', exact: true });
  await layer.press('Home');
  await expect(page.getByRole('img', { name: /Layer 1 cross-section/ })).toBeVisible();
  await tab('Assembly').click();
  await expect(page.getByRole('slider', { name: 'Layers shown' })).toBeVisible();
  await page.getByRole('slider', { name: 'Exploded gap' }).press('End');
  await tab('Markings').click();
  await expect(page.getByRole('img', { name: /cutting contours and hidden assembly markings/ })).toBeVisible();

  console.log('Exporting cutting sheets and verifying the restored working copy');
  await tab('Sheets').click();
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
  await expect(page.getByText('Project saved in this browser.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('6 / 6', { exact: true })).toBeVisible();
  await expect(field('Longest side (mm)')).toHaveValue('60');
  await expect(field('Measured plywood thickness (mm)')).toHaveValue('5');
  await button('Edit model import…').click();
  await expect(dialog.getByRole('spinbutton', { name: 'Longest side (mm)' })).toHaveValue('60');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await button('3D model samples').click();
  await page.getByRole('dialog', { name: '3D model samples', exact: true }).getByRole('button', { name: 'Rose', exact: true }).click();
  await expect(button('Slice model')).toBeEnabled({ timeout: 15000 });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText('block.stl', { exact: true })).toBeVisible();
  assert.deepEqual(errors, [], 'Browser errors');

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
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await mobile.screenshot({ path: 'test-results/slicestack-mobile-de.png' });
  console.log('PASS: standalone SliceStack, shared model import, inspectors, SVG/ZIP export, persistence and mobile preferences.');
} finally {
  await browser.close();
}
