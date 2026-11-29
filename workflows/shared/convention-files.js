// `conventions` is a distilled index, so both roles also read the target's own instruction files in full.
// Copy of audit.mjs's conventionFilesOf, since an engine cannot import: a test pins the copies equal.
// Static lead clause: gen-flows labels the throw node from it.
const conventionFilesOf = (value) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((p) => typeof p === 'string' && p.trim())) {
    throw new Error(`Invalid args.conventionFiles: it must be an array of file paths, each absolute or relative to target.repo; got ${JSON.stringify(value)}.`);
  }
  return value.map((p) => { const n = norm(p.trim()); return /^([a-zA-Z]:)?\//.test(n) ? n : `${REPO}/${n}`; });
};
const CONVENTION_FILES = conventionFilesOf(A.conventionFiles);
