import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, devices, expect } from '@playwright/test';
import { decode } from 'fast-png';

const origin = process.argv[2] || 'http://127.0.0.1:4185';
const cartridge = process.env.POCKET_CABINET_TEST_CARTRIDGE;
const disc = process.env.POCKET_CABINET_TEST_JAK_DISC;
const dsCard = process.env.POCKET_CABINET_TEST_MARIO_DS;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const out = 'test-results';
const unknown = { name: 'another-game.3ds', mimeType: 'application/octet-stream', buffer: Buffer.alloc(512) };
const timeout = 30_000;

async function choose(page, button, file) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
    await chooser.setFiles(file);
}

function fixture(encrypted = false) {
    const bytes = Buffer.alloc(1536);
    bytes.write('NCSD', 0x100);
    bytes.writeUInt32LE(1, 0x120);
    bytes.writeUInt32LE(2, 0x124);
    bytes.write('NCCH', 0x300);
    bytes.write('CTR-P-BZPP', 0x350);
    bytes[0x38f] = encrypted ? 0 : 4;
    return { name: 'fixture.cci', mimeType: 'application/octet-stream', buffer: bytes };
}

function checkGLB(bytes, clips, id) {
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
    assert.equal(bytes.readUInt32LE(8), bytes.length);
    const jsonEnd = 20 + bytes.readUInt32LE(12);
    const json = JSON.parse(bytes.toString('utf8', 20, jsonEnd));
    assert.ok(json.meshes.length > 0);
    assert.ok(json.skins.length > 0);
    assert.ok(json.textures.length > 0);
    assert.ok(json.images.every(image => Number.isInteger(image.bufferView) && !image.uri));
    const names = json.animations.map(animation => animation.name);
    if (Array.isArray(clips)) assert.deepEqual(names, clips);
    else if (clips.names) assert.deepEqual(names, clips.names);
    else {
        assert.equal(names.length, clips.count);
        assert.ok(names.includes(clips.pose));
    }
    if (id === 'luigi') {
        const head = json.meshes[0].primitives.at(-1);
        const texture = json.materials[head.material].pbrMetallicRoughness.baseColorTexture.index;
        const atlas = json.bufferViews[json.images[json.textures[texture].source].bufferView];
        const start = jsonEnd + 8 + (atlas.byteOffset ?? 0);
        const png = decode(bytes.subarray(start, start + atlas.byteLength));
        let opaque = 0;
        for (let i = 0; i < png.data.length; i += png.channels) {
            if (png.channels === 3 || png.data[i + 3] === 255) opaque++;
        }
        assert.ok(opaque / (png.width * png.height) > .9, 'Luigi uses the opaque head atlas');
    }
}

try {
    await mkdir(out, { recursive: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
    const unexpected = [];
    page.on('pageerror', error => unexpected.push(error.message));
    page.on('request', request => {
        const url = request.url();
        if (request.method() !== 'GET' || !(url.startsWith(`${origin}/`) || url.startsWith(`blob:${origin}/`))) {
            unexpected.push(`${request.method()} ${request.url()}`);
        }
    });
    await page.goto(origin);
    const secret = page.getByRole('link', { name: 'Pocket Cabinet', exact: true });
    await expect(secret).toHaveAttribute('href', '/pocket-cabinet/');
    assert.equal(await secret.locator('svg').count(), 1);
    await secret.click();
    await expect(page.getByRole('heading', { name: 'What’s hiding in here?' })).toBeVisible();
    await expect(page.locator('input[type="file"]')).not.toHaveAttribute('accept', /./);
    await page.screenshot({ path: `${out}/pocket-cabinet-desktop.png` });

    const open = page.getByRole('button', { name: /game image$/ });
    await choose(page, open, unknown);
    await expect(page.getByText('Nothing unlocked this time.', { exact: false })).toBeVisible();
    const hint = page.locator('.cabinet-hint');
    const hints = new Set([await hint.innerText()]);
    for (let index = 0; index < 9; index++) {
        const previous = await hint.innerText();
        // Sweep across the available choices without probabilistic test failures.
        await page.evaluate(value => { Math.random = () => value; }, index / 9);
        await choose(page, open, { ...unknown, name: 'anything.txt' });
        await expect(hint).not.toHaveText(previous);
        hints.add(await hint.innerText());
    }
    assert.ok(hints.size >= 8);
    assert.ok([...hints].some(line => /headlamp|headlamp missed|jump button|backpack/.test(line)));
    assert.ok([...hints].some(line => /orange fur|stilts|green stuff/.test(line)));
    assert.ok([...hints].some(line => /paintings|extra stars|face of stone/.test(line)));
    await choose(page, open, fixture(true));
    await expect(page.getByText('This cartridge is still locked.', { exact: false })).toBeVisible();
    await choose(page, open, fixture());
    await expect(page.getByText('This image looks incomplete.', { exact: false })).toBeVisible();

    const playerClips = { names: ['Idle', 'Walk', 'Run', 'Jump', 'Cutscene'], pose: 'Walk' };
    const cases = [
        {
            file: cartridge, heading: 'Treasure Tracker Collection', tag: 'treasure',
            artworks: [
                ['Captain Toad', 'kinopio', ['CourseInRove', 'Wait', 'Walk', 'WaitRove', 'GoalPose']],
                ['Toadette', 'kinopico', ['KinopicoWaitRove', 'KinopicoDemoOpeningSeason1', 'KinopicoGoalPose']],
                ['Goal Star', 'goal-star', ['DemoOpeningSeason1', 'GoalPose', 'Land']],
                ['Boo', 'boo', ['Appear', 'Down', 'Reaction', 'ReactionAppear', 'ShyEndSign']],
                ['Magikoopa', 'magikoopa', ['AttackHit', 'Move', 'PressDown']],
            ],
        },
        {
            file: disc, heading: 'The Precursor Legacy', tag: 'precursor',
            artworks: [
                ['Jak', 'jak', { count: 96, pose: 'eichar-ndi-intro' }],
                ['Daxter', 'daxter', { count: 81, pose: 'sidekick-free-run' }],
                ['Gol', 'gol', { count: 3, pose: 'evilbro-sidekick-human-intro-sequence-b' }],
                ['Maia', 'maia', { count: 3, pose: 'evilsis-sidekick-human-intro-sequence-b' }],
            ],
        },
        {
            file: dsCard, heading: 'Super Mario 64 DS', tag: 'castle',
            artworks: [
                ['Mario', 'mario', playerClips],
                ['Luigi', 'luigi', playerClips],
                ['Wario', 'wario', playerClips],
                ['Yoshi', 'yoshi', playerClips],
                ['Toad', 'toad', { names: ['Idle', 'Alternate idle'], pose: 'Alternate idle' }],
                ['Goomba', 'goomba', { names: ['Idle', 'Walk', 'Run', 'Recover'], pose: 'Walk' }],
                ['Whomp', 'whomp', { names: ['Walk', 'Attack', 'Impact', 'Recover'], pose: 'Attack' }],
            ],
        },
    ];

    for (const { file, heading, tag, artworks } of cases) {
        if (!file) continue;
        await choose(page, open, file);
        await expect(page.getByText('Game unlocked!')).toBeVisible({ timeout });
        await expect(page.getByRole('heading', { name: heading })).toBeVisible();
        const confetti = page.locator('.cabinet-confetti');
        await expect(confetti.locator('i')).toHaveCount(84);
        assert.deepEqual(await confetti.boundingBox(), { x: 0, y: 0, width: 1440, height: 980 });
        await page.getByRole('button', { name: 'Try another game image' }).hover();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${out}/pocket-cabinet-${tag}-confetti.png` });
        const canvas = page.locator('.model-sheet canvas');
        let exportFile;
        for (const [name, id, clips] of artworks) {
            await page.getByRole('button', { name, exact: true }).click({ timeout });
            await expect(page.getByRole('combobox', { name: 'Animation', exact: true })).toBeVisible({ timeout });
            await page.getByRole('combobox', { name: 'Animation', exact: true }).selectOption({ label: clips.pose ?? clips[0] });
            const scrub = page.getByRole('slider', { name: 'Pose time' });
            await expect(scrub).toBeVisible();
            const before = await canvas.screenshot();
            const bounds = await scrub.boundingBox();
            await scrub.click({ position: { x: bounds.width * .63, y: bounds.height / 2 } });
            const posed = await canvas.screenshot();
            assert.notDeepEqual(before, posed, `${name} animation changes the preview`);
            await canvas.press('ArrowRight');
            assert.notDeepEqual(posed, await canvas.screenshot(), `${name} can be rotated`);
            const [download] = await Promise.all([
                page.waitForEvent('download'),
                page.getByRole('button', { name: 'Download GLB' }).click(),
            ]);
            assert.equal(download.suggestedFilename(), `${id}.glb`);
            const asset = await download.path();
            checkGLB(await readFile(asset), clips, id);
            if (!exportFile) exportFile = { path: asset, name: `${id}.glb`, clip: clips.pose ?? clips[0] };
            await page.screenshot({ path: `${out}/pocket-cabinet-${id}.png` });
        }

        // Exercise the same import used by the other tools with a fresh export.
        const relief = await browser.newPage();
        await relief.goto(`${origin}/chromacarve/`);
        await relief.getByRole('button', { name: 'Select 3D model', exact: true }).click();
        const dialog = relief.getByRole('dialog', { name: 'Select 3D model' });
        await dialog.locator('input[type="file"]').first().setInputFiles({
            name: exportFile.name, mimeType: 'model/gltf-binary', buffer: await readFile(exportFile.path),
        });
        await expect(dialog.getByRole('button', { name: 'Use model', exact: true })).toBeEnabled({ timeout });
        await dialog.getByRole('combobox', { name: 'Animation', exact: true }).selectOption({ label: exportFile.clip });
        await dialog.getByRole('button', { name: 'Use model', exact: true }).click();
        await expect(dialog).toBeHidden();
        await relief.close();
    }

    assert.deepEqual(unexpected, [], 'Cartridge operations stay local and produce no uncaught errors');
    await page.getByRole('button', { name: 'Back to File & Form' }).click();
    if (cases.some(({ file }) => file)) {
        const exitDialog = page.getByRole('dialog', { name: 'Leave Pocket Cabinet?' });
        await expect(exitDialog.getByRole('button', { name: 'Stay in Pocket Cabinet' })).toBeFocused();
        await exitDialog.getByRole('button', { name: 'Leave Pocket Cabinet', exact: true }).click();
    }
    await expect(secret).toBeVisible();

    const mobile = await browser.newPage({ ...devices['iPhone 13'], reducedMotion: 'reduce' });
    await mobile.goto(`${origin}/pocket-cabinet/`);
    await mobile.getByRole('button', { name: 'Settings' }).click();
    await mobile.getByLabel('Language').selectOption('de');
    await mobile.getByLabel('Dunkelmodus').check();
    await mobile.getByRole('button', { name: 'Schließen' }).click();
    await expect(mobile.getByRole('button', { name: 'Spielabbild öffnen' })).toBeVisible();
    if (dsCard || disc || cartridge) {
        await choose(mobile, mobile.getByRole('button', { name: 'Spielabbild öffnen' }), dsCard || disc || cartridge);
        await expect(mobile.getByRole('button', { name: 'GLB herunterladen' })).toBeVisible({ timeout });
        await expect(mobile.locator('.cabinet-confetti')).toBeHidden();
    }
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await mobile.screenshot({ path: `${out}/pocket-cabinet-mobile.png`, fullPage: true });
    console.log(`Pocket Cabinet passed with ${cases.filter(({ file }) => file).length} local game image(s).`);
} finally {
    await browser.close();
}
