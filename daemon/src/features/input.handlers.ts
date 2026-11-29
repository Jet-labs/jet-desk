import { registerHandler } from '../protocol/router.js';
import {
  inputMouseMove, inputMouseMoveAbsolute, inputMouseClick, inputMouseDown,
  inputMouseUp, inputMouseScroll, inputMouseDrag,
  inputKeyTap, inputKeyDown, inputKeyUp, inputShortcut, inputType,
  inputMacro, inputReleaseAll, MacroStep,
} from '../input/index.js';
import { MouseButton } from '../input/mouse.js';

const BUTTONS = new Set<MouseButton>(['left', 'right', 'middle']);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function buttonOf(value: unknown): MouseButton {
  return BUTTONS.has(value as MouseButton) ? value as MouseButton : 'left';
}

export function registerInputHandlers(): void {
  registerHandler('input.mouse.move', (_ctx, msg) => {
    const { dx, dy } = msg.payload || {};
    if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) return;
    inputMouseMove(Math.max(-4000, Math.min(4000, dx)), Math.max(-4000, Math.min(4000, dy)));
  });

  registerHandler('input.mouse.move.absolute', (_ctx, msg) => {
    const { x, y } = msg.payload || {};
    if (!isFiniteNumber(x) || !isFiniteNumber(y)) return;
    inputMouseMoveAbsolute(x, y);
  });

  registerHandler('input.mouse.click', (_ctx, msg) => {
    const { button, double } = msg.payload || {};
    inputMouseClick(buttonOf(button), !!double);
  });

  registerHandler('input.mouse.down', (_ctx, msg) => {
    inputMouseDown(buttonOf(msg.payload?.button));
  });

  registerHandler('input.mouse.up', (_ctx, msg) => {
    inputMouseUp(buttonOf(msg.payload?.button));
  });

  registerHandler('input.mouse.scroll', (_ctx, msg) => {
    const { dx = 0, dy = 0 } = msg.payload || {};
    if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) return;
    inputMouseScroll(
      Math.max(-50, Math.min(50, dx)),
      Math.max(-50, Math.min(50, dy)),
    );
  });

  registerHandler('input.mouse.drag', (_ctx, msg) => {
    const { fromX, fromY, toX, toY } = msg.payload || {};
    if (![fromX, fromY, toX, toY].every(isFiniteNumber)) return;
    inputMouseDrag(fromX, fromY, toX, toY);
  });

  registerHandler('input.key.tap', (_ctx, msg) => {
    const { key, modifiers = [] } = msg.payload || {};
    if (typeof key !== 'string' || !key || key.length > 64) return;
    inputKeyTap(key, Array.isArray(modifiers) ? modifiers.filter((m: unknown) => typeof m === 'string').slice(0, 6) : []);
  });

  registerHandler('input.key.down', (_ctx, msg) => {
    const { key } = msg.payload || {};
    if (typeof key === 'string' && key.length <= 64) inputKeyDown(key);
  });

  registerHandler('input.key.up', (_ctx, msg) => {
    const { key } = msg.payload || {};
    if (typeof key === 'string' && key.length <= 64) inputKeyUp(key);
  });

  registerHandler('input.type', (_ctx, msg) => {
    const { text } = msg.payload || {};
    if (typeof text === 'string' && text.length > 0) inputType(text.slice(0, 20_000));
  });

  registerHandler('input.shortcut', (_ctx, msg) => {
    const { keys } = msg.payload || {};
    if (!Array.isArray(keys)) return;
    const clean = keys.filter((key: unknown) => typeof key === 'string' && key.length <= 64).slice(0, 8);
    if (clean.length) inputShortcut(clean);
  });

  registerHandler('input.macro', async (_ctx, msg) => {
    const { steps } = msg.payload || {};
    if (!Array.isArray(steps)) return;
    const clean: MacroStep[] = [];
    for (const step of steps.slice(0, 50)) {
      if (!step || typeof step.type !== 'string') continue;
      clean.push(step as MacroStep);
    }
    await inputMacro(clean);
  }, { validate: payload => Array.isArray(payload?.steps) ? null : 'Expected steps[]' });

  registerHandler('input.release_all', () => {
    inputReleaseAll();
  }, { skipRateLimit: true });
}
