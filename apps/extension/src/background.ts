import { defineBackground } from 'wxt/utils/define-background';

// Listeners go here, at the top level of `main`: Chrome restarts the worker for
// an event and only delivers it to listeners registered right away.
export default defineBackground(() => undefined);
