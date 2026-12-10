import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';

import { layoutItems, curveCells } from '../lib/hilbert-layout.mjs';
import { toProjects, bandCounts } from '../src/derive.mjs';

/**
 * Browser verification for issue #1's acceptance list: every project renders,
 * the Hilbert order is the data order, hover / click / keyboard / phone-width
 * all behave, and no private or forked repo is reachable.
 *
 * Screenshots land in docs/verify/ and are committed with the change.
 */

const records = JSON.parse(readFileSync(new URL('../data/repos.json', import.meta.url), 'utf8'));
const projects = toProjects(records, Date.now());
const expected = projects.map((project) => project.name);

mkdirSync(new URL('../docs/verify/', import.meta.url), { recursive: true });
const shot = (name) => new URL(`../docs/verify/${name}`, import.meta.url).pathname;

/** Wait for the open transition to finish before measuring or screenshotting. */
const settled = (page) => page.waitForFunction(() => {
  const panel = document.getElementById('panel');
  return panel.dataset.open === 'true' && getComputedStyle(panel).transform === 'none';
});

test.describe('the page renders the data', () => {
  test('every project from data/repos.json has a tile on the curve', async ({ page }, testInfo) => {
    const errors = [];
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const names = await page.locator('.tile').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label').split(',')[0]));
    expect(names).toEqual(expected);

    const layout = await page.evaluate(() => {
      const stage = document.getElementById('stage').getBoundingClientRect();
      const svg = document.getElementById('svg');
      const path = svg.querySelector('path.curve-line');
      return {
        width: stage.width,
        emptyCells: svg.querySelectorAll('rect.empty-cell').length,
        pathPoints: (path?.getAttribute('d')?.match(/[ML]/g) ?? []).length,
        caption: document.getElementById('caption').textContent,
      };
    });

    // The lattice is the smallest Hilbert order that fits, and every cell of it
    // is either a project or a drawn empty cell.
    const expectedLayout = layoutItems(projects, { width: layout.width, gap: 4 });
    expect(layout.emptyCells).toBe(expectedLayout.cellCount - projects.length);
    expect(layout.pathPoints).toBe(expectedLayout.cellCount);

    // Order along the curve is the data order, not a re-sort.
    const order = await page.locator('.tile').evaluateAll((tiles) => tiles.map((tile) => Number(tile.dataset.index)));
    expect(order).toEqual([...order].sort((a, b) => a - b));

    // Geometry comes from the layout module: compare every tile rect with it.
    const rects = await page.locator('.curve > li').evaluateAll((items) => items.map((li) => {
      const rect = li.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width };
    }));
    const stageBox = await page.locator('#stage').boundingBox();
    rects.forEach((rect, index) => {
      const cell = expectedLayout.cells[index];
      expect(Math.abs(rect.x - (stageBox.x + cell.x))).toBeLessThan(1);
      expect(Math.abs(rect.y - (stageBox.y + cell.y))).toBeLessThan(1);
      expect(Math.abs(rect.width - cell.size)).toBeLessThan(1);
    });

    await expect(page.locator('#caption')).toContainText(`${projects.length} projects`);

    // Legend: five bands, counts that add up, each with a screen-reader sentence.
    const counts = bandCounts(projects);
    const legend = await page.locator('.legend-items li').evaluateAll((items) => items.map((li) => li.textContent));
    expect(legend).toHaveLength(5);
    legend.forEach((text, index) => {
      expect(text).toContain(`: ${counts[index]} project`);
    });
    expect(counts.reduce((a, b) => a + b, 0)).toBe(projects.length);

    expect(errors).toEqual([]);
    // The phone project has its own screenshot in the phone suite; keep this one
    // desktop-only so the two runs cannot overwrite each other.
    if (testInfo.project.name === 'desktop') {
      await page.screenshot({ path: shot('01-desktop-tiles.png'), fullPage: true });
    }
  });

  test('no private or forked repo is reachable from the page', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    expect(projects.filter((project) => project.visibility !== 'public')).toEqual([]);
    expect(projects.filter((project) => project.fork)).toEqual([]);

    const labels = await page.locator('.tile').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label')));
    for (const label of labels) {
      expect(label, label).toMatch(/, (public|private)$/);
      expect(label, label).not.toMatch(/, private$/);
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

  test('the Hilbert order holds: consecutive tiles are adjacent cells', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const cells = await page.locator('.curve > li').evaluateAll((items) => items.map((li) => ({
      x: Math.round(parseFloat(li.style.left)),
      y: Math.round(parseFloat(li.style.top)),
    })));
    const pitch = cells.length > 1 ? Math.abs(cells[1].x - cells[0].x) + Math.abs(cells[1].y - cells[0].y) : 0;
    expect(pitch).toBeGreaterThan(0);

    for (let index = 1; index < cells.length; index += 1) {
      const steps = (Math.abs(cells[index].x - cells[index - 1].x) + Math.abs(cells[index].y - cells[index - 1].y)) / pitch;
      expect(steps, `tile ${index} is not the next cell along the curve`).toBeCloseTo(1, 1);
    }
  });
});

test.describe('desktop interaction', () => {
  test('hover shows the tooltip with name, description, language, date and visibility', async ({ page, browserName }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'hover is a fine-pointer affordance');
    void browserName;

    await page.goto('/');
    await page.locator('.tile').first().hover();

    const tooltip = page.locator('#tip');
    await expect(tooltip).toHaveAttribute('data-open', 'true');
    await expect(tooltip).toHaveAttribute('aria-hidden', 'true');
    await expect(tooltip.locator('.tip-name')).toHaveText(projects[0].name);
    await expect(tooltip.locator('.tip-meta')).toContainText(projects[0].language ?? 'Unknown');
    await expect(tooltip.locator('.tip-meta')).toContainText(/pushed (today|yesterday|\d+ (days|months|years) ago|\d\.\d years ago)/);
    await expect(tooltip.locator('.tip-meta')).toContainText(/Public/);

    await page.screenshot({ path: shot('02-desktop-tooltip.png') });
  });

  test('a click opens the drawer without moving tiles, Esc closes it and restores focus', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'drawer geometry is desktop-only');

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const before = await page.locator('.curve > li').evaluateAll((items) => items.map((li) => li.getBoundingClientRect().x));
    await page.locator('.tile').nth(6).click();

    const panel = page.locator('#panel');
    await expect(panel).toHaveAttribute('data-open', 'true');
    await expect(page.locator('#panel-title')).toHaveText(expected[6]);
    await expect(page.locator('#panel-title')).toBeFocused();
    await expect(page.locator('#panel-body')).toContainText('Repository');
    await expect(page.locator('.tile').nth(6)).toHaveAttribute('data-selected', 'true');

    const after = await page.locator('.curve > li').evaluateAll((items) => items.map((li) => li.getBoundingClientRect().x));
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

  test('the steppers walk the curve and stop at the ends', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'stepper copy is the same on both, one run is enough');

    await page.goto('/');
    await page.locator('.tile').first().click();

    await expect(page.locator('#pos')).toHaveText(`1 of ${projects.length}`);
    await expect(page.locator('#prev')).toBeDisabled();
    await expect(page.locator('#next')).toHaveAttribute('aria-label', `Next project: ${expected[1]}`);

    await page.locator('#next').click();
    await expect(page.locator('#panel-title')).toHaveText(expected[1]);
    await expect(page.locator('#pos')).toHaveText(`2 of ${projects.length}`);
    await expect(page.locator('#prev')).toBeEnabled();

    await page.locator('#prev').click();
    await expect(page.locator('#panel-title')).toHaveText(expected[0]);
  });

  test('the grid is one tab stop and the arrows travel the curve', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'keyboard model is viewport independent');

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const tabbable = await page.locator('.tile[tabindex="0"]').count();
    expect(tabbable).toBe(1);

    await page.locator('.tile[tabindex="0"]').focus();
    await expect(page.locator('.tile').first()).toBeFocused();

    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.tile').nth(1)).toBeFocused();
    await expect(page.locator('#live')).toContainText(`Project 2 of ${projects.length}, ${expected[1]}`);

    await page.keyboard.press('End');
    await expect(page.locator('.tile').last()).toBeFocused();

    await page.keyboard.press('Home');
    await expect(page.locator('.tile').first()).toBeFocused();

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

    await page.screenshot({ path: shot('04-desktop-list.jpg'), fullPage: true, type: 'jpeg', quality: 78 });

    await rows.nth(3).click();
    await expect(page.locator('#panel-title')).toHaveText(expected[3]);
    await page.keyboard.press('Escape');
    await expect(rows.nth(3)).toBeFocused();

    await page.locator('#view-tiles').click();
    await expect(page.locator('.tile')).toHaveCount(projects.length);
  });
});

test.describe('phone', () => {
  test('the grid fits the phone and a tap opens the bottom sheet', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'phone-width behaviour');

    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: shot('06-phone-tiles.png'), fullPage: true });

    // Tap near a tile centre: the nearest-centre hit test resolves it.
    const target = await page.locator('.tile').nth(2).boundingBox();
    await page.touchscreen.tap(target.x + target.width / 2 + 2, target.y + target.height / 2 + 2);

    const panel = page.locator('#panel');
    await expect(panel).toHaveAttribute('data-open', 'true');
    await expect(page.locator('#panel-title')).toHaveText(expected[2]);

    const box = await panel.boundingBox();
    const viewport = page.viewportSize();
    await settled(page);
    const settledBox = await panel.boundingBox();
    expect(box.width).toBeGreaterThan(viewport.width - 2);   // sheet, not drawer
    expect(settledBox.y + settledBox.height).toBeLessThanOrEqual(viewport.height + 1);
    expect(settledBox.height).toBeLessThanOrEqual(viewport.height * 0.85 + 1);

    await page.screenshot({ path: shot('07-phone-sheet.png') });

    // The stepper is the primary way to read along the curve on a phone.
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
  test('the loading skeleton is the lattice itself and reserves the canvas box', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'viewport independent; one run is enough');

    await page.route('**/data/repos.json', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    });

    await page.goto('/');
    await expect(page.locator('#stage')).toHaveAttribute('data-loading', 'true');
    await expect(page.locator('#svg rect.skeleton-cell')).toHaveCount(256);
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

  test('zero projects shows the empty copy, not an empty lattice', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'viewport independent; one run is enough');

    await page.route('**/data/repos.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));

    await page.goto('/');
    await expect(page.locator('#state-title')).toHaveText('No projects yet');
    await expect(page.locator('#state-link')).toBeVisible();
    await expect(page.locator('#stage')).toBeHidden();
    await expect(page.locator('#legend')).toBeHidden();
  });
});

test.describe('scheme and motion', () => {
  test('dark scheme paints the same page', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'screenshot once');

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/');
    await expect(page.locator('.tile')).toHaveCount(projects.length);
    await page.screenshot({ path: shot('05-desktop-dark.png'), fullPage: true });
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
