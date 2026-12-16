import { normalizePreview, TOOL_NAME } from './protocol.js';

export const name = 'local-html-preview';
export const inject = ['tools'];

const schema = {
  type: 'object', additionalProperties: false,
  required: ['version', 'kind', 'title', 'actions'],
  properties: {
    version: { type: 'integer', const: 1 },
    kind: { type: 'string', enum: ['choices', 'html', 'rich'] },
    title: { type: 'string', description: 'Visible heading, up to 160 characters.' },
    html: { type: 'string', description: 'HTML fragment, required for html and rich. html: allowlisted text, lists, headings, tables and <button data-action="id">, up to 16,000 characters; scripts, custom styles, links and external resources are omitted. rich: self-contained layout rendered open at full width and auto-height with bespoke inline CSS; supports <style>, style attributes, CSS-only radio/checkbox/label/details controls and <button data-action="id">, up to 64,000 characters; scripts, links, images, forms, SVG and external resources are omitted.' },
    actions: {
      type: 'array', description: 'At most five actions. Choices require at least two. html and rich can use an empty list for a read-only preview.',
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
    description: 'Show an optional interactive preview below the completed reply in DSH Desktop or Web. Prefer choices for follow-up buttons, html for simple allowlisted document fragments, and rich for a self-contained, colorful CSS layout shown open inline (CSS-only controls work; author scripts are not accepted). The tool returns immediately. Use ask_user_question if the answer is required before continuing.',
    parameters: schema,
    output: { schema, render: (_args, preview) => [{ type: 'text', text: JSON.stringify(preview) }] },
    async execute(args) {
      const preview = normalizePreview(args);
      if (!preview) throw new Error('Invalid preview. Check the kind, title, HTML, and distinct action IDs and labels.');
      return preview;
    },
  });
}
