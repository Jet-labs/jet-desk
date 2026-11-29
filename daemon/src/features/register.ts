import { registerInputHandlers } from './input.handlers.js';
import { registerPairingHandlers } from './pairing.handlers.js';
import { registerRemoteHandlers } from './remotes.handlers.js';
import { registerScreenHandlers } from './screen.handlers.js';
import { registerSystemHandlers } from './system.handlers.js';

let registered = false;

export function registerAllHandlers(): void {
  if (registered) return;
  registered = true;
  registerPairingHandlers();
  registerInputHandlers();
  registerSystemHandlers();
  registerScreenHandlers();
  registerRemoteHandlers();
}
