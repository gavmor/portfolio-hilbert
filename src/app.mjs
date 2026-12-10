/**
 * The portfolio page (gavmor/portfolio-hilbert#1).
 *
 * Loads the generated `data/repos.json`, lays the records out along a Hilbert
 * curve with `lib/hilbert-layout.mjs`, and implements the interactions,
 * accessibility model and responsive behaviour specified in `docs/design.md`.
 *
 * No framework, no bundler, no runtime GitHub calls: one JSON file, three
 * system font stacks, and the curve geometry delegated to `hilbert-curve`
 * through the layout module.
 */

import { layoutItems, curveCells } from '../lib/hilbert-layout.mjs';
import { toProjects, bandCounts, relDate, absDate, formatSize, BAND_LABELS } from './derive.mjs';

const DATA_URL = './data/repos.json';
const META_URL = './data/repos.meta.json';
const GAP = 4;                    // §4: 4px gutter, the module's `gap`
const SKELETON_ORDER = 4;         // §12: the skeleton is a 16×16 lattice
const SINGLE_CANVAS_MAX = 240;    // §12: a one-project page is a 240px tile
const TOOLTIP_DELAY = 120;        // §8
const SHEET_DRAG_DISMISS = 96;    // §9

const el = {
  stage: document.getElementById('stage'),
  svg: document.getElementById('svg'),
  shimmer: document.getElementById('shimmer'),
  grid: document.getElementById('grid'),
  legend: document.getElementById('legend'),
  legendItems: document.getElementById('legend-items'),
  caption: document.getElementById('caption'),
  list: document.getElementById('list'),
  tooltip: document.getElementById('tip'),
  live: document.getElementById('live'),
  status: document.getElementById('status'),
  state: document.getElementById('state'),
  stateTitle: document.getElementById('state-title'),
  stateBody: document.getElementById('state-body'),
  stateRetry: document.getElementById('state-retry'),
  stateLink: document.getElementById('state-link'),
  panel: document.getElementById('panel'),
  panelTitle: document.getElementById('panel-title'),
  panelBody: document.getElementById('panel-body'),
  panelClose: document.getElementById('panel-close'),
  sheetHandle: document.getElementById('sheet-handle'),
  prev: document.getElementById('prev'),
  next: document.getElementById('next'),
  pos: document.getElementById('pos'),
  scrim: document.getElementById('scrim'),
  toggle: document.getElementById('toggle'),
  viewTiles: document.getElementById('view-tiles'),
  viewList: document.getElementById('view-list'),
  wordmark: document.getElementById('wordmark'),
};

const desktop = matchMedia('(min-width: 900px)');
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');

const state = {
  status: 'loading',    // loading | ready | empty | error
  projects: [],
  meta: null,
  layout: null,
  tiles: [],            // { li, button } per project index
  rows: [],             // list-row buttons per project index
  cursor: 0,            // roving tabindex position
  selected: null,       // index of the project shown in the panel
  opener: null,         // element focus returns to when the panel closes
  view: 'tiles',
  tileSize: 0,
  openedAt: 0,          // guards against the ghost click that follows a tap
};

/* ---------- small helpers ---------- */

const round = (value) => Number(value.toFixed(3));

function svgNode(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

function announce(message) {
  // Clear first so an identical string is re-announced (SRs ignore no-op updates).
  el.live.textContent = '';
  el.live.textContent = message;
}

function setStatus(message) {
  el.status.textContent = message;
}

const accountFor = (project) => `${project.name}, ${project.language || 'unknown language'}, pushed ${relDate(project.ageDays)}, ${project.visibility}`;

const visibilityLabel = (project) => (project.visibility === 'private' ? 'Private' : 'Public');

/* ---------- the canvas ---------- */

function canvasWidth() {
  const width = el.stage.clientWidth;
  if (!width) return 0;
  return state.projects.length === 1 ? Math.min(width, SINGLE_CANVAS_MAX) : width;
}

/**
 * Draw the curve and the cells that hold no project: the tail of the curve,
 * outlined, per §4.1 / §4.2. The skeleton variant fills them instead (§12).
 */
function drawCanvas({ order, width, size, gap, filled, skeleton = false }) {
  const cells = curveCells(order);
  const pitch = size + gap;
  const fragment = document.createDocumentFragment();

  const centres = cells.map((cell) => `${round(cell.x * pitch + size / 2)} ${round(cell.y * pitch + size / 2)}`);
  const d = centres.map((point, index) => `${index === 0 ? 'M' : 'L'}${point}`).join(' ');
  fragment.appendChild(svgNode('path', { d, class: 'curve-line' }));

  for (const cell of cells.slice(filled)) {
    fragment.appendChild(svgNode('rect', {
      x: round(cell.x * pitch),
      y: round(cell.y * pitch),
      width: round(size),
      height: round(size),
      rx: 2,
      class: skeleton ? 'skeleton-cell' : 'empty-cell',
    }));
  }

  el.svg.setAttribute('viewBox', `0 0 ${round(width)} ${round(width)}`);
  el.svg.replaceChildren(fragment);
}

function drawSkeleton() {
  const width = canvasWidth();
  if (!width) return;
  const side = 2 ** SKELETON_ORDER;
  const size = (width - GAP * (side - 1)) / side;
  drawCanvas({ order: SKELETON_ORDER, width, size, gap: GAP, filled: 0, skeleton: true });
}

/* ---------- rendering ---------- */

function renderAll() {
  const width = canvasWidth();
  if (!width) return;

  state.layout = layoutItems(state.projects, { width, gap: GAP });
  drawCanvas({
    order: state.layout.order,
    width: state.layout.width,
    size: state.layout.size,
    gap: state.layout.gap,
    filled: state.projects.length,
  });

  buildTiles();
  paintGeometry();
  buildList();
  paintLegend();
  paintCaption();
}

/** Geometry-only repaint for resizes: no DOM rebuild, so focus and hover survive. */
function relayout() {
  const width = canvasWidth();
  if (!width || !state.projects.length) return;

  state.layout = layoutItems(state.projects, { width, gap: GAP });
  drawCanvas({
    order: state.layout.order,
    width: state.layout.width,
    size: state.layout.size,
    gap: state.layout.gap,
    filled: state.projects.length,
  });
  paintGeometry();
}

function buildTiles() {
  const fragment = document.createDocumentFragment();

  state.tiles = state.projects.map((project, index) => {
    const li = node('li');
    li.setAttribute('aria-posinset', String(index + 1));
    li.setAttribute('aria-setsize', String(state.projects.length));

    const button = node('button', 'tile');
    button.type = 'button';
    button.dataset.index = String(index);
    button.dataset.band = String(project.band);
    button.dataset.featured = String(project.featured === true);
    button.dataset.fork = String(project.fork === true);
    button.dataset.selected = 'false';
    button.tabIndex = index === state.cursor ? 0 : -1;
    button.setAttribute('aria-label', accountFor(project));

    li.appendChild(button);
    fragment.appendChild(li);
    return { li, button };
  });

  el.grid.replaceChildren(fragment);
  el.grid.hidden = false;
}

function paintGeometry() {
  const { cells, size } = state.layout;
  const showMonogram = size >= 44;
  const radius = size < 26 ? '2px' : 'var(--radius-tile)';
  const fontSize = `${round(Math.min(13, Math.max(10, size * 0.23)))}px`;

  state.tileSize = size;

  for (const { li, button } of state.tiles) {
    const cell = cells[Number(button.dataset.index)];
    const left = round(cell.x);
    const top = round(cell.y);
    const side = round(size);

    li.style.left = `${left}px`;
    li.style.top = `${top}px`;
    li.style.width = `${side}px`;
    li.style.height = `${side}px`;

    button.style.borderRadius = radius;
    button.style.fontSize = fontSize;

    const monogram = button.firstElementChild;
    if (showMonogram && !monogram) {
      const span = node('span', 'monogram', button.getAttribute('aria-label').charAt(0).toUpperCase());
      span.setAttribute('aria-hidden', 'true');
      button.appendChild(span);
    } else if (!showMonogram && monogram) {
      monogram.remove();
    }
  }
}

function buildList() {
  const fragment = document.createDocumentFragment();

  state.rows = state.projects.map((project, index) => {
    const li = node('li');
    const button = node('button', 'row');
    button.type = 'button';
    button.dataset.index = String(index);
    button.setAttribute('aria-label', accountFor(project));

    const swatch = node('span', `swatch swatch-${project.band}`);
    swatch.setAttribute('aria-hidden', 'true');
    swatch.style.background = `var(--cell-${project.band})`;

    const main = node('span', 'row-main');
    main.appendChild(node('span', 'row-name', project.name));
    main.appendChild(node('span', 'row-desc', project.description || 'No description yet.'));

    const meta = node('span', 'row-meta');
    meta.appendChild(document.createTextNode(project.language || 'Unknown'));
    meta.appendChild(document.createElement('br'));
    meta.appendChild(document.createTextNode(relDate(project.ageDays)));

    button.append(swatch, main, meta);
    li.appendChild(button);
    fragment.appendChild(li);
    return button;
  });

  el.list.replaceChildren(fragment);
}

function paintLegend() {
  const counts = bandCounts(state.projects);
  const fragment = document.createDocumentFragment();

  counts.forEach((count, index) => {
    const band = index + 1;
    const li = node('li');

    // The visual label is decoration; the sentence is what a screen reader reads (§4.4).
    const swatch = node('span', 'swatch');
    swatch.setAttribute('aria-hidden', 'true');
    swatch.style.background = `var(--cell-${band})`;

    const label = node('span', 'legend-label', BAND_LABELS[index]);
    label.setAttribute('aria-hidden', 'true');

    const countNode = node('span', 'legend-count', String(count));
    countNode.setAttribute('aria-hidden', 'true');

    const sentence = node('span', 'sr-only', `${BAND_LABELS[index]}: ${count} project${count === 1 ? '' : 's'}`);

    li.append(swatch, label, countNode, sentence);
    fragment.appendChild(li);
  });

  el.legendItems.replaceChildren(fragment);
  el.legend.hidden = false;
}

function paintCaption() {
  const stamp = state.meta?.generated_at ?? state.projects[0]?.pushed_at;
  const asOf = stamp ? ` · data as of ${absDate(stamp)}` : '';
  el.caption.textContent = `${state.projects.length} project${state.projects.length === 1 ? '' : 's'}${asOf}`;
}

/* ---------- states (§12) ---------- */

function showLoading() {
  state.status = 'loading';
  el.stage.hidden = false;
  el.stage.dataset.loading = 'true';
  el.grid.hidden = true;
  el.legend.hidden = true;
  el.list.hidden = true;
  el.toggle.hidden = true;
  el.state.hidden = true;
  setStatus('Loading projects…');
  drawSkeleton();
}

function showReady() {
  state.status = 'ready';
  el.stage.hidden = false;
  el.stage.dataset.loading = 'false';
  el.state.hidden = true;
  el.toggle.hidden = false;
  el.list.hidden = state.view !== 'list';
  setStatus(`${state.projects.length} projects loaded`);
  renderAll();
}

function showEmptyState() {
  state.status = 'empty';
  el.stage.hidden = true;
  el.legend.hidden = true;
  el.list.hidden = true;
  el.toggle.hidden = true;
  el.state.hidden = false;

  el.stateTitle.textContent = 'No projects yet';
  el.stateBody.textContent = 'This page reads data/repos.json, which is generated from GitHub. Nothing public was found this time.';
  el.stateRetry.hidden = true;
  el.stateLink.hidden = false;
  el.stateLink.textContent = 'See the data pipeline ↗';
  setStatus('No projects yet');
}

function showErrorState(detail) {
  state.status = 'error';
  el.stage.hidden = true;
  el.legend.hidden = true;
  el.list.hidden = true;
  el.toggle.hidden = true;
  el.state.hidden = false;

  el.stateTitle.textContent = "The project list didn't load";
  el.stateBody.textContent = 'The data file is generated at build time. Run pnpm data and rebuild.';
  el.stateRetry.hidden = false;
  el.stateLink.hidden = true;
  setStatus(`The project list didn't load: ${detail}`);
}

/* ---------- data ---------- */

async function load() {
  showLoading();
  try {
    const [dataResponse, metaResponse] = await Promise.all([
      fetch(DATA_URL, { cache: 'no-cache' }),
      fetch(META_URL, { cache: 'no-cache' }).catch(() => null),
    ]);

    if (!dataResponse.ok) throw new Error(`data/repos.json responded ${dataResponse.status}`);
    const records = await dataResponse.json();
    if (!Array.isArray(records)) throw new Error('data/repos.json is not an array');

    state.meta = metaResponse?.ok ? await metaResponse.json() : null;
    state.projects = toProjects(records, Date.now());
    state.cursor = Math.min(state.cursor, Math.max(0, state.projects.length - 1));

    if (state.projects.length === 0) {
      showEmptyState();
      return;
    }

    el.stage.classList.toggle('is-single', state.projects.length === 1);
    showReady();
  } catch (error) {
    // Never print a stack trace into the page (§12); the console keeps the detail.
    console.error('[portfolio] could not load the project data', error);
    showErrorState(error.message);
  }
}

/* ---------- tooltip (§8) ---------- */

let tooltipTimer = 0;

function showTooltip(button) {
  const project = state.projects[Number(button.dataset.index)];
  if (!project) return;

  el.tooltip.querySelector('.tip-name').textContent = project.name;

  const description = el.tooltip.querySelector('.tip-desc');
  description.textContent = project.description || 'No description yet.';
  description.classList.toggle('is-empty', !project.description);

  el.tooltip.querySelector('.tip-meta').textContent =
    `${project.language || 'Unknown'} · pushed ${relDate(project.ageDays)} · ${visibilityLabel(project)}`;

  el.tooltip.dataset.open = 'true';

  const rect = button.getBoundingClientRect();
  const width = el.tooltip.offsetWidth;
  const height = el.tooltip.offsetHeight;

  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.min(Math.max(8, left), window.innerWidth - width - 8);

  let top = rect.top - height - 8;
  if (top < 8) top = rect.bottom + 8;          // flip below when the top would clip

  el.tooltip.style.left = `${Math.round(left)}px`;
  el.tooltip.style.top = `${Math.round(top)}px`;
}

function hideTooltip() {
  clearTimeout(tooltipTimer);
  el.tooltip.dataset.open = 'false';
}

el.grid.addEventListener('pointerover', (event) => {
  if (event.pointerType !== 'mouse' || !finePointer.matches) return;
  const button = event.target.closest('.tile');
  if (!button || state.tileSize < 28) return;
  clearTimeout(tooltipTimer);
  tooltipTimer = setTimeout(() => showTooltip(button), TOOLTIP_DELAY);
});

el.grid.addEventListener('pointerout', (event) => {
  if (event.pointerType !== 'mouse') return;
  hideTooltip();
});

el.grid.addEventListener('focusout', hideTooltip);
window.addEventListener('scroll', hideTooltip, { passive: true });

/* ---------- detail panel (§9) ---------- */

function chip(text, className) {
  return node('span', className ? `chip ${className}` : 'chip', text);
}

function fillPanel(project, index) {
  el.panelTitle.textContent = project.name;

  const body = document.createDocumentFragment();

  const chips = node('div', 'chips');
  chips.appendChild(chip(project.language || 'Unknown'));
  if (project.visibility === 'private') chips.appendChild(chip('Private', 'is-private'));
  if (project.stars > 0) chips.appendChild(chip(`★ ${project.stars}`));
  if (project.archived) chips.appendChild(chip('Archived'));
  if (project.fork) chips.appendChild(chip('Fork'));
  body.appendChild(chips);

  body.appendChild(node('p', 'panel-when', `pushed ${relDate(project.ageDays)} · ${absDate(project.pushed_at)}`));

  const description = node('p', project.description ? 'panel-prose' : 'panel-prose is-empty');
  description.textContent = project.description || 'No description on GitHub yet.';
  body.appendChild(description);

  if (typeof project.readme_excerpt === 'string' && project.readme_excerpt.trim()) {
    const section = node('section', 'panel-readme');
    section.appendChild(node('h3', null, 'README'));
    for (const paragraph of project.readme_excerpt.split(/\n{2,}/).slice(0, 3)) {
      section.appendChild(node('p', null, paragraph.trim()));
    }
    if (project.html_url) {
      const link = node('a', null, 'Read the README ↗');
      link.href = `${project.html_url}#readme`;
      link.rel = 'noopener';
      section.appendChild(link);
    }
    body.appendChild(section);
  }

  if (Array.isArray(project.screenshots) && project.screenshots.length) {
    const shots = node('ul', 'shots');
    for (const shot of project.screenshots) {
      // An image without alt text is dropped, not shipped (§9).
      if (!shot?.src || !shot?.alt) continue;
      const li = node('li');
      const img = node('img');
      img.src = shot.src;
      img.alt = shot.alt;
      img.loading = 'lazy';
      li.appendChild(img);
      shots.appendChild(li);
    }
    if (shots.childElementCount) body.appendChild(shots);
  }

  const actions = node('div', 'actions');
  if (project.html_url) {
    const repository = node('a', null, 'Repository ↗');
    repository.href = project.html_url;
    repository.rel = 'noopener';
    actions.appendChild(repository);
  }
  const liveUrl = project.live_url || project.homepage;
  if (liveUrl) {
    const live = node('a', null, 'Live site ↗');
    live.href = liveUrl;
    live.rel = 'noopener';
    actions.appendChild(live);
  }
  if (actions.childElementCount) body.appendChild(actions);

  const meta = node('dl', 'panel-meta');
  if (Array.isArray(project.topics) && project.topics.length) {
    const row = node('div');
    row.appendChild(node('dt', null, 'Topics'));
    const values = node('dd');
    values.textContent = project.topics.slice(0, 5).join(' · ');
    row.appendChild(values);
    meta.appendChild(row);
  }
  const facts = node('div');
  facts.appendChild(node('dt', null, 'Created'));
  const factsValue = node('dd', null, `${absDate(project.created_at)} · ${formatSize(project.size)}`);
  facts.appendChild(factsValue);
  meta.appendChild(facts);
  body.appendChild(meta);

  el.panelBody.replaceChildren(body);

  el.pos.textContent = `${index + 1} of ${state.projects.length}`;

  const previous = state.projects[index - 1];
  const next = state.projects[index + 1];
  el.prev.disabled = !previous;
  el.next.disabled = !next;
  el.prev.setAttribute('aria-label', previous ? `Previous project: ${previous.name}` : 'Previous project');
  el.next.setAttribute('aria-label', next ? `Next project: ${next.name}` : 'Next project');
}

function paintSelection() {
  for (const { button } of state.tiles) {
    button.dataset.selected = String(Number(button.dataset.index) === state.selected);
  }
}

function openPanel(index, { opener = null, focus = true } = {}) {
  const project = state.projects[index];
  if (!project) return;

  state.selected = index;
  state.opener = opener ?? document.activeElement;
  state.cursor = index;
  setCursorTabIndex(index);
  hideTooltip();

  fillPanel(project, index);

  el.panel.dataset.open = 'true';
  state.openedAt = Date.now();
  // Force the style flush so `visibility: visible` is in effect before focus()
  // runs; focusing an element that is still computed `visibility: hidden` is a
  // silent no-op and would leave focus on the tile.
  void el.panel.offsetWidth;

  const narrow = !desktop.matches;
  syncSheet(narrow);

  paintSelection();
  if (focus) el.panelTitle.focus({ preventScroll: true });

  announce(`Project ${index + 1} of ${state.projects.length}, ${project.name}, ${project.language || 'unknown language'}, pushed ${relDate(project.ageDays)}`);
}

function closePanel({ returnFocus = true } = {}) {
  const previous = state.selected;
  state.selected = null;
  el.panel.dataset.open = 'false';
  el.panel.style.transform = '';
  syncSheet(false);
  paintSelection();

  if (!returnFocus || previous == null) return;
  const target = state.opener instanceof HTMLElement && state.opener.isConnected
    ? state.opener
    : (state.view === 'list' ? state.rows[previous] : state.tiles[previous]?.button);
  target?.focus({ preventScroll: false });
  state.opener = null;
}

function syncSheet(narrow) {
  const open = el.panel.dataset.open === 'true' && narrow;
  el.scrim.hidden = !open;
  el.scrim.dataset.open = String(open);
  document.body.classList.toggle('is-sheet', open);
}

function stepPanel(delta) {
  if (state.selected == null) return;
  const target = state.selected + delta;
  if (target < 0 || target >= state.projects.length) return;
  // Focus stays on the stepper button; the panel body swaps in place (§9).
  openPanel(target, { opener: state.opener, focus: false });
}

el.panelClose.addEventListener('click', () => closePanel());
el.prev.addEventListener('click', () => stepPanel(-1));
el.next.addEventListener('click', () => stepPanel(1));

/**
 * Tapping a tile opens the sheet, which puts the scrim under the finger; the
 * browser then delivers the tap's synthesised click to the scrim, which would
 * close the panel it just opened. Ignore scrim clicks for a moment after open.
 */
el.scrim.addEventListener('click', () => {
  if (Date.now() - state.openedAt < 400) return;
  closePanel();
});

desktop.addEventListener('change', () => {
  if (el.panel.dataset.open === 'true') syncSheet(!desktop.matches);
});

/* Sheet drag-to-dismiss (§9): handle drag down > 96px closes. */
let sheetDrag = null;

el.sheetHandle.addEventListener('pointerdown', (event) => {
  if (desktop.matches || el.panel.dataset.open !== 'true') return;
  sheetDrag = { from: event.clientY, moved: 0 };
  el.sheetHandle.setPointerCapture(event.pointerId);
});

el.sheetHandle.addEventListener('pointermove', (event) => {
  if (!sheetDrag) return;
  sheetDrag.moved = Math.max(0, event.clientY - sheetDrag.from);
  el.panel.style.transform = `translateY(${sheetDrag.moved}px)`;
});

function endSheetDrag() {
  if (!sheetDrag) return;
  const { moved } = sheetDrag;
  sheetDrag = null;
  el.panel.style.transform = '';
  if (moved > SHEET_DRAG_DISMISS) closePanel();
}

el.sheetHandle.addEventListener('pointerup', endSheetDrag);
el.sheetHandle.addEventListener('pointercancel', endSheetDrag);

/* ---------- grid interaction: click, tap, keyboard (§10, §11) ---------- */

function setCursorTabIndex(index) {
  for (const { button } of state.tiles) {
    button.tabIndex = Number(button.dataset.index) === index ? 0 : -1;
  }
}

function moveCursor(index) {
  const clamped = Math.max(0, Math.min(state.projects.length - 1, index));
  state.cursor = clamped;
  setCursorTabIndex(clamped);
  const button = state.tiles[clamped]?.button;
  button?.focus();
  const project = state.projects[clamped];
  if (project) {
    announce(`Project ${clamped + 1} of ${state.projects.length}, ${project.name}, ${project.language || 'unknown language'}, pushed ${relDate(project.ageDays)}`);
  }
}

/* A tap that misses a 16px tile is resolved to the nearest cell centre, so no
 * tap is ever a dead zone (§11.1). Mouse users get the tile they clicked. */
let coarseHandledAt = 0;

el.stage.addEventListener('pointerup', (event) => {
  if (finePointer.matches || state.status !== 'ready' || !state.layout) return;
  const rect = el.stage.getBoundingClientRect();
  const px = event.clientX - rect.left;
  const py = event.clientY - rect.top;
  const { cells, size } = state.layout;

  let best = 0;
  let bestDistance = Infinity;
  cells.forEach((cell, index) => {
    const dx = cell.x + size / 2 - px;
    const dy = cell.y + size / 2 - py;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  });

  coarseHandledAt = Date.now();
  const opener = state.tiles[best]?.button ?? null;
  if (state.selected === best) closePanel({ returnFocus: false });
  else openPanel(best, { focus: false, opener });
});

el.grid.addEventListener('click', (event) => {
  if (Date.now() - coarseHandledAt < 400) return;    // already resolved as a touch
  const button = event.target.closest('.tile');
  if (!button) return;
  const index = Number(button.dataset.index);
  if (state.selected === index) closePanel({ returnFocus: false });
  else openPanel(index, { opener: button });
});

el.grid.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const button = event.target.closest('.tile');
  if (!button) return;
  const index = Number(button.dataset.index);

  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowDown':
      event.preventDefault();
      moveCursor(index + 1);
      break;
    case 'ArrowLeft':
    case 'ArrowUp':
      event.preventDefault();
      moveCursor(index - 1);
      break;
    case 'Home':
      event.preventDefault();
      moveCursor(0);
      break;
    case 'End':
      event.preventDefault();
      moveCursor(state.projects.length - 1);
      break;
    default:
      break;      // Enter / Space open the panel through the native button click
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  hideTooltip();
  if (el.panel.dataset.open === 'true') {
    event.preventDefault();
    closePanel();
    return;
  }
  if (el.grid.contains(document.activeElement)) {
    event.preventDefault();
    state.cursor = Number(document.activeElement.dataset.index ?? state.cursor);
    el.wordmark.focus();
  }
});

/* ---------- list view (§10.1) ---------- */

function setView(view) {
  state.view = view;
  const list = view === 'list';
  el.viewList.setAttribute('aria-pressed', String(list));
  el.viewTiles.setAttribute('aria-pressed', String(!list));
  el.stage.hidden = list;
  el.list.hidden = !list;
  el.legend.classList.toggle('is-list', list);
  if (!list) relayout();
}

el.viewTiles.addEventListener('click', () => setView('tiles'));
el.viewList.addEventListener('click', () => setView('list'));

el.list.addEventListener('click', (event) => {
  const row = event.target.closest('.row');
  if (!row) return;
  const index = Number(row.dataset.index);
  if (state.selected === index) closePanel({ returnFocus: false });
  else openPanel(index, { opener: row });
});

/* ---------- resize ---------- */

let resizeFrame = 0;
const observer = new ResizeObserver(() => {
  if (state.status !== 'ready' || state.view !== 'tiles') return;
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    if (state.layout && Math.abs(state.layout.width - canvasWidth()) < 1) return;
    relayout();
  });
});
observer.observe(el.stage);

/* ---------- boot ---------- */

el.stateRetry.addEventListener('click', () => {
  load();
});

load();
