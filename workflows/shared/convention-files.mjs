import { norm, isAbsolutePath } from './paths.mjs';

// Static lead clause: gen-flows labels the throw node from it.
export const conventionFilesOf = (value, repo) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((p) => typeof p === 'string' && p.trim())) {
    throw new Error(`Invalid args.conventionFiles: it must be an array of file paths, each absolute or relative to target.repo; got ${JSON.stringify(value)}.`);
  }
  return value.map((p) => { const n = norm(p.trim()); return isAbsolutePath(n) ? n : `${repo}/${n}`; });
};
