// Shared by store-views.test.mjs, which pins the exact view set of a new store, and store-views-records.test.mjs, which
// proves these views: each api_v1_* view of run records, documents and status events and the table it gives one row per.
export const RECORD_VIEWS = {
  api_v1_dismissal: 'dismissal', api_v1_decision: 'decision', api_v1_amendment: 'amendment', api_v1_question: 'question',
  api_v1_document: 'document', api_v1_document_text: 'document', api_v1_status_event: 'status_event',
};
