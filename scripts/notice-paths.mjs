// Include REUSE layouts and projects that keep license terms in AUTHORS.
// Selecting a file is evidence collection, not legal clearance.
export function isNoticePath(file, licensePath) {
  return /(?:^|\/)(?:licen[sc]es?|copying|copyright|notice|authors)(?:[./_-]|$)/i.test(file)
    || Boolean(licensePath && file === licensePath);
}
