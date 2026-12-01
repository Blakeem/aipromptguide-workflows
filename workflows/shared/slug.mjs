// A slug names run-state files, plan ids and saved folders, so two engines that slug one id must apply one rule.
export const fnv1a = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); };
const slugBase = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// A long slug keeps a hash of its full form, so two ids that share a 60-character prefix keep two slugs.
export const hashedSlug = (s) => {
  const full = slugBase(s);
  if (full.length <= 60) return full;
  return `${full.slice(0, 51).replace(/-$/, '')}-${fnv1a(full)}`;
};
// A cut slug keeps the folder and file names of saved runs, and leaves the caller to report two ids that share
// the first `max` characters.
export const cutSlug = (s, max) => slugBase(s).slice(0, max);
