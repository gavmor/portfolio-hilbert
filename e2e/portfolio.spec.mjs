import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { layoutItems } from '../lib/treemap-layout.mjs';
import { COMMIT_BANDS } from '../lib/commit-bands.mjs';
import { toProjects, languageCategories, commitBandCounts } from '../src/derive.mjs';

/**
 * Browser verification for issue #1's acceptance list: every project renders as
 * a tile sized by its commit band and coloured by its primary language, the
 * tiles fill the stage without overlapping, the
 * geometry on screen is the layout module's output, hover / click / keyboard /
 * phone-width all behave, Prev/Next still walk newest to oldest, and no private
 * or forked repo is reachable from the built page.
 *
 * The four acceptance screenshots land in docs/verify/ and are committed with
 * the change: desktop, hover, drawer, phone.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const records = JSON.parse(readFileSync(new URL('../data/repos.json', import.meta.url), 'utf8'));
const projects = toProjects(records, Date.now());
const categories = languageCategories(projects);
const expected = projects.map((project) => project.name);

/** pushed_at straight from the data file, keyed by project name. */
const pushedAt = new Map(records.map((record) => [record.name, Date.parse(record.pushed_at)]));

/** `src/app.mjs`'s GAP: the layout's gutter, and what the geometry check uses. */
const GAP = 4;

/** Tolerance for "the same rectangle", in CSS pixels. */
const SAME_RECT = 0.1;

/** Tolerance for "the same edge", in CSS pixels. */
const SAME_EDGE = 1;

mkdirSync(new URL('../docs/verify/', import.meta.url), { recursive: true });
const shot = (name) => new URL(`../docs/verify/${name}`, import.meta.url).pathname;

/** Wait for the open transition to finish before measuring or screenshotting. */
const settled = (page) => page.waitForFunction(() => {
  const panel = document.getElementById('panel');
  return panel.dataset.open === 'true' && getComputedStyle(panel).transform === 'none';
});

/**
 * Read the stage and every tile's rectangle, both relative to the stage's
 * top-left corner, plus the inline geometry the renderer wrote. One round trip
 * so the numbers describe a single layout pass.
 */
const readGeometry = (page) => page.evaluate(() => {
  const stage = document.getElementById('stage');
  const origin = stage.getBoundingClientRect();
  const tiles = [...document.querySelectorAll('.tile')].map((tile) => {
    const li = tile.parentElement;
    const rect = li.getBoundingClientRect();
    return {
      index: Number(tile.dataset.index),
      x: rect.x - origin.x,
      y: rect.y - origin.y,
      w: rect.width,
      h: rect.height,
      style: {
        x: parseFloat(li.style.left),
        y: parseFloat(li.style.top),
        w: parseFloat(li.style.width),
        h: parseFloat(li.style.height),
      },
    };
  });
  return {
    width: stage.clientWidth,
    height: stage.clientHeight,
    stage: { x: origin.x, y: origin.y, w: origin.width, h: origin.height },
    tiles,
  };
});

const overlaps = (a, b) => {
  const width = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return width > SAME_RECT && height > SAME_RECT;
};

test.describe('the treemap renders the data', () => {
  test('every project has a tile, the tiles fill the stage and never overlap', async ({ page }, testInfo) => {
    const errors = [];
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const names = await page.locator('.tile').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label').split(',')[0]));
    expect(names).toEqual(expected);

    // The order is pushed_at descending, checked against the raw data file and
    // not against derive's own output: encoding size and colour by commits and
    // language must not have changed the sequence.
    const pushes = names.map((name) => pushedAt.get(name));
    pushes.forEach((time, index) => {
      expect(Number.isNaN(time), `${names[index]} has a pushed_at`).toBe(false);
      if (index > 0) expect(time, `${names[index]} is not newer than ${names[index - 1]}`).toBeLessThanOrEqual(pushes[index - 1]);
    });

    // The DOM order is still the data order (newest first), which is what
    // Prev/Next and the arrow keys walk.
    const order = await page.locator('.tile').evaluateAll((tiles) => tiles.map((tile) => Number(tile.dataset.index)));
    expect(order).toEqual(projects.map((_, index) => index));

    const geometry = await readGeometry(page);

    // The stage is square, so the canvas is width × width.
    expect(geometry.stage.w).toBeCloseTo(geometry.stage.h, 0);
    expect(geometry.width).toBeGreaterThan(0);

    // Nothing is drawn around the tiles: their union bounding box is the stage.
    const left = Math.min(...geometry.tiles.map((tile) => tile.x));
    const top = Math.min(...geometry.tiles.map((tile) => tile.y));
    const right = Math.max(...geometry.tiles.map((tile) => tile.x + tile.w));
    const bottom = Math.max(...geometry.tiles.map((tile) => tile.y + tile.h));
    expect(Math.abs(left - 0), 'tiles start at the stage edge').toBeLessThan(SAME_EDGE);
    expect(Math.abs(top - 0), 'tiles start at the stage edge').toBeLessThan(SAME_EDGE);
    expect(Math.abs(right - geometry.width), 'tiles reach the stage edge').toBeLessThan(SAME_EDGE);
    expect(Math.abs(bottom - geometry.height), 'tiles reach the stage edge').toBeLessThan(SAME_EDGE);

    // No pair of tiles shares any area.
    for (let a = 0; a < geometry.tiles.length; a += 1) {
      for (let b = a + 1; b < geometry.tiles.length; b += 1) {
        expect(overlaps(geometry.tiles[a], geometry.tiles[b]), `tiles ${a} and ${b} overlap`).toBe(false);
      }
    }

    // The rectangles on screen are the layout module's output for this width.
    // `src/app.mjs` lays out a square canvas from `stage.clientWidth` alone
    // (width: width, height: width), so match that exactly: `clientHeight` is
    // independently rounded and can differ from `clientWidth` by a pixel on a
    // fractional stage, which used to skew every y by a hundredth of a pixel.
    const layout = layoutItems(projects, { width: geometry.width, height: geometry.width, gap: GAP });
    expect(layout).toHaveLength(projects.length);
    layout.forEach((cell, index) => {
      const tile = geometry.tiles[index];
      expect(tile.index, `tile ${index} is out of data order`).toBe(index);
      expect(Math.abs(tile.style.x - cell.x), `tile ${index} x`).toBeLessThan(0.01);
      expect(Math.abs(tile.style.y - cell.y), `tile ${index} y`).toBeLessThan(0.01);
      expect(Math.abs(tile.style.w - cell.w), `tile ${index} width`).toBeLessThan(0.01);
      expect(Math.abs(tile.style.h - cell.h), `tile ${index} height`).toBeLessThan(0.01);
      expect(Math.abs(tile.x - cell.x), `tile ${index} painted x`).toBeLessThan(SAME_RECT);
      expect(Math.abs(tile.y - cell.y), `tile ${index} painted y`).toBeLessThan(SAME_RECT);
      expect(Math.abs(tile.w - cell.w), `tile ${index} painted width`).toBeLessThan(SAME_RECT);
      expect(Math.abs(tile.h - cell.h), `tile ${index} painted height`).toBeLessThan(SAME_RECT);
    });

    // Area follows the commit band, not a uniform grid and not recency: on
    // average a tile in the top band is bigger than one in the bottom band.
    // (With `gap` the interior areas are the weights minus the gutters, so
    // this is a comparison of means, not a ratio.)
    const areas = geometry.tiles.map((tile) => tile.w * tile.h);
    const meanArea = (bandIndex) => {
      const picked = areas.filter((_, index) => projects[index].commitBandIndex === bandIndex);
      expect(picked.length, `band ${bandIndex} has tiles`).toBeGreaterThan(0);
      return picked.reduce((sum, value) => sum + value, 0) / picked.length;
    };
    expect(meanArea(4)).toBeGreaterThan(meanArea(0));

    // Caption and legend still describe the data.
    await expect(page.locator('#caption')).toContainText(`${projects.length} projects`);
    await expect(page.locator('#caption')).toContainText('tile area is the commit-count band');
    await expect(page.locator('#caption')).toContainText('colour is the primary language');

    // Colour key: one entry per language category, in derive's order, each with its count in text.
    const legend = await page.locator('#legend-items li').evaluateAll((items) => items.map((li) => li.textContent));
    expect(legend).toHaveLength(categories.length);
    legend.forEach((text, index) => {
      expect(text).toContain(`${categories[index].name}`);
      expect(text).toContain(`: ${categories[index].count} project`);
    });
    expect(categories.reduce((sum, category) => sum + category.count, 0)).toBe(projects.length);

    // Size key: the five commit bands, with their labels and counts in text.
    const counts = commitBandCounts(projects);
    const sizeKey = await page.locator('#size-items li').evaluateAll((items) => items.map((li) => li.textContent));
    expect(sizeKey).toHaveLength(COMMIT_BANDS.length);
    sizeKey.forEach((text, index) => {
      expect(text).toContain(COMMIT_BANDS[index].label);
      expect(text).toContain(`: ${counts[index]} project`);
    });
    expect(counts.reduce((a, b) => a + b, 0)).toBe(projects.length);

    expect(errors).toEqual([]);

    // One desktop screenshot; the phone suite takes the phone one.
    if (testInfo.project.name === 'desktop') {
      await page.screenshot({ path: shot('01-desktop-tiles.png'), fullPage: true });
    }
  });

  test('the page declares a favicon and /favicon.ico is served', async ({ page, request }) => {
    await page.goto('/');

    const icons = await page
      .locator('link[rel="icon"]')
      .evaluateAll((links) => links.map((link) => new URL(link.getAttribute('href'), location.href).pathname));
    expect(icons).toContain('/favicon.ico');

    // Chromium asks for /favicon.ico on its own; the built site must answer it.
    const response = await request.get('/favicon.ico');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toBe('image/x-icon');
    expect((await response.body()).length).toBeGreaterThan(0);

    for (const path of icons) {
      const icon = await request.get(path);
      expect(icon.status(), path).toBe(200);
    }
  });

  test('the data gate still refuses private repos and forks', async ({ page }) => {
    // The committed data file the page is built from, before any rendering.
    expect(records.filter((record) => record.fork === true)).toEqual([]);
    expect(records.filter((record) => record.visibility === 'private')).toEqual([]);

    // The real gate over the built artifact, the same command CI and the
    // deployment run: it must accept this dist/ and refuse those inputs.
    const output = execFileSync(process.execPath, ['scripts/check-artifact.mjs'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(output).toContain('artifact:');

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const labels = await page.locator('.tile').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label')));
    for (const label of labels) {
      expect(label, label).toMatch(/, (public|private)$/);
      expect(label, label).not.toMatch(/, private$/);
    }
  });
});

test.describe('desktop interaction', () => {
  test('hover shows the tooltip with name, description, language, date and visibility', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'hover is a fine-pointer affordance');

    await page.goto('/');
    await page.locator('.tile').first().hover();

    const tooltip = page.locator('#tip');
    await expect(tooltip).toHaveAttribute('data-open', 'true');
    await expect(tooltip).toHaveAttribute('aria-hidden', 'true');
    await expect(tooltip.locator('.tip-name')).toHaveText(projects[0].name);
    await expect(tooltip.locator('.tip-meta')).toContainText(projects[0].language ?? 'Unknown');
    await expect(tooltip.locator('.tip-meta')).toContainText(projects[0].commitBandLabel);
    await expect(tooltip.locator('.tip-meta')).toContainText(/pushed (today|yesterday|\d+ (days|months|years) ago|\d\.\d years ago)/);
    await expect(tooltip.locator('.tip-meta')).toContainText(/Public/);

    await page.screenshot({ path: shot('02-desktop-tooltip.png') });
  });

  test('a click opens the drawer without moving tiles, Esc closes it and restores focus', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'drawer geometry is desktop-only');

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const before = await page.locator('.tiles > li').evaluateAll((items) => items.map((li) => li.getBoundingClientRect().x));
    await page.locator('.tile').nth(6).click();

    const panel = page.locator('#panel');
    await expect(panel).toHaveAttribute('data-open', 'true');
    await expect(page.locator('#panel-title')).toHaveText(expected[6]);
    await expect(page.locator('#panel-title')).toBeFocused();
    await expect(page.locator('#panel-body')).toContainText('Repository');
    await expect(page.locator('.tile').nth(6)).toHaveAttribute('data-selected', 'true');

    const after = await page.locator('.tiles > li').evaluateAll((items) => items.map((li) => li.getBoundingClientRect().x));
    expect(after).toEqual(before);

    const box = await panel.boundingBox();
    const viewport = page.viewportSize();
    await settled(page);
    expect(box.x + box.width).toBeGreaterThan(viewport.width - 40);   // docked to the right rail

    await page.screenshot({ path: shot('03-desktop-drawer.png') });

    await page.keyboard.press('Escape');
    await expect(panel).toHaveAttribute('data-open', 'false');
    await expect(page.locator('.tile').nth(6)).toBeFocused();
  });

  test('Prev/Next walk the tiles newest to oldest', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'stepper copy is the same on both, one run is enough');

    await page.goto('/');
    await page.locator('.tile').first().click();

    await expect(page.locator('#pos')).toHaveText(`1 of ${projects.length}`);
    await expect(page.locator('#prev')).toBeDisabled();
    await expect(page.locator('#next')).toHaveAttribute('aria-label', `Next project tile: ${expected[1]}`);

    // Forwards, in data order.
    await page.locator('#next').click();
    await expect(page.locator('#panel-title')).toHaveText(expected[1]);
    await expect(page.locator('#pos')).toHaveText(`2 of ${projects.length}`);
    await expect(page.locator('#prev')).toBeEnabled();
    expect(pushedAt.get(expected[1]), 'Next goes to an older push').toBeLessThanOrEqual(pushedAt.get(expected[0]));
    await expect(page.locator('#panel-body .chip-language')).toHaveText(projects[1].language ?? 'Unknown');
    await expect(page.locator('#panel-body .chips')).toContainText(projects[1].commitBandLabel);
    await expect(page.locator('#live')).toContainText(`${projects[1].language ?? 'unknown language'}, ${projects[1].commitBandLabel}`);

    await page.locator('#next').click();
    await expect(page.locator('#panel-title')).toHaveText(expected[2]);
    await expect(page.locator('#pos')).toHaveText(`3 of ${projects.length}`);

    // At the oldest end, Next stops and Prev walks back towards the newest.
    await page.keyboard.press('Escape');
    await page.locator('.tile').last().click();
    await expect(page.locator('#panel-title')).toHaveText(expected.at(-1));
    await expect(page.locator('#next')).toBeDisabled();
    await expect(page.locator('#prev')).toHaveAttribute('aria-label', `Previous project tile: ${expected.at(-2)}`);

    await page.locator('#prev').click();
    await expect(page.locator('#panel-title')).toHaveText(expected.at(-2));
    await expect(page.locator('#next')).toBeEnabled();
  });

  test('one tab stop, and the arrow keys reach every tile in index order', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'keyboard model is viewport independent');

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    expect(await page.locator('.tile[tabindex="0"]').count()).toBe(1);

    await page.locator('.tile[tabindex="0"]').focus();
    await expect(page.locator('.tile').first()).toBeFocused();

    const focusedIndex = () => page.evaluate(() => Number(document.activeElement?.dataset?.index ?? -1));

    // Press ArrowRight for every remaining tile: focus must move one index at a
    // time and end on the last project, so no tile is unreachable.
    for (let index = 1; index < projects.length; index += 1) {
      await page.keyboard.press('ArrowRight');
      expect(await focusedIndex(), `ArrowRight from ${index - 1}`).toBe(index);
    }
    await expect(page.locator('#live')).toContainText(`Project ${projects.length} of ${projects.length}, ${expected.at(-1)}`);
    // The announcement carries language and commit band in words.
    await expect(page.locator('#live')).toContainText(`${projects.at(-1).language ?? 'unknown language'}, ${projects.at(-1).commitBandLabel}`);

    // ArrowRight at the end stays put rather than wrapping.
    await page.keyboard.press('ArrowRight');
    expect(await focusedIndex()).toBe(projects.length - 1);

    await page.keyboard.press('Home');
    expect(await focusedIndex()).toBe(0);
    await page.keyboard.press('End');
    expect(await focusedIndex()).toBe(projects.length - 1);
    await page.keyboard.press('Home');
    expect(await focusedIndex()).toBe(0);

    // Enter opens the panel; the roving tabindex follows the cursor.
    await page.keyboard.press('Enter');
    await expect(page.locator('#panel')).toHaveAttribute('data-open', 'true');
    await expect(page.locator('#panel-title')).toHaveText(expected[0]);

    await page.keyboard.press('Escape');
    await expect(page.locator('.tile').first()).toBeFocused();

    // Esc at the grid with no panel open leaves the grid for the header.
    await page.keyboard.press('Escape');
    await expect(page.locator('#wordmark')).toBeFocused();
  });

  test('the list view keeps the order and opens the same panel', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'list view verified once');

    await page.goto('/');
    await page.locator('#view-list').click();

    const rows = page.locator('.row');
    await expect(rows).toHaveCount(projects.length);
    const names = await rows.evaluateAll((all) => all.map((row) => row.getAttribute('aria-label').split(',')[0]));
    expect(names).toEqual(expected);

    await rows.nth(3).click();
    await expect(page.locator('#panel-title')).toHaveText(expected[3]);
    await page.keyboard.press('Escape');
    await expect(rows.nth(3)).toBeFocused();

    await page.locator('#view-tiles').click();
    await expect(page.locator('.tile')).toHaveCount(projects.length);
  });
});

test.describe('phone', () => {
  test('the treemap fits the phone with no horizontal overflow and a tap opens the sheet', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'phone-width behaviour');

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    // No horizontal scroll: the document is never wider than its viewport.
    const widths = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);

    const stage = await page.locator('#stage').boundingBox();
    const viewport = page.viewportSize();
    expect(stage.x).toBeGreaterThanOrEqual(-1);
    expect(stage.x + stage.width).toBeLessThanOrEqual(viewport.width + 1);

    await page.screenshot({ path: shot('04-phone-tiles.png'), fullPage: true });

    // Tap near a tile centre: the nearest-centre hit test resolves it.
    const target = await page.locator('.tile').nth(2).boundingBox();
    await page.touchscreen.tap(target.x + target.width / 2, target.y + target.height / 2);

    const panel = page.locator('#panel');
    await expect(panel).toHaveAttribute('data-open', 'true');
    await expect(page.locator('#panel-title')).toHaveText(expected[2]);
    await expect(page.locator('#panel-body .chip-language')).toHaveText(projects[2].language ?? 'Unknown');
    await expect(page.locator('#panel-body .chips')).toContainText(projects[2].commitBandLabel);

    const box = await panel.boundingBox();
    await settled(page);
    const settledBox = await panel.boundingBox();
    expect(box.width).toBeGreaterThan(viewport.width - 2);   // sheet, not drawer
    expect(settledBox.y + settledBox.height).toBeLessThanOrEqual(viewport.height + 1);
    expect(settledBox.height).toBeLessThanOrEqual(viewport.height * 0.85 + 1);

    // The stepper is the primary way to read along the treemap on a phone.
    await page.locator('#next').click();
    await expect(page.locator('#panel-title')).toHaveText(expected[3]);

    await page.locator('#panel-close').click();
    await expect(panel).toHaveAttribute('data-open', 'false');
  });

  test('the list view is one keystroke away on a phone too', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'phone-width behaviour');

    await page.goto('/');
    await page.locator('#view-list').click();
    await expect(page.locator('.row')).toHaveCount(projects.length);
  });
});

test.describe('states', () => {
  test('the loading state reserves the square stage without drawing tiles', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'viewport independent; one run is enough');

    await page.route('**/data/repos.json', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    });

    await page.goto('/');
    await expect(page.locator('#stage')).toHaveAttribute('data-loading', 'true');
    await expect(page.locator('.tile')).toHaveCount(0);
    await expect(page.locator('#stage svg')).toHaveCount(0);   // no lattice behind the tiles
    const box = await page.locator('#stage').boundingBox();
    expect(Math.round(box.width)).toBe(Math.round(box.height));

    await expect(page.locator('.tile')).toHaveCount(projects.length);
    await expect(page.locator('#stage')).toHaveAttribute('data-loading', 'false');
    const after = await page.locator('#stage').boundingBox();
    expect(after.y).toBeCloseTo(box.y, 0);
    expect(after.height).toBeCloseTo(box.height, 0);
  });

  test('a failed data load shows the error copy and a working retry', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'viewport independent; one run is enough');

    let fail = true;
    await page.route('**/data/repos.json', (route) => (fail
      ? route.fulfill({ status: 500, body: 'nope' })
      : route.continue()));

    await page.goto('/');
    await expect(page.locator('#state-title')).toHaveText("The project list didn't load");
    await expect(page.locator('#state-body')).toContainText('Run pnpm data and rebuild.');
    await expect(page.locator('#stage')).toBeHidden();

    fail = false;
    await page.locator('#state-retry').click();
    await expect(page.locator('.tile')).toHaveCount(projects.length);
    await expect(page.locator('#state')).toBeHidden();
  });

  test('zero projects shows the empty copy, not an empty stage', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'viewport independent; one run is enough');

    await page.route('**/data/repos.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));

    await page.goto('/');
    await expect(page.locator('#state-title')).toHaveText('No projects yet');
    await expect(page.locator('#state-link')).toBeVisible();
    await expect(page.locator('#stage')).toBeHidden();
    await expect(page.locator('#legend')).toBeHidden();
  });
});

test.describe('language colour and commit band', () => {
  /** WCAG contrast of two `rgb(r, g, b)` strings, computed in the page's own colour space. */
  const contrastOf = (a, b) => {
    const lum = (css) => {
      const [r, g, bl] = css.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
    };
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  test('tiles, list rows and the legend say the language and the commit band in words', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'markup is viewport independent');

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const tileLabels = await page.locator('.tile').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label')));
    tileLabels.forEach((label, index) => {
      const project = projects[index];
      expect(label, label).toContain(`, ${project.language ?? 'unknown language'},`);
      expect(label, label).toContain(`, ${project.commitBandLabel},`);
      expect(label, label).toContain(', pushed ');
    });

    await page.locator('#view-list').click();
    const rowLabels = await page.locator('.row').evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label')));
    expect(rowLabels).toEqual(tileLabels);
    const meta = await page.locator('.row-meta').evaluateAll((all) => all.map((node) => node.textContent));
    meta.forEach((text, index) => {
      expect(text).toContain(projects[index].language ?? 'Unknown');
      expect(text).toContain(projects[index].commitBandLabel);
    });

    // The language key stays with the list (its swatches need it); the area key goes with the canvas.
    await expect(page.locator('#legend-items')).toBeVisible();
    await expect(page.locator('#legend-sizes')).toBeHidden();

    // Swatches are decoration for assistive tech; the legend's words carry the information.
    expect(await page.locator('#legend .swatch[aria-hidden="true"]').count()).toBe(categories.length);
  });

  test('the panel states language and commit band, and keeps the push date as information', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'markup is viewport independent');

    await page.goto('/');
    await page.locator('.tile').nth(3).click();
    const body = page.locator('#panel-body');
    await expect(body.locator('.chip-language')).toHaveText(projects[3].language ?? 'Unknown');
    await expect(body.locator('.chips')).toContainText(projects[3].commitBandLabel);
    await expect(body.locator('.panel-meta')).toContainText('Commits');
    await expect(body.locator('.panel-meta')).toContainText(projects[3].commitBandLabel);
    await expect(body.locator('.panel-when')).toContainText(/^pushed /);
  });

  for (const scheme of ['light', 'dark']) {
    test(`${scheme}: colour follows the language, legend and tiles agree, labels and page contrast hold`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'verified once per scheme');

      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/');
      await expect(page.locator('.tile')).toHaveCount(projects.length);

      const paint = await page.evaluate(() => {
        const page = getComputedStyle(document.body).backgroundColor;
        const tiles = [...document.querySelectorAll('.tile')].map((tile) => ({
          bg: getComputedStyle(tile).backgroundColor,
          ink: getComputedStyle(tile).color,
          dashed: getComputedStyle(tile).borderTopStyle === 'dashed',
        }));
        const swatches = [...document.querySelectorAll('#legend-items .swatch')].map((swatch) => ({
          bg: getComputedStyle(swatch).backgroundColor,
          dashed: getComputedStyle(swatch).borderTopStyle === 'dashed',
        }));
        return { page, tiles, swatches };
      });

      // Whatever the scheme, language and band are still in the accessible name.
      const labels = await page.locator('.tile').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label')));
      labels.forEach((label, index) => {
        expect(label, label).toContain(`, ${projects[index].language ?? 'unknown language'},`);
        expect(label, label).toContain(`, ${projects[index].commitBandLabel},`);
      });

      // Same category, same paint; and each category's tiles match its legend swatch.
      const byCategory = new Map();
      projects.forEach((project, index) => {
        const key = project.languageCategory;
        byCategory.set(key, [...(byCategory.get(key) ?? []), paint.tiles[index]]);
      });
      categories.forEach((category, index) => {
        const tiles = byCategory.get(category.name);
        expect(tiles.length, category.name).toBe(category.count);
        for (const tile of tiles) {
          expect(tile.bg, `${category.name} tile`).toBe(paint.swatches[index].bg);
          expect(tile.dashed, `${category.name} tile outline`).toBe(paint.swatches[index].dashed);
        }
      });

      // Every category is its own colour, and Unknown is outlined where Other is solid.
      const fills = categories.map((_, index) => paint.swatches[index].bg);
      expect(new Set(fills).size).toBe(categories.length);
      const other = categories.findIndex((category) => category.name === 'Other');
      const unknown = categories.findIndex((category) => category.name === 'Unknown');
      expect(other).toBeGreaterThanOrEqual(0);
      expect(unknown).toBeGreaterThanOrEqual(0);
      expect(paint.swatches[unknown].dashed).toBe(true);
      expect(paint.swatches[other].dashed).toBe(false);

      // Label ink on every tile at 4.5:1; every filled tile against the page at 3:1.
      paint.tiles.forEach((tile, index) => {
        expect(contrastOf(tile.ink, tile.bg), `${projects[index].name} label contrast`).toBeGreaterThanOrEqual(4.5);
        if (!tile.dashed) expect(contrastOf(tile.bg, paint.page), `${projects[index].name} against the page`).toBeGreaterThanOrEqual(3);
      });

      await page.screenshot({ path: shot(`05-desktop-${scheme}-language.png`), fullPage: true });
    });
  }
});

test.describe('scheme and motion', () => {
  test('dark scheme paints the same treemap', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'verified once');

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    // The stage is still filled edge to edge in the dark scheme.
    const geometry = await readGeometry(page);
    const right = Math.max(...geometry.tiles.map((tile) => tile.x + tile.w));
    expect(Math.abs(right - geometry.width)).toBeLessThan(SAME_EDGE);
  });

  test('reduced motion drops the transitions', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'media query is viewport independent');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const transition = await page.locator('.tile').first().evaluate((tile) => getComputedStyle(tile).transitionDuration);
    expect(['0s', '0.06s', '60ms']).toContain(transition);
  });
});
