"use strict";

const EMPTY_PIXEL = null;
const EXPORT_BACKGROUND = "#ffffff";
const HISTORY_LIMIT = 50;
const RECENT_COLOR_LIMIT = 8;
const RECENT_COLORS_KEY = "pixel-editor:recent-colors";
const PROJECT_PREFIX = "pixel-editor:project:";
const PROJECT_VERSION = 2;
const SETTINGS_KEY = "pixel-editor:settings";
const DEFAULT_SETTINGS = { theme: "system", background: "white" };
const SIZES = [16, 32];
const MIN_CANVAS_DISPLAY_SIZE = 240;
const MAX_CANVAS_DISPLAY_SIZE = 1200;
const CANVAS_DISPLAY_STEP = 24;
const HEX_COLOR = /^#[\da-f]{6}$/i;
const SHAPE_TOOLS = new Set(["line", "square", "circle"]);
const BRUSH_TOOLS = new Set(["pencil", "eraser", "line", "square"]);
const KEYBOARD_MOVES = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

const canvas = document.getElementById("canvas");
const context = canvas.getContext("2d");
const shapePreview = document.getElementById("shape-preview");
const previewContext = shapePreview.getContext("2d");
const canvasDisplay = document.getElementById("canvas-display");
const displayContext = canvasDisplay.getContext("2d", { alpha: false });
const compositeCanvas = document.createElement("canvas");
const compositeContext = compositeCanvas.getContext("2d", { alpha: false });
const board = document.getElementById("board");
const editor = board.closest(".editor");
const toolbar = document.querySelector(".site-header");
const canvasResize = document.getElementById("canvas-resize");
const canvasViewport = document.getElementById("canvas-viewport");
const zoomIn = document.getElementById("zoom-in");
const zoomOut = document.getElementById("zoom-out");
const zoomReset = document.getElementById("zoom-reset");
const panCanvas = document.getElementById("pan-canvas");
const keyboardCell = document.getElementById("keyboard-cell");
const canvasStatus = document.getElementById("canvas-status");
const undoButton = document.getElementById("undo");
const redoButton = document.getElementById("redo");
const clearButton = document.getElementById("clear");
const exportButton = document.getElementById("export");
const toolButtons = [...document.querySelectorAll("[data-tool]")];
const sizeButtons = [...document.querySelectorAll("[data-size]")];
const colorOptions = document.getElementById("color-options");
const colorToggle = document.getElementById("color-toggle");
const projectsOptions = document.getElementById("projects-options");
const projectsToggle = document.getElementById("projects-toggle");
const projectsRail = projectsToggle.parentElement;
const saveOptions = document.getElementById("save-options");
const saveToggle = document.getElementById("open-save");
const editorPanels = [
  [colorOptions, colorToggle],
  [projectsOptions, projectsToggle],
  [saveOptions, saveToggle],
];
const mobilePanels = window.matchMedia("(max-width: 640px), (pointer: coarse) and (max-height: 600px)");
const customColor = document.getElementById("custom-color");
const hexColor = document.getElementById("hex-color");
const hexColorError = document.getElementById("hex-color-error");
const recentColorSection = document.getElementById("recent-color-section");
const recentColorList = document.getElementById("recent-colors");
const activeToolIcon = document.getElementById("active-tool-icon");
const brushSize = document.getElementById("brush-size");
const circleRadius = document.getElementById("circle-radius");
const symmetryButtons = [...document.querySelectorAll("[data-symmetry-axis]")];

const saveForm = document.getElementById("save-form");
const saveButton = document.getElementById("save");
const saveError = document.getElementById("save-error");
const projectName = document.getElementById("project-name");
const projectList = document.getElementById("project-list");
const galleryEmpty = document.getElementById("gallery-empty");
const galleryStatus = document.getElementById("gallery-status");

const confirmDialog = document.getElementById("confirm-dialog");
const confirmTitle = document.getElementById("confirm-title");
const confirmMessage = document.getElementById("confirm-message");
const confirmButton = document.getElementById("confirm-action");

const settingsButton = document.getElementById("open-settings");
const settingsDialog = document.getElementById("settings-dialog");
const settingsOptions = [...settingsDialog.querySelectorAll('input[type="radio"]')];
const settingsStatus = document.getElementById("settings-status");
const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");

let size = SIZES[0];
let pixels = Array(size * size).fill(EMPTY_PIXEL);
let savedPixels = pixels.slice();
let activeTool = "pencil";
let activeColor = customColor.value;
let recentColors = readRecentColors();
let currentProject = null;
let stroke = null;
let canvasResizeDrag = null;
let mobileZoom = 1;
const canvasTouches = new Map();
let lastPinch = null;
let pendingTouchTool = null;
let displayFrame = null;
let keyboardShape = null;
let keyboardPosition = { x: 0, y: 0 };
let pendingConfirmation = null;
let settings = readSettings();

const undoHistory = [];
const redoHistory = [];

new ResizeObserver(() => {
  const { bottom, height } = toolbar.getBoundingClientRect();
  const saveControlTop = saveToggle.parentElement.getBoundingClientRect().top;
  editor.style.setProperty("--toolbar-height", height + "px");
  saveOptions.style.setProperty("--save-flyout-top", bottom - saveControlTop - 1 + "px");
}).observe(toolbar);
new ResizeObserver(scheduleCanvasDisplay).observe(board);
window.addEventListener("resize", scheduleCanvasDisplay);

function readSettings() {
  const preferences = { ...DEFAULT_SETTINGS };
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(SETTINGS_KEY));
  } catch {
    return preferences;
  }
  for (const option of settingsOptions) {
    if (stored?.[option.name] === option.value) {
      preferences[option.name] = option.value;
    }
  }
  return preferences;
}

function applySettings() {
  const { theme, background } = settings;
  const root = document.documentElement;
  root.dataset.theme = theme === "system" ? (systemTheme.matches ? "dark" : "light") : theme;
  root.dataset.canvasBackground = background;
  for (const option of settingsOptions) {
    option.checked = settings[option.name] === option.value;
  }
  scheduleCanvasDisplay();
}

function renderCanvasDisplay() {
  displayFrame = null;
  const { width, height } = board.getBoundingClientRect();
  const ratio = window.devicePixelRatio;
  const displayWidth = Math.max(1, Math.round(width * ratio));
  const displayHeight = Math.max(1, Math.round(height * ratio));
  if (canvasDisplay.width !== displayWidth || canvasDisplay.height !== displayHeight) {
    canvasDisplay.width = displayWidth;
    canvasDisplay.height = displayHeight;
  }

  const styles = getComputedStyle(board);
  compositeContext.fillStyle = styles.getPropertyValue("--drawing-background").trim();
  compositeContext.fillRect(0, 0, size, size);
  const checker = styles.getPropertyValue("--drawing-checker-color").trim();
  if (checker) {
    compositeContext.fillStyle = checker;
    for (let y = 0; y < size; y += 1) {
      for (let x = (y + 1) % 2; x < size; x += 2) {
        compositeContext.fillRect(x, y, 1, 1);
      }
    }
  }

  // Scale the checker, drawing, and shape preview as one bitmap so every cell shares the same edges.
  compositeContext.drawImage(canvas, 0, 0);
  compositeContext.drawImage(shapePreview, 0, 0);
  displayContext.imageSmoothingEnabled = false;
  displayContext.drawImage(compositeCanvas, 0, 0, displayWidth, displayHeight);

  const lineWidth = Math.max(1, Math.round(ratio));
  displayContext.fillStyle = styles.getPropertyValue("--drawing-grid").trim();
  for (let index = 1; index < size; index += 1) {
    const x = Math.round(index * displayWidth / size) - lineWidth;
    const y = Math.round(index * displayHeight / size) - lineWidth;
    displayContext.fillRect(x, 0, lineWidth, displayHeight);
    displayContext.fillRect(0, y, displayWidth, lineWidth);
  }
}

function scheduleCanvasDisplay() {
  if (displayFrame === null) {
    displayFrame = requestAnimationFrame(renderCanvasDisplay);
  }
}

function renderPixels(targetContext, colors, side) {
  targetContext.clearRect(0, 0, side, side);
  colors.forEach((color, index) => {
    if (color !== EMPTY_PIXEL) {
      targetContext.fillStyle = color;
      targetContext.fillRect(index % side, Math.floor(index / side), 1, 1);
    }
  });
}

function hasUnsavedChanges() {
  return pixels.some((color, index) => color !== savedPixels[index]);
}

function updateCanvasControls() {
  const isEmpty = pixels.every((color) => color === EMPTY_PIXEL);
  undoButton.disabled = undoHistory.length === 0;
  redoButton.disabled = redoHistory.length === 0;
  clearButton.disabled = isEmpty;
  saveButton.disabled = isEmpty;
  saveToggle.disabled = isEmpty;
  canvasStatus.classList.add("visually-hidden");
  if (hasUnsavedChanges()) {
    canvasStatus.textContent = "Несохранённые изменения";
  } else {
    canvasStatus.textContent = currentProject ? "Рисунок сохранён" : "Новый рисунок";
  }
}

function updateDrawing(before) {
  const changedPixel = pixels.findIndex((color, index) => color !== before[index]);
  if (changedPixel === -1) {
    return;
  }

  undoHistory.push(before);
  if (undoHistory.length > HISTORY_LIMIT) {
    undoHistory.shift();
  }
  redoHistory.length = 0;
  renderPixels(context, pixels, size);
  scheduleCanvasDisplay();
  updateCanvasControls();
  if (pixels[changedPixel] !== EMPTY_PIXEL) {
    rememberColor(pixels[changedPixel]);
  }
}

function restoreSnapshot(from, to) {
  if (from.length === 0 || stroke) {
    return;
  }

  to.push(pixels);
  pixels = from.pop();
  renderPixels(context, pixels, size);
  scheduleCanvasDisplay();
  updateCanvasControls();
}

function openDrawing(side, project = null) {
  size = side;
  currentProject = project;
  pixels = project ? project.pixels.slice() : Array(size * size).fill(EMPTY_PIXEL);
  savedPixels = pixels.slice();
  undoHistory.length = 0;
  redoHistory.length = 0;
  keyboardPosition = { x: 0, y: 0 };
  keyboardCell.hidden = true;
  keyboardShape = null;
  projectName.value = project ? project.name : "";
  projectName.setCustomValidity("");

  canvas.width = size;
  canvas.height = size;
  shapePreview.width = size;
  shapePreview.height = size;
  compositeCanvas.width = size;
  compositeCanvas.height = size;
  canvas.setAttribute("aria-label", "Холст " + size + " на " + size + " клеток");
  board.style.setProperty("--grid-size", size);
  for (const button of sizeButtons) {
    button.setAttribute("aria-pressed", Number(button.dataset.size) === size);
  }
  renderPixels(context, pixels, size);
  scheduleCanvasDisplay();
  updateCanvasControls();
}

function confirmAction(title, message, label, action) {
  confirmTitle.textContent = title;
  confirmMessage.textContent = message;
  confirmButton.textContent = label;
  pendingConfirmation = action;
  confirmDialog.showModal();
}

function leaveDrawing(title, label, action) {
  if (stroke) {
    return;
  }
  if (hasUnsavedChanges()) {
    confirmAction(title, "Несохранённые изменения текущего рисунка будут потеряны.", label, action);
  } else {
    action();
  }
}

function clampCell(position) {
  return Math.min(size - 1, Math.max(0, position));
}

function cellAt(event, clamp = false) {
  const bounds = canvas.getBoundingClientRect();
  const x = Math.floor((event.clientX - bounds.left) * size / bounds.width);
  const y = Math.floor((event.clientY - bounds.top) * size / bounds.height);
  if (clamp) {
    return { x: clampCell(x), y: clampCell(y) };
  }
  return x >= 0 && x < size && y >= 0 && y < size ? { x, y } : null;
}

function traceLine(start, end, paint) {
  let { x, y } = start;
  const deltaX = Math.abs(end.x - x);
  const deltaY = -Math.abs(end.y - y);
  const stepX = x < end.x ? 1 : -1;
  const stepY = y < end.y ? 1 : -1;
  let error = deltaX + deltaY;
  while (true) {
    paint(x, y);
    if (x === end.x && y === end.y) {
      break;
    }
    const doubledError = 2 * error;
    if (doubledError >= deltaY) {
      error += deltaY;
      x += stepX;
    }
    if (doubledError <= deltaX) {
      error += deltaX;
      y += stepY;
    }
  }
}

function forEachMirroredCell(x, y, symmetry, visit) {
  visit(x, y);
  if (symmetry === "vertical" || symmetry === "both") {
    visit(size - 1 - x, y);
  }
  if (symmetry === "horizontal" || symmetry === "both") {
    visit(x, size - 1 - y);
  }
  if (symmetry === "both") {
    visit(size - 1 - x, size - 1 - y);
  }
}

function pixelPainter(target, colors, { color, symmetry }) {
  if (color !== EMPTY_PIXEL) {
    target.fillStyle = color;
  }
  const paint = (x, y) => {
    if (colors) {
      const index = y * size + x;
      if (colors[index] === color) {
        return;
      }
      colors[index] = color;
    }
    if (color === EMPTY_PIXEL) {
      target.clearRect(x, y, 1, 1);
    } else {
      target.fillRect(x, y, 1, 1);
    }
  };
  return (x, y) => forEachMirroredCell(x, y, symmetry, paint);
}

function paintCircle(left, top, span, outline, paint) {
  const radius = span / 2;
  const centerX = left + radius;
  const centerY = top + radius;
  // Include the tip pixels even when the center falls between cells.
  const radiusSquared = (radius + 0.25) ** 2;
  const right = Math.min(size - 1, left + span);
  const bottom = Math.min(size - 1, top + span);
  for (let y = Math.max(0, top); y <= bottom; y += 1) {
    for (let x = Math.max(0, left); x <= right; x += 1) {
      const dx = Math.abs(x - centerX);
      const dy = Math.abs(y - centerY);
      const distanceSquared = dx ** 2 + dy ** 2;
      // The farthest adjacent cell is one step outward along the larger offset.
      const outerNeighbor = distanceSquared + 2 * Math.max(dx, dy) + 1;
      if (distanceSquared <= radiusSquared && (!outline || outerNeighbor > radiusSquared)) {
        paint(x, y);
      }
    }
  }
}

function brushPainter(diameter, paint) {
  if (diameter === 1) {
    return paint;
  }
  const span = diameter - 1;
  const offset = Math.floor(span / 2);
  return (x, y) => paintCircle(x - offset, y - offset, span, false, paint);
}

function squareBounds(start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const stepX = Math.sign(dx) || (start.x < size / 2 ? 1 : -1);
  const stepY = Math.sign(dy) || (start.y < size / 2 ? 1 : -1);
  const roomX = stepX > 0 ? size - 1 - start.x : start.x;
  const roomY = stepY > 0 ? size - 1 - start.y : start.y;
  const span = Math.min(Math.max(Math.abs(dx), Math.abs(dy)), roomX, roomY);
  const left = stepX > 0 ? start.x : start.x - span;
  const top = stepY > 0 ? start.y : start.y - span;
  return { left, top, span };
}

function drawShape(shape, end, paint) {
  const { tool, start, brushSize, circleRadius } = shape;
  if (tool === "line") {
    traceLine(start, end, brushPainter(brushSize, paint));
    return;
  }
  if (tool === "circle") {
    const radius = circleRadius ?? Math.round(Math.hypot(end.x - start.x, end.y - start.y));
    paintCircle(start.x - radius, start.y - radius, 2 * radius, true, paint);
    return;
  }

  const { left, top, span } = squareBounds(start, end);
  const stamp = brushPainter(brushSize, paint);
  for (let offset = 0; offset <= span; offset += 1) {
    stamp(left + offset, top);
    stamp(left + offset, top + span);
  }
  for (let offset = 1; offset < span; offset += 1) {
    stamp(left, top + offset);
    stamp(left + span, top + offset);
  }
}

function clearShapePreview() {
  previewContext.clearRect(0, 0, size, size);
  scheduleCanvasDisplay();
}

function renderShapePreview(shape, cell) {
  clearShapePreview();
  drawShape(shape, cell, pixelPainter(previewContext, null, shape));
}

function cancelKeyboardShape() {
  if (keyboardShape) {
    keyboardShape = null;
    clearShapePreview();
  }
}

function commitShape(shape, end, before) {
  drawShape(shape, end, pixelPainter(context, pixels, shape));
  updateDrawing(before);
}

function fillArea(x, y, color) {
  const first = y * size + x;
  const original = pixels[first];
  if (original === color) {
    return;
  }

  const pending = [first];
  pixels[first] = color;
  const enqueue = (index) => {
    if (pixels[index] === original) {
      pixels[index] = color;
      pending.push(index);
    }
  };

  while (pending.length > 0) {
    const index = pending.pop();
    const column = index % size;
    if (column > 0) {
      enqueue(index - 1);
    }
    if (column < size - 1) {
      enqueue(index + 1);
    }
    if (index >= size) {
      enqueue(index - size);
    }
    if (index < pixels.length - size) {
      enqueue(index + size);
    }
  }
}

function clampedInputValue(input) {
  return Math.min(Number(input.max), Math.max(Number(input.min), Math.round(input.valueAsNumber || 0)));
}

function drawingStyle() {
  return {
    tool: activeTool,
    color: activeTool === "eraser" ? EMPTY_PIXEL : activeColor,
    brushSize: clampedInputValue(brushSize),
    circleRadius: circleRadius.value === "" ? null : clampedInputValue(circleRadius),
    symmetry: board.dataset.symmetry,
  };
}

function drawBrushStroke(start, end, style) {
  traceLine(start, end, brushPainter(style.brushSize, pixelPainter(context, pixels, style)));
  scheduleCanvasDisplay();
}

function useToolAt(cell, style) {
  if (style.tool === "eyedropper") {
    const color = pixels[cell.y * size + cell.x];
    if (color !== EMPTY_PIXEL) {
      selectColor(color);
    }
    return;
  }

  const before = pixels.slice();
  if (style.tool === "fill") {
    forEachMirroredCell(cell.x, cell.y, style.symmetry, (x, y) => fillArea(x, y, style.color));
  } else {
    drawBrushStroke(cell, cell, style);
  }
  updateDrawing(before);
}

function continueStroke(event) {
  if (stroke?.pointerId !== event.pointerId) {
    return;
  }

  const shape = SHAPE_TOOLS.has(stroke.tool);
  const cell = cellAt(event, shape);
  if (cell && (cell.x !== stroke.previousCell?.x || cell.y !== stroke.previousCell?.y)) {
    if (shape) {
      renderShapePreview(stroke, cell);
    } else {
      drawBrushStroke(stroke.previousCell ?? cell, cell, stroke);
    }
  }
  stroke.previousCell = cell;
}

function finishStroke(pointerId, commit = false) {
  if (stroke?.pointerId !== pointerId) {
    return;
  }

  const finished = stroke;
  stroke = null;
  if (SHAPE_TOOLS.has(finished.tool)) {
    clearShapePreview();
    if (commit) {
      commitShape(finished, finished.previousCell, finished.before);
    }
  } else {
    updateDrawing(finished.before);
  }
}

function showHexColorError(show) {
  hexColorError.hidden = !show;
  if (show) {
    hexColor.setAttribute("aria-invalid", "true");
  } else {
    hexColor.removeAttribute("aria-invalid");
  }
}

function selectColor(color, updateHexField = true) {
  activeColor = color.toLowerCase();
  const hexLabel = activeColor.toUpperCase();
  customColor.value = activeColor;
  if (updateHexField) {
    hexColor.value = hexLabel;
  }
  showHexColorError(false);
  colorToggle.style.setProperty("--current-color", activeColor);
  colorToggle.setAttribute("aria-label", "Выбор цвета, текущий " + hexLabel);
  for (const button of colorOptions.querySelectorAll("[data-color]")) {
    button.setAttribute("aria-pressed", button.dataset.color === activeColor);
  }
}

function applyHexColor(commit) {
  const value = hexColor.value.trim();
  const color = value.startsWith("#") ? value : "#" + value;
  if (HEX_COLOR.test(color)) {
    selectColor(color, commit);
  } else {
    showHexColorError(commit);
  }
}

function readRecentColors() {
  try {
    const stored = JSON.parse(localStorage.getItem(RECENT_COLORS_KEY));
    if (Array.isArray(stored)) {
      const colors = stored.filter((color) => typeof color === "string" && HEX_COLOR.test(color));
      return [...new Set(colors.map((color) => color.toLowerCase()))].slice(0, RECENT_COLOR_LIMIT);
    }
  } catch {
    // Keep the palette available when browser storage is unavailable.
  }
  return [];
}

function renderRecentColors() {
  const swatches = recentColors.map((color) => {
    const button = document.createElement("button");
    const hexLabel = color.toUpperCase();
    button.type = "button";
    button.dataset.color = color;
    button.style.setProperty("--swatch", color);
    button.setAttribute("aria-label", "Цвет " + hexLabel);
    button.setAttribute("aria-pressed", color === activeColor);
    button.title = hexLabel;
    return button;
  });
  recentColorList.replaceChildren(...swatches);
  recentColorSection.hidden = swatches.length === 0;
}

function rememberColor(color) {
  if (recentColors[0] === color) {
    return;
  }
  recentColors = [color, ...recentColors.filter((recent) => recent !== color)].slice(0, RECENT_COLOR_LIMIT);
  try {
    localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(recentColors));
  } catch {
    // Recent colors still work until the page closes.
  }
  renderRecentColors();
}

function getProjects() {
  const projects = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (!key?.startsWith(PROJECT_PREFIX)) {
      continue;
    }

    let project;
    try {
      project = JSON.parse(localStorage.getItem(key));
    } catch (error) {
      if (error instanceof SyntaxError) {
        continue;
      }
      throw error;
    }

    const legacy = project?.version === undefined;
    if (project?.id && key === PROJECT_PREFIX + project.id &&
        (legacy || project.version === PROJECT_VERSION) &&
        typeof project.name === "string" && project.name.trim() &&
        SIZES.includes(project.size) && Number.isFinite(project.updatedAt) &&
        Array.isArray(project.pixels) && project.pixels.length === project.size ** 2 &&
        project.pixels.every((color) => color === EMPTY_PIXEL ||
          (typeof color === "string" && HEX_COLOR.test(color)))) {
      project.pixels = project.pixels.map((color) => {
        const normalized = color?.toLowerCase() ?? EMPTY_PIXEL;
        // The original format used white for empty cells.
        return legacy && normalized === EXPORT_BACKGROUND ? EMPTY_PIXEL : normalized;
      });
      projects.push(project);
    }
  }
  return projects.sort((first, second) => second.updatedAt - first.updatedAt);
}

function renderGallery() {
  let projects;
  try {
    projects = getProjects();
  } catch {
    projectList.replaceChildren();
    galleryEmpty.hidden = true;
    galleryStatus.textContent = "Хранилище браузера недоступно.";
    return;
  }

  const cards = projects.map((project, index) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "project-open";
    if (project.id === currentProject?.id) {
      button.setAttribute("aria-current", "true");
    }

    const thumbnail = document.createElement("canvas");
    thumbnail.width = project.size;
    thumbnail.height = project.size;
    thumbnail.setAttribute("aria-hidden", "true");
    renderPixels(thumbnail.getContext("2d"), project.pixels, project.size);

    const description = document.createElement("span");
    description.textContent = project.name;
    const dimensions = document.createElement("small");
    dimensions.textContent = project.size + " × " + project.size;
    description.append(dimensions);
    button.append(thumbnail, description);

    const removeButton = document.createElement("button");
    const removeLabel = "Удалить «" + project.name + "»";
    removeButton.type = "button";
    removeButton.className = "project-delete";
    removeButton.setAttribute("aria-label", removeLabel);
    removeButton.title = removeLabel;
    const trashIcon = document.createElement("img");
    trashIcon.className = "icon";
    trashIcon.src = "./assets/icons/trash.svg";
    trashIcon.alt = "";
    removeButton.append(trashIcon);
    item.append(button, removeButton);

    button.addEventListener("click", () => {
      leaveDrawing("Открыть рисунок?", "Открыть", () => {
        openDrawing(project.size, project);
        galleryStatus.textContent = "";
        projectList.querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
        button.setAttribute("aria-current", "true");
      });
    });
    removeButton.addEventListener("click", () => {
      confirmAction("Удалить рисунок?", "«" + project.name + "» будет удалён из галереи.", "Удалить", () => {
        deleteProject(project, index);
      });
    });
    return item;
  });

  projectList.replaceChildren(...cards);
  galleryEmpty.hidden = projects.length > 0;
}

function detachCurrentProject() {
  currentProject = null;
  savedPixels = Array(pixels.length).fill(EMPTY_PIXEL);
  updateCanvasControls();
}

function deleteProject(project, index) {
  try {
    localStorage.removeItem(PROJECT_PREFIX + project.id);
  } catch {
    galleryStatus.textContent = "Не удалось удалить рисунок из галереи.";
    return;
  }

  if (currentProject?.id === project.id) {
    detachCurrentProject();
  }
  galleryStatus.textContent = "Рисунок удалён из галереи.";
  renderGallery();
  const nextRow = projectList.children[index] ?? projectList.lastElementChild;
  const focusTarget = nextRow?.querySelector(".project-open") ?? projectsToggle;
  focusTarget.focus({ preventScroll: true });
}

function saveProject(event) {
  event.preventDefault();
  if (stroke || saveButton.disabled) {
    return;
  }
  const name = projectName.value.trim();
  if (!name) {
    projectName.setCustomValidity("Введите название рисунка.");
    projectName.reportValidity();
    return;
  }

  const id = name === currentProject?.name
    ? currentProject.id
    : crypto.getRandomValues(new Uint32Array(4)).join("-");
  const project = { id, name, size, pixels: pixels.slice(), updatedAt: Date.now(), version: PROJECT_VERSION };

  try {
    localStorage.setItem(PROJECT_PREFIX + id, JSON.stringify(project));
  } catch {
    saveError.textContent = "Хранилище браузера недоступно. Не удалось сохранить рисунок.";
    saveError.hidden = false;
    return;
  }

  currentProject = project;
  savedPixels = project.pixels;
  projectName.value = name;
  galleryStatus.textContent = "Рисунок сохранён в галерею.";
  saveError.hidden = true;
  updateCanvasControls();
  if (saveOptions.open) {
    closeEditorPanel(saveOptions, saveToggle);
  }
  renderGallery();
}

function exportPng() {
  const name = (projectName.value.trim() || "рисунок").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  const output = document.createElement("canvas");
  output.width = size;
  output.height = size;
  const outputContext = output.getContext("2d", { alpha: false });
  outputContext.fillStyle = EXPORT_BACKGROUND;
  outputContext.fillRect(0, 0, size, size);
  outputContext.drawImage(canvas, 0, 0);
  output.toBlob((blob) => {
    if (!blob) {
      canvasStatus.classList.remove("visually-hidden");
      canvasStatus.textContent = "Не удалось подготовить PNG.";
      return;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name + ".png";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}

for (const button of toolButtons) {
  button.addEventListener("click", () => {
    cancelKeyboardShape();
    activeTool = button.dataset.tool;
    setCanvasPanning(false);
    board.dataset.tool = activeTool;
    activeToolIcon.src = button.querySelector("img").getAttribute("src");
    activeToolIcon.alt = button.getAttribute("aria-label");
    activeToolIcon.title = activeToolIcon.alt;
    brushSize.hidden = !BRUSH_TOOLS.has(activeTool);
    circleRadius.hidden = activeTool !== "circle";
    for (const tool of toolButtons) {
      tool.setAttribute("aria-pressed", tool === button);
    }
  });
}

function closeEditorPanelsFromOutside(event) {
  if (confirmDialog.open || settingsDialog.open) {
    return;
  }
  for (const [panel, toggle] of editorPanels) {
    if (panel.open && !panel.matches(":modal") && !panel.contains(event.target) && !toggle.contains(event.target)) {
      closeEditorPanel(panel, toggle);
    }
  }
}

function showEditorPanel(panel, toggle) {
  if (panel === saveOptions) {
    saveError.hidden = true;
  }
  if (panel === projectsOptions && !panel.contains(toggle)) {
    panel.querySelector(".panel-header").append(toggle);
  }
  if (mobilePanels.matches) {
    panel.showModal();
  } else {
    panel.show();
  }
  toggle.setAttribute("aria-expanded", "true");
}

function closeEditorPanel(panel, toggle) {
  const restoreFocus = panel.contains(document.activeElement);
  toggle.setAttribute("aria-expanded", "false");
  panel.close();
  if (panel === projectsOptions) {
    restoreProjectsToggle(restoreFocus);
  }
}

function restoreProjectsToggle(restoreFocus) {
  if (projectsOptions.open || !projectsOptions.contains(projectsToggle)) {
    return;
  }
  projectsRail.prepend(projectsToggle);
  if (restoreFocus) {
    projectsToggle.focus({ preventScroll: true });
  }
}

function syncEditorPanelMode() {
  if (confirmDialog.open || settingsDialog.open) {
    return;
  }
  for (const [panel, toggle] of editorPanels) {
    if (panel.open && panel.matches(":modal") !== mobilePanels.matches) {
      const focused = document.activeElement;
      panel.close();
      showEditorPanel(panel, toggle);
      if (panel.contains(focused)) {
        focused.focus({ preventScroll: true });
      }
    }
  }
}

document.addEventListener("pointerdown", closeEditorPanelsFromOutside);
document.addEventListener("focusin", closeEditorPanelsFromOutside);
mobilePanels.addEventListener("change", () => {
  if (!mobilePanels.matches) {
    setCanvasPanning(false);
    canvasTouches.clear();
    lastPinch = null;
  }
  syncEditorPanelMode();
});
confirmDialog.addEventListener("close", syncEditorPanelMode);
projectsOptions.addEventListener("close", () => restoreProjectsToggle(true));
for (const [panel, toggle] of editorPanels) {
  panel.querySelector(".panel-close")?.addEventListener("click", () => closeEditorPanel(panel, toggle));
  toggle.addEventListener("click", () => {
    if (panel.open) {
      closeEditorPanel(panel, toggle);
    } else {
      showEditorPanel(panel, toggle);
    }
  });
  panel.addEventListener("cancel", () => toggle.setAttribute("aria-expanded", "false"));
  panel.addEventListener("close", () => toggle.setAttribute("aria-expanded", panel.open));
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.matches(":modal")) {
      closeEditorPanel(panel, toggle);
      event.preventDefault();
    }
  });
  panel.addEventListener("pointerdown", (event) => {
    if (event.target !== panel || !panel.matches(":modal")) {
      return;
    }
    const { left, right, top, bottom } = panel.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
      closeEditorPanel(panel, toggle);
    }
  });
}

function fitBrushInput() {
  brushSize.style.setProperty("--brush-characters", Math.max(1, brushSize.value.length));
}

brushSize.addEventListener("input", fitBrushInput);
for (const input of [brushSize, circleRadius]) {
  input.addEventListener("change", () => {
    if (input === brushSize || input.value !== "") {
      input.value = clampedInputValue(input);
    }
    if (input === brushSize) {
      fitBrushInput();
    }
  });
}
for (const button of symmetryButtons) {
  button.addEventListener("click", () => {
    button.setAttribute("aria-pressed", button.getAttribute("aria-pressed") !== "true");
    const enabled = symmetryButtons.filter((axis) => axis.getAttribute("aria-pressed") === "true");
    board.dataset.symmetry = enabled.length === 2 ? "both" : enabled[0]?.dataset.symmetryAxis ?? "none";
  });
}

for (const button of sizeButtons) {
  button.addEventListener("click", () => {
    const selectedSize = Number(button.dataset.size);
    if (selectedSize !== size) {
      leaveDrawing("Изменить размер холста?", "Изменить размер", () => {
        openDrawing(selectedSize);
        galleryStatus.textContent = "";
        renderGallery();
      });
    }
  });
}

colorOptions.addEventListener("click", (event) => {
  const swatch = event.target.closest("button[data-color]");
  if (swatch) {
    selectColor(swatch.dataset.color);
  }
});
customColor.addEventListener("input", () => selectColor(customColor.value));
hexColor.addEventListener("input", () => applyHexColor(false));
hexColor.addEventListener("change", () => applyHexColor(true));
hexColor.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    applyHexColor(true);
  }
});

function setCanvasDisplaySize(width) {
  const clamped = Math.min(MAX_CANVAS_DISPLAY_SIZE, Math.max(MIN_CANVAS_DISPLAY_SIZE, Math.round(width)));
  editor.style.setProperty("--canvas-display-size", clamped + "px");
}

function resetCanvasDisplaySize() {
  editor.style.removeProperty("--canvas-display-size");
}

canvasResize.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0 || stroke || canvasResizeDrag) {
    return;
  }
  canvasResizeDrag = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY + window.scrollY,
    width: board.getBoundingClientRect().width,
  };
  canvasResize.setPointerCapture(event.pointerId);
});

window.addEventListener("pointermove", (event) => {
  if (canvasResizeDrag?.pointerId !== event.pointerId) {
    return;
  }
  if (event.buttons === 0) {
    canvasResizeDrag = null;
    return;
  }
  const deltaX = event.clientX - canvasResizeDrag.x;
  const deltaY = event.clientY + window.scrollY - canvasResizeDrag.y;
  // The centered corner moves half as far horizontally as it does vertically.
  setCanvasDisplaySize(canvasResizeDrag.width + (deltaX + 2 * deltaY) * 0.4);
});

for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  window.addEventListener(type, (event) => {
    if (canvasResizeDrag?.pointerId === event.pointerId) {
      canvasResizeDrag = null;
    }
  });
}

canvasResize.addEventListener("dblclick", resetCanvasDisplaySize);
canvasResize.addEventListener("click", (event) => {
  if (event.detail === 0) {
    resetCanvasDisplaySize();
  }
});
canvasResize.addEventListener("keydown", (event) => {
  if (!Object.hasOwn(KEYBOARD_MOVES, event.key)) {
    return;
  }
  event.preventDefault();
  const [x, y] = KEYBOARD_MOVES[event.key];
  setCanvasDisplaySize(board.getBoundingClientRect().width + (x - y) * CANVAS_DISPLAY_STEP);
});

canvasViewport.addEventListener("wheel", (event) => {
  if (mobilePanels.matches || stroke || event.ctrlKey || event.metaKey || event.deltaY === 0 || !canvasResize.getClientRects().length) {
    return;
  }
  event.preventDefault();
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
    event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvasViewport.clientHeight : 1;
  setCanvasDisplaySize(board.getBoundingClientRect().width * Math.exp(-event.deltaY * unit / 600));
}, { passive: false });

function setCanvasPanning(enabled) {
  canvasViewport.classList.toggle("is-panning", enabled);
  panCanvas.setAttribute("aria-pressed", enabled);
}

function setMobileZoom(zoom, from, to = from) {
  if (stroke) {
    return;
  }
  const viewport = canvasViewport.getBoundingClientRect();
  const before = board.getBoundingClientRect();
  const center = { x: viewport.left + viewport.width / 2, y: viewport.top + viewport.height / 2 };
  const source = from ?? center;
  const target = to ?? center;
  const relativeX = (source.x - before.left) / before.width;
  const relativeY = (source.y - before.top) / before.height;
  mobileZoom = Math.min(3, Math.max(1, zoom));
  editor.style.setProperty("--mobile-zoom", mobileZoom);
  const after = board.getBoundingClientRect();
  canvasViewport.scrollLeft += after.left + relativeX * after.width - target.x;
  canvasViewport.scrollTop += after.top + relativeY * after.height - target.y;

  zoomReset.textContent = Math.round(mobileZoom * 100) + "%";
  zoomReset.setAttribute("aria-label", "Масштаб " + zoomReset.textContent + ". Сбросить");
  zoomOut.disabled = zoomReset.disabled = panCanvas.disabled = mobileZoom === 1;
  zoomIn.disabled = mobileZoom === 3;
  if (panCanvas.disabled) {
    setCanvasPanning(false);
  }
}

zoomIn.addEventListener("click", () => setMobileZoom(mobileZoom + 0.5));
zoomOut.addEventListener("click", () => setMobileZoom(mobileZoom - 0.5));
zoomReset.addEventListener("click", () => setMobileZoom(1));
panCanvas.addEventListener("click", () => setCanvasPanning(!canvasViewport.classList.contains("is-panning")));

function getPinch() {
  const [first, second] = canvasTouches.values();
  return {
    x: (first.x + second.x) / 2,
    y: (first.y + second.y) / 2,
    distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
  };
}

canvasViewport.addEventListener("pointerdown", (event) => {
  if (!mobilePanels.matches || event.pointerType !== "touch") {
    return;
  }
  canvasTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (canvasViewport.classList.contains("is-panning") || canvasTouches.size > 1 || event.target !== canvas) {
    canvasViewport.setPointerCapture(event.pointerId);
  }
  if (canvasTouches.size === 2) {
    pendingTouchTool = null;
    if (stroke && canvasTouches.has(stroke.pointerId)) {
      pixels = stroke.before;
      stroke = null;
      renderPixels(context, pixels, size);
      clearShapePreview();
    }
    lastPinch = getPinch();
  }
}, true);

window.addEventListener("pointermove", (event) => {
  const previous = canvasTouches.get(event.pointerId);
  if (!previous) {
    return;
  }
  const next = { x: event.clientX, y: event.clientY };
  canvasTouches.set(event.pointerId, next);
  if (lastPinch) {
    const pinch = getPinch();
    setMobileZoom(mobileZoom * pinch.distance / lastPinch.distance, lastPinch, pinch);
    lastPinch = pinch;
  } else if (canvasViewport.classList.contains("is-panning")) {
    canvasViewport.scrollLeft += previous.x - next.x;
    canvasViewport.scrollTop += previous.y - next.y;
  }
});

for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  window.addEventListener(type, (event) => {
    if (canvasTouches.delete(event.pointerId)) {
      lastPinch = canvasTouches.size >= 2 ? getPinch() : null;
    }
    if (pendingTouchTool?.pointerId === event.pointerId) {
      pendingTouchTool = null;
    }
  });
}

canvas.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0 || stroke || lastPinch || canvasViewport.classList.contains("is-panning")) {
    return;
  }
  const cell = cellAt(event);
  if (!cell) {
    return;
  }

  cancelKeyboardShape();
  keyboardCell.hidden = true;
  keyboardPosition = cell;
  const style = drawingStyle();
  if (style.tool === "fill" || style.tool === "eyedropper") {
    if (canvasTouches.has(event.pointerId)) {
      pendingTouchTool = { pointerId: event.pointerId, cell, style };
      canvas.setPointerCapture(event.pointerId);
    } else {
      useToolAt(cell, style);
    }
    return;
  }
  stroke = {
    ...style,
    pointerId: event.pointerId,
    start: cell,
    previousCell: cell,
    before: pixels.slice(),
  };
  canvas.setPointerCapture(event.pointerId);
  if (SHAPE_TOOLS.has(stroke.tool)) {
    renderShapePreview(stroke, cell);
  } else {
    drawBrushStroke(cell, cell, stroke);
  }
});
canvas.addEventListener("pointermove", continueStroke);
canvas.addEventListener("pointerup", (event) => {
  if (pendingTouchTool?.pointerId === event.pointerId) {
    const { cell, style } = pendingTouchTool;
    pendingTouchTool = null;
    useToolAt(cell, style);
  }
  continueStroke(event);
  finishStroke(event.pointerId, true);
});
canvas.addEventListener("pointercancel", (event) => finishStroke(event.pointerId));
canvas.addEventListener("lostpointercapture", (event) => finishStroke(event.pointerId));

function applyKeyboardTool() {
  const style = drawingStyle();
  if (!SHAPE_TOOLS.has(style.tool)) {
    useToolAt(keyboardPosition, style);
    return;
  }

  const shape = keyboardShape ?? { ...style, start: { ...keyboardPosition } };
  if (keyboardShape || (style.tool === "circle" && style.circleRadius !== null)) {
    cancelKeyboardShape();
    commitShape(shape, keyboardPosition, pixels.slice());
  } else {
    keyboardShape = shape;
    renderShapePreview(shape, keyboardPosition);
  }
}

canvas.addEventListener("keydown", (event) => {
  if (canvasViewport.classList.contains("is-panning")) {
    return;
  }
  if (event.key === "Escape") {
    if (keyboardShape) {
      cancelKeyboardShape();
      event.preventDefault();
    } else if (stroke && SHAPE_TOOLS.has(stroke.tool)) {
      const { pointerId } = stroke;
      finishStroke(pointerId);
      canvas.releasePointerCapture(pointerId);
      event.preventDefault();
    }
    return;
  }
  const move = Object.hasOwn(KEYBOARD_MOVES, event.key) ? KEYBOARD_MOVES[event.key] : null;
  if (!move && event.key !== " " && event.key !== "Enter") {
    return;
  }
  event.preventDefault();
  if (stroke || event.repeat && !move) {
    return;
  }

  if (move) {
    keyboardPosition.x = clampCell(keyboardPosition.x + move[0]);
    keyboardPosition.y = clampCell(keyboardPosition.y + move[1]);
    if (keyboardShape) {
      renderShapePreview(keyboardShape, keyboardPosition);
    }
  } else {
    applyKeyboardTool();
  }

  keyboardCell.style.setProperty("--cell-x", keyboardPosition.x);
  keyboardCell.style.setProperty("--cell-y", keyboardPosition.y);
  keyboardCell.hidden = false;
});
canvas.addEventListener("blur", () => {
  keyboardCell.hidden = true;
  cancelKeyboardShape();
});

settingsButton.addEventListener("click", () => settingsDialog.showModal());
settingsDialog.addEventListener("change", (event) => {
  const option = event.target;
  settings[option.name] = option.value;
  applySettings();
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    settingsStatus.hidden = true;
  } catch {
    settingsStatus.textContent = "Настройки будут действовать до закрытия страницы.";
    settingsStatus.hidden = false;
  }
});
systemTheme.addEventListener("change", applySettings);

confirmDialog.querySelector("form").addEventListener("submit", (event) => {
  event.preventDefault();
  const action = pendingConfirmation;
  pendingConfirmation = null;
  confirmDialog.close();
  if (event.submitter === confirmButton) {
    action?.();
  }
});
confirmDialog.addEventListener("cancel", () => { pendingConfirmation = null; });

undoButton.addEventListener("click", () => restoreSnapshot(undoHistory, redoHistory));
redoButton.addEventListener("click", () => restoreSnapshot(redoHistory, undoHistory));
document.addEventListener("keydown", (event) => {
  if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.defaultPrevented ||
      event.isComposing || stroke || confirmDialog.open || settingsDialog.open ||
      editorPanels.some(([panel]) => panel.matches(":modal"))) {
    return;
  }

  const key = event.key.toLowerCase();
  const isZ = key === "z" || (key === "я" && event.code === "KeyZ");
  const isCtrlY = event.ctrlKey && !event.metaKey && !event.shiftKey &&
    (key === "y" || (key === "н" && event.code === "KeyY"));
  let action;
  if (isZ) {
    action = event.shiftKey ? redoButton : undoButton;
  } else if (isCtrlY) {
    action = redoButton;
  }
  if (!action || action.disabled) {
    return;
  }

  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"))) {
    return;
  }

  event.preventDefault();
  action.click();
});
clearButton.addEventListener("click", () => {
  if (stroke) {
    return;
  }
  confirmAction("Очистить холст?", "Все нарисованные пиксели будут удалены. Очистку можно отменить.", "Очистить", () => {
    const before = pixels.slice();
    pixels.fill(EMPTY_PIXEL);
    updateDrawing(before);
  });
});
exportButton.addEventListener("click", exportPng);
saveForm.addEventListener("submit", saveProject);
projectName.addEventListener("input", () => {
  projectName.setCustomValidity("");
  saveError.hidden = true;
});
window.addEventListener("storage", (event) => {
  if (event.key === null || event.key === SETTINGS_KEY) {
    settings = readSettings();
    applySettings();
  }
  if (event.key === null || event.key === RECENT_COLORS_KEY) {
    recentColors = readRecentColors();
    renderRecentColors();
  }
  if (event.key === null || event.key.startsWith(PROJECT_PREFIX)) {
    if (currentProject && event.newValue === null &&
        (event.key === null || event.key === PROJECT_PREFIX + currentProject.id)) {
      detachCurrentProject();
    }
    renderGallery();
  }
});

applySettings();
selectColor(activeColor);
renderRecentColors();
openDrawing(size);
renderGallery();
exportButton.disabled = false;
