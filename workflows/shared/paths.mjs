export const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '');
// The caller normalizes backslashes first.
export const isAbsolutePath = (p) => /^([a-zA-Z]:)?\//.test(p);
export const absUnder = (root, p) => { const n = norm(p); return (root && !isAbsolutePath(n)) ? `${root}/${n}` : n; };
// Windows folds case in a drive or UNC path, so E:/Repo/x lies inside e:/repo there.
// A POSIX path keeps its case, so a macOS spelling in another case draws no warning.
export const pathKey = (p) => (/^(?:[a-zA-Z]:\/|\/\/)/.test(p) ? p.toLowerCase() : p);
export const insideRepo = (repo, p) => {
  const path = pathKey(p);
  const root = pathKey(repo);
  return path === root || path.startsWith(`${root}/`);
};
