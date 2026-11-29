// Windows folds case in a drive or UNC path, so E:/Repo/x lies inside e:/repo there.
// A POSIX path keeps its case, so a macOS spelling in another case draws no warning.
const pathKey     = (p) => (/^(?:[a-zA-Z]:\/|\/\/)/.test(p) ? p.toLowerCase() : p);
const insideRepo  = (p) => {
  const path = pathKey(p);
  const repo = pathKey(REPO);
  return path === repo || path.startsWith(`${repo}/`);
};
