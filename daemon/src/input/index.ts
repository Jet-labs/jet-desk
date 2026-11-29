import {
  initMouse, moveMouse, moveMouseAbsolute, clickMouse, mouseDown, mouseUp,
  scrollMouse, dragMouse, getMousePos, getVirtualScreenBounds, stopFlushTimer, MouseButton,
} from './mouse.js';
import { initKeyboard, keyTap, keyDown, keyUp, sendShortcut, typeString } from './keyboard.js';
export { MouseButton };

let mouseReady = false;
let keyboardReady = false;

// Track held inputs so a dropped connection cannot leave Ctrl/Alt/a mouse
// button stuck down on the host machine.
const heldKeys = new Set<string>();
const heldMouseButtons = new Set<MouseButton>();

export function initInput(): void {
  mouseReady = initMouse();
  keyboardReady = initKeyboard();

  if (!mouseReady || !keyboardReady) {
    console.warn('[Input] Running in limited mode (non-Windows or init failed)');
  }
}

// ─── Mouse ────────────────────────────────────────────────────────────────────

export function inputMouseMove(dx: number, dy: number): void {
  if (!mouseReady) return;
  moveMouse(Math.round(dx), Math.round(dy));
}

export function inputMouseMoveAbsolute(x: number, y: number): void {
  if (!mouseReady) return;
  moveMouseAbsolute(Math.round(x), Math.round(y));
}

export function inputMouseClick(button: MouseButton = 'left', double = false): void {
  if (!mouseReady) return;
  clickMouse(button, double);
}

export function inputMouseDown(button: MouseButton = 'left'): void {
  if (!mouseReady) return;
  heldMouseButtons.add(button);
  mouseDown(button);
}

export function inputMouseUp(button: MouseButton = 'left'): void {
  if (!mouseReady) return;
  heldMouseButtons.delete(button);
  mouseUp(button);
}

export function inputMouseScroll(dx: number, dy: number): void {
  if (!mouseReady) return;
  scrollMouse(dx, dy);
}

export function inputMouseDrag(fx: number, fy: number, tx: number, ty: number): void {
  if (!mouseReady) return;
  dragMouse(fx, fy, tx, ty);
}

export function inputMouseGetPos() {
  return mouseReady ? getMousePos() : { x: 0, y: 0 };
}

export function inputVirtualScreenBounds() {
  return getVirtualScreenBounds();
}

// ─── Keyboard ─────────────────────────────────────────────────────────────────

export function inputKeyTap(key: string, modifiers: string[] = []): void {
  if (!keyboardReady) return;
  try { keyTap(key, modifiers); } catch (e) { console.warn('[Input] keyTap error:', e); }
}

export function inputKeyDown(key: string): void {
  if (!keyboardReady) return;
  try {
    heldKeys.add(key.toLowerCase());
    keyDown(key);
  } catch (e) { console.warn('[Input] keyDown error:', e); }
}

export function inputKeyUp(key: string): void {
  if (!keyboardReady) return;
  try {
    heldKeys.delete(key.toLowerCase());
    keyUp(key);
  } catch (e) { console.warn('[Input] keyUp error:', e); }
}

export function inputShortcut(keys: string[]): void {
  if (!keyboardReady) return;
  try { sendShortcut(keys); } catch (e) { console.warn('[Input] shortcut error:', e); }
}

export function inputType(text: string): void {
  if (!keyboardReady) return;
  try { typeString(text); } catch (e) { console.warn('[Input] type error:', e); }
}

/**
 * Release every key/button held through JetDesk.
 * Called on disconnect, screen close and daemon shutdown.
 */
export function inputReleaseAll(): void {
  stopFlushTimer();
  for (const button of heldMouseButtons) {
    try { mouseUp(button); } catch { /* ignore */ }
  }
  heldMouseButtons.clear();

  if (keyboardReady) {
    for (const key of heldKeys) {
      try { keyUp(key); } catch { /* ignore */ }
    }
  }
  heldKeys.clear();
}

// ─── Macro ────────────────────────────────────────────────────────────────────

export interface MacroStep {
  type: 'key.tap' | 'key.down' | 'key.up' | 'shortcut' | 'type' | 'mouse.click' | 'mouse.scroll' | 'sleep';
  key?: string;
  modifiers?: string[];
  keys?: string[];
  text?: string;
  button?: MouseButton;
  dx?: number;
  dy?: number;
  ms?: number;
}

export async function inputMacro(steps: MacroStep[]): Promise<void> {
  for (const step of steps) {
    switch (step.type) {
      case 'key.tap': inputKeyTap(step.key || '', step.modifiers || []); break;
      case 'key.down': inputKeyDown(step.key || ''); break;
      case 'key.up': inputKeyUp(step.key || ''); break;
      case 'shortcut': inputShortcut(step.keys || []); break;
      case 'type': inputType(step.text || ''); break;
      case 'mouse.click': inputMouseClick(step.button || 'left'); break;
      case 'mouse.scroll': inputMouseScroll(step.dx || 0, step.dy || 0); break;
      case 'sleep': await new Promise(resolve => setTimeout(resolve, Math.min(5000, Math.max(0, step.ms || 0)))); break;
    }
    // Give the target application a moment to process each step.
    await new Promise(resolve => setTimeout(resolve, 8));
  }
}
