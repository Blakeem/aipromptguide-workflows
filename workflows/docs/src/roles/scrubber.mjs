// The scrubber role: its return schema and its prompt builder, which reads only its input record and its source.
// The count of files cleaned in place.
export const SCRUB_SCHEMA = {
  type: 'object',
  required: ['files_cleaned'],
  properties: {
    files_cleaned: { type: 'integer', description: 'files you cleaned in place (0 if the dir was already clean)' },
  },
};

export const scrubPrompt = ({ OUT_DIR, VERBATIM_RULE, WRITE_BOUNDARY, SCRUB_RULES, FILE_WRITE_NOTE, READ_FIRST_NOTE }, src) => `
You are a DOC SCRUBBER cleaning freshly captured docs for a coding LLM. Edit every .md file in
${OUT_DIR}/${src.id}/ IN PLACE. ${FILE_WRITE_NOTE} ${READ_FIRST_NOTE}
${VERBATIM_RULE}
${WRITE_BOUNDARY}
${SCRUB_RULES}
Return files_cleaned via the schema.`;
