export const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '');
// The caller normalizes backslashes first.
export const isAbsolutePath = (p) => /^([a-zA-Z]:)?\//.test(p);
export const absUnder = (root, p) => { const n = norm(p); return (root && !isAbsolutePath(n)) ? `${root}/${n}` : n; };
// The one path identity rule: an operator may spell one folder with `.`, `..` or repeated slashes, and Windows
// folds case in a drive or UNC path. A POSIX path keeps its case, so a macOS spelling in another case is another path.
export const pathKey = (p) => {
  const lead = /^(?:[a-zA-Z]:\/|\/\/|\/)?/.exec(p)[0];
  const segments = [];
  for (const segment of p.slice(lead.length).split('/')) {
    if (segment === '..') segments.pop();
    else if (segment && segment !== '.') segments.push(segment);
  }
  const path = `${lead}${segments.join('/')}`;
  return lead.length > 1 ? path.toLowerCase() : path;
};
export const insideRepo = (repo, p) => {
  const path = pathKey(p);
  const root = pathKey(repo);
  // Only a key that is a bare root, such as e:/, ends in a slash.
  return path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`);
};
