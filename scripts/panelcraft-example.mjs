import {expect} from '@playwright/test';
import {createServer} from 'vite';

// Exercise the same JSON import as someone reopening a saved sample scene.
export async function openExample(page, name) {
  const server = await createServer({
    configFile: false, server: {middlewareMode: true, hmr: false, watch: null},
    optimizeDeps: {noDiscovery: true},
  });
  try {
    const {example} = await server.ssrLoadModule('/site/panelcraft/src/model.ts');
    await page.locator('input[type=file]').setInputFiles({
      name: name + '.panelcraft.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(example(name))),
    });
  } finally {
    await server.close();
  }
}

export async function expandSection(page, title) {
  const header = page.locator('.scene-sidebar summary').filter({has: page.getByText(title, {exact: true})});
  if (!(await header.evaluate(el => el.parentElement.open))) await header.click();
}

export async function setViewToggle(page, name, pressed) {
  const button = page.getByRole('button', {name, exact: true});
  if (await button.getAttribute('aria-pressed') !== String(pressed)) await button.click();
  await expect(button).toHaveAttribute('aria-pressed', String(pressed));
}

export async function selectSceneView(page, name) {
  const layout = page.getByLabel('Viewport layout', {exact: true});
  if (name === 'Four views') await layout.selectOption(name);
  else {
    await layout.selectOption('One view');
    await page.getByLabel('Viewport 1', {exact: true}).selectOption(name);
  }
}
