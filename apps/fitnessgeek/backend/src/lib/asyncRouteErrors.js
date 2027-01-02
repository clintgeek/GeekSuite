// A rejected async route handler answers 500 instead of ending the process.
//
// Express 4 calls a handler and ignores what it returns, so a promise that
// rejects is nobody's: Node turns it into an unhandled rejection and exits.
// Every route and middleware runs through this one method, so wrapping it here
// covers every router, including ones added later. Importing this file is
// enough. Express 5 does this itself; delete this file then.

import Layer from 'express/lib/router/layer.js';

const PATCHED = Symbol.for('fitnessgeek.asyncRouteErrors');

if (!Layer.prototype[PATCHED]) {
  Layer.prototype[PATCHED] = true;
  Layer.prototype.handle_request = function handleRequest(req, res, next) {
    const fn = this.handle;
    if (fn.length > 3) return next(); // an error handler, not for this request
    try {
      const result = fn(req, res, next);
      if (typeof result?.then === 'function') {
        // `next(undefined)` would mean "carry on", so an empty reason gets an Error.
        result.then(undefined, (err) => next(err || new Error('Route handler rejected')));
      }
    } catch (err) {
      next(err);
    }
  };
}
