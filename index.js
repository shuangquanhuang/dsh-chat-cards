import { normalizePreview, TOOL_NAME } from './protocol.js';

export const name = 'local-html-preview';
export const inject = ['tools'];

const schema = {
  type: 'object', additionalProperties: false,
  required: ['version', 'kind', 'title', 'actions'],
  properties: {
    version: { type: 'integer', const: 1 },
    kind: { type: 'string', enum: ['choices', 'html'] },
    title: { type: 'string', description: 'Visible heading, up to 160 characters.' },
    html: { type: 'string', description: 'HTML fragment, required for html. Use simple text, lists, headings, tables, and <button data-action="id">. Scripts, external resources, and custom styles are omitted. Up to 16,000 characters.' },
    actions: {
      type: 'array', description: 'At most five actions. Choices require at least two. HTML can use an empty list for a read-only preview.',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'label', 'message'],
        properties: {
          id: { type: 'string', description: 'Unique lowercase identifier, up to 32 characters.' },
          label: { type: 'string', description: 'Unique visible label, up to 64 characters.' },
          message: { type: 'string', description: 'Plain text to send when the user selects a choice or confirms an HTML action, up to 240 characters.' },
        },
      },
    },
  },
};

export function apply(ctx) {
  ctx.tools.register({
    name: TOOL_NAME,
    host: 'independent',
    description: 'Show an optional interactive preview below the completed reply in DSH Desktop or Web. Prefer choices for follow-up buttons, and use html for custom document layouts. The tool returns immediately. Use ask_user_question if the answer is required before continuing.',
    parameters: schema,
    output: { schema, render: (_args, preview) => [{ type: 'text', text: JSON.stringify(preview) }] },
    async execute(args) {
      const preview = normalizePreview(args);
      if (!preview) throw new Error('Invalid preview. Check the kind, title, HTML, and distinct action IDs and labels.');
      return preview;
    },
  });
}
