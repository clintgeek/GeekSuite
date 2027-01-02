// A key starting with `$` is how MongoDB spells an operator. Nothing this app
// sends has one, so a request that does is refused before any route can put it
// in a filter: `{"from_user_id": {"$in": [...]}}` read a stranger's food log.
//
// Mongoose's `sanitizeFilter` is not used instead: it also rewrites the
// operators this code builds (`log_date: { $gte, $lte }` becomes an `$eq`), so
// every range query would have to be marked `trusted()` or silently break.
//
// `req.params` needs no check here: express only ever makes it strings. Nor is
// a multipart body seen here, because multer reads it later, in its own route.

/** True when `value` has a `$` key at any depth. Iterative: depth is the sender's choice. */
export function hasOperatorKey(value) {
  const pending = [value];
  while (pending.length) {
    const next = pending.pop();
    if (next === null || typeof next !== 'object') continue;
    for (const key of Object.keys(next)) {
      if (key.startsWith('$')) return true;
      pending.push(next[key]);
    }
  }
  return false;
}

export function rejectOperators(req, res, next) {
  if (!hasOperatorKey(req.body) && !hasOperatorKey(req.query)) return next();
  return res.status(400).json({
    success: false,
    error: { message: 'That request can’t be read', code: 'VALIDATION_ERROR' }
  });
}
