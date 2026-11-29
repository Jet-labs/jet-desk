/**
 * Compatibility facade for the pre-router API.
 *
 * The implementation now lives in `protocol/router.ts` and feature modules.
 * Keeping these exports means transport and legacy feature imports continue to
 * work while the architecture is migrated incrementally.
 */

export { handleMessage, send, sendError, sendEvent, getCapabilities, serverHello } from '../protocol/router.js';
export { screenStreams } from '../features/screen.handlers.js';
