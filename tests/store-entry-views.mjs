// Shared by store-views.test.mjs, which pins the exact view set of a new store, and store-views-entry.test.mjs, which
// proves these views: each entry-side api_v1_* view and the table it gives one row per.
export const ENTRY_VIEWS = {
  api_v1_entry: 'entry', api_v1_entry_note: 'entry_note', api_v1_entry_origin: 'entry_origin', api_v1_entry_link: 'entry_link',
  api_v1_unit_entry: 'unit_entry',
};
