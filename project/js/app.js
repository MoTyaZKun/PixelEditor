"use strict";

const EMPTY_PIXEL = null;
const EXPORT_BACKGROUND = "#ffffff";
const HISTORY_LIMIT = 50;
const PROJECT_PREFIX = "pixel-editor:project:";
const PROJECT_VERSION = 2;
const SETTINGS_KEY = "pixel-editor:settings";
const DEFAULT_SETTINGS = { theme: "system", background: "white" };
const SIZES = [16, 32];
const HEX_COLOR = /^#[\da-f]{6}$/i;
const KEYBOARD_MOVES = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

const canvas = document.getElementById("canvas");
const context = canvas.getContext("2d");
const board = document.getElementById("board");
const keyboardCell = document.getElementById("keyboard-cell");
const canvasStatus = document.getElementById("canvas-status");
const undoButton = document.getElementById("undo");
const redoButton = document.getElementById("redo");
const clearButton = document.getElementById("clear");
const exportButton = document.getElementById("export");
const toolButtons = [...document.querySelectorAll("[data-tool]")];
const sizeButtons = [...document.querySelectorAll("[data-size]")];
const colorButtons = [...document.querySelectorAll("[data-color]")];
const customColor = document.getElementById("custom-color");
const colorValue = document.getElementById("color-value");

const saveForm = document.getElementById("save-form");
const saveButton = document.getElementById("save");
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
let activeColor = colorButtons[0].dataset.color;
let currentProject = null;
let stroke = null;
let keyboardPosition = { x: 0, y: 0 };
let pendingConfirmation = null;
let settings = readSettings();

const undoHistory = [];
const redoHistory = [];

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
  undoButton.disabled = undoHistory.length === 0;
  redoButton.disabled = redoHistory.length === 0;
  clearButton.disabled = pixels.every((color) => color === EMPTY_PIXEL);
  if (hasUnsavedChanges()) {
    canvasStatus.textContent = "Несохранённые изменения";
  } else {
    canvasStatus.textContent = currentProject ? "Рисунок сохранён" : "Новый рисунок";
  }
}

function updateDrawing(before) {
  if (!pixels.some((color, index) => color !== before[index])) {
    return;
  }

  undoHistory.push(before);
  if (undoHistory.length > HISTORY_LIMIT) {
    undoHistory.shift();
  }
  redoHistory.length = 0;
  renderPixels(context, pixels, size);
  updateCanvasControls();
}

function restoreSnapshot(from, to) {
  if (from.length === 0 || stroke) {
    return;
  }

  to.push(pixels);
  pixels = from.pop();
  renderPixels(context, pixels, size);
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
  projectName.value = project ? project.name : "";
  projectName.setCustomValidity("");

  canvas.width = size;
  canvas.height = size;
  canvas.setAttribute("aria-label", "Холст " + size + " на " + size + " клеток");
  board.style.setProperty("--grid-size", size);
  for (const button of sizeButtons) {
    button.setAttribute("aria-pressed", Number(button.dataset.size) === size);
  }
  renderPixels(context, pixels, size);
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

function cellAt(event) {
  const bounds = canvas.getBoundingClientRect();
  const x = Math.floor((event.clientX - bounds.left) * size / bounds.width);
  const y = Math.floor((event.clientY - bounds.top) * size / bounds.height);
  return x >= 0 && x < size && y >= 0 && y < size ? { x, y } : null;
}

function drawLine(start, end, color) {
  let { x, y } = start;
  const deltaX = Math.abs(end.x - x);
  const deltaY = -Math.abs(end.y - y);
  const stepX = x < end.x ? 1 : -1;
  const stepY = y < end.y ? 1 : -1;
  let error = deltaX + deltaY;
  if (color !== EMPTY_PIXEL) {
    context.fillStyle = color;
  }

  while (true) {
    const index = y * size + x;
    if (pixels[index] !== color) {
      pixels[index] = color;
      if (color === EMPTY_PIXEL) {
        context.clearRect(x, y, 1, 1);
      } else {
        context.fillRect(x, y, 1, 1);
      }
    }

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

function fillArea(cell, color) {
  const first = cell.y * size + cell.x;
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

function toolColor() {
  return activeTool === "eraser" ? EMPTY_PIXEL : activeColor;
}

function useToolAt(cell) {
  const before = pixels.slice();
  if (activeTool === "fill") {
    fillArea(cell, activeColor);
  } else {
    drawLine(cell, cell, toolColor());
  }
  updateDrawing(before);
}

function continueStroke(event) {
  if (stroke?.pointerId !== event.pointerId) {
    return;
  }

  const cell = cellAt(event);
  if (cell) {
    drawLine(stroke.previousCell ?? cell, cell, stroke.color);
  }
  stroke.previousCell = cell;
}

function finishStroke(event) {
  if (stroke?.pointerId !== event.pointerId) {
    return;
  }

  const { before } = stroke;
  stroke = null;
  updateDrawing(before);
}

function selectColor(color) {
  activeColor = color.toLowerCase();
  customColor.value = activeColor;
  colorValue.value = activeColor.toUpperCase();
  for (const button of colorButtons) {
    button.setAttribute("aria-pressed", button.dataset.color === activeColor);
  }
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

  const cards = projects.map((project) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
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
    item.append(button);

    button.addEventListener("click", () => {
      leaveDrawing("Открыть рисунок?", "Открыть", () => {
        openDrawing(project.size, project);
        galleryStatus.textContent = "";
        projectList.querySelector('[aria-current="true"]')?.removeAttribute("aria-current");
        button.setAttribute("aria-current", "true");
      });
    });
    return item;
  });

  projectList.replaceChildren(...cards);
  galleryEmpty.hidden = projects.length > 0;
}

function saveProject(event) {
  event.preventDefault();
  if (stroke) {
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
    galleryStatus.textContent = "Не удалось сохранить рисунок. Проверьте, доступно ли хранилище браузера.";
    return;
  }

  currentProject = project;
  savedPixels = project.pixels;
  projectName.value = name;
  galleryStatus.textContent = "Рисунок сохранён в галерею.";
  updateCanvasControls();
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
    activeTool = button.dataset.tool;
    for (const tool of toolButtons) {
      tool.setAttribute("aria-pressed", tool === button);
    }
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

for (const button of colorButtons) {
  button.addEventListener("click", () => selectColor(button.dataset.color));
}
customColor.addEventListener("input", () => selectColor(customColor.value));

canvas.addEventListener("pointerdown", (event) => {
  if (!event.isPrimary || event.button !== 0 || stroke) {
    return;
  }
  const cell = cellAt(event);
  if (!cell) {
    return;
  }

  keyboardCell.hidden = true;
  keyboardPosition = cell;
  if (activeTool === "fill") {
    useToolAt(cell);
    return;
  }
  stroke = {
    pointerId: event.pointerId,
    previousCell: cell,
    color: toolColor(),
    before: pixels.slice(),
  };
  canvas.setPointerCapture(event.pointerId);
  drawLine(cell, cell, stroke.color);
});
canvas.addEventListener("pointermove", continueStroke);
canvas.addEventListener("pointerup", (event) => {
  continueStroke(event);
  finishStroke(event);
});
canvas.addEventListener("pointercancel", finishStroke);
canvas.addEventListener("lostpointercapture", finishStroke);

canvas.addEventListener("keydown", (event) => {
  const move = Object.hasOwn(KEYBOARD_MOVES, event.key) ? KEYBOARD_MOVES[event.key] : null;
  if (!move && event.key !== " " && event.key !== "Enter") {
    return;
  }
  event.preventDefault();
  if (stroke || event.repeat && !move) {
    return;
  }

  if (move) {
    keyboardPosition.x = Math.min(size - 1, Math.max(0, keyboardPosition.x + move[0]));
    keyboardPosition.y = Math.min(size - 1, Math.max(0, keyboardPosition.y + move[1]));
  } else {
    useToolAt(keyboardPosition);
  }

  keyboardCell.style.setProperty("--cell-x", keyboardPosition.x);
  keyboardCell.style.setProperty("--cell-y", keyboardPosition.y);
  keyboardCell.hidden = false;
});
canvas.addEventListener("blur", () => { keyboardCell.hidden = true; });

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
      event.isComposing || stroke || confirmDialog.open || settingsDialog.open) {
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
projectName.addEventListener("input", () => projectName.setCustomValidity(""));
window.addEventListener("storage", (event) => {
  if (event.key === null || event.key === SETTINGS_KEY) {
    settings = readSettings();
    applySettings();
  }
  if (event.key === null || event.key.startsWith(PROJECT_PREFIX)) {
    renderGallery();
  }
});

applySettings();
openDrawing(size);
renderGallery();
exportButton.disabled = false;
saveButton.disabled = false;
