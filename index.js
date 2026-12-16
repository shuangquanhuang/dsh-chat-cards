import { normalizePreview, THEMES, TOOL_NAME } from './protocol.js';
import { describeOperations, mountOperations, readOperations, resolveOperations } from './operations.js';

export const name = 'local-html-preview';
export const inject = ['tools'];

const schema = {
  type: 'object', additionalProperties: false,
  required: ['version', 'kind', 'title', 'actions'],
  properties: {
    version: { type: 'integer', const: 1 },
    id: { type: 'string', description: 'Optional lowercase card identifier, up to 32 characters. Showing another card with the same id replaces this one, for example to update progress or correct a plan.' },
    kind: { type: 'string', enum: ['choices', 'html', 'rich'] },
    title: { type: 'string', description: 'Visible heading, up to 160 characters.' },
    html: { type: 'string', description: 'HTML fragment. Required for html; optional for rich when blocks, charts or fields carry the content. html: allowlisted text, lists, headings, tables and <button data-action="id">, up to 16,000 characters; scripts, custom styles, links and external resources are omitted. rich: self-contained layout rendered open at full width and auto-height with bespoke inline CSS; supports <style>, style attributes, CSS-only radio/checkbox/label/details controls and <button data-action="id">, up to 64,000 characters; use the theme variables --dsh-bg, --dsh-surface, --dsh-fg, --dsh-muted, --dsh-border, --dsh-accent, --dsh-success, --dsh-warning and --dsh-danger so the card follows light and dark mode; scripts, links, images, forms, SVG and external resources are omitted.' },
    actions: {
      type: 'array', description: 'At most five actions. Choices require at least two. html and rich can use an empty list for a read-only preview.',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'label', 'message'],
        properties: {
          id: { type: 'string', description: 'Unique lowercase identifier, up to 32 characters.' },
          label: { type: 'string', description: 'Unique visible label, up to 64 characters.' },
          message: { type: 'string', description: 'Plain text to send when the user selects a choice or confirms an HTML action, up to 240 characters. With operation, it is shown as the explanation and nothing is sent.' },
          operation: { type: 'string', description: 'Id of an operation the user configured for this plugin; the tool description lists them. The user sees the exact command and confirms it. You can never supply a command. Every parameter needs a field with the same id and type, or a fixed value in params.' },
          params: {
            type: 'array', description: 'Fixed parameter values of the operation.',
            items: { type: 'object', additionalProperties: false, required: ['id', 'value'], properties: { id: { type: 'string' }, value: { type: 'string' } } },
          },
        },
      },
    },
    fields: {
      type: 'array', description: 'rich only, at most eight, and at least one action is required. Values the user fills in; they are appended as readable lines to the message of whichever action the user confirms. Place controls in html with <input name="field-id"> (radio for choice, checkbox for multi, number or range for number, text for text; radio and checkbox value must equal an option value) and show a live number with <output for="field-id">. Fields without a control in html, and actions without a button, are rendered automatically after it. Never ask for passwords or other secrets.',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'label', 'type'],
        properties: {
          id: { type: 'string', description: 'Unique lowercase identifier, up to 32 characters.' },
          label: { type: 'string', description: 'Visible label, up to 64 characters.' },
          type: { type: 'string', enum: ['choice', 'multi', 'number', 'text'] },
          options: {
            type: 'array', description: 'Required for choice and multi, 1 to 12 entries.',
            items: {
              type: 'object', additionalProperties: false, required: ['value', 'label'],
              properties: { value: { type: 'string' }, label: { type: 'string' } },
            },
          },
          min: { type: 'number' }, max: { type: 'number' }, step: { type: 'number' },
        },
      },
    },
    theme: { type: 'string', enum: THEMES, description: 'rich only. Built-in color theme with matching light and dark versions. Omit for the host accent.' },
    blocks: {
      type: 'array', description: 'rich only, at most eight built-in layout blocks drawn by the plugin from data; prefer them to hand-written HTML for common cards. stats: items with label, value, optional note and tone. options: items to compare with label, optional badge, note, points; set field to a choice or multi field and each item value to one of its option values to make the cards selectable. steps: items with label, note, state. progress: items with label, percent, note. facts: items with label, value. table: columns and rows. callout: text and tone. Place one with <div data-block="block-id"></div>; unplaced blocks follow the html.',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'type'],
        properties: {
          id: { type: 'string', description: 'Unique lowercase identifier, up to 32 characters.' },
          type: { type: 'string', enum: ['stats', 'options', 'steps', 'progress', 'facts', 'table', 'callout'] },
          title: { type: 'string', description: 'Up to 80 characters.' },
          text: { type: 'string', description: 'callout only, up to 600 characters.' },
          tone: { type: 'string', enum: ['good', 'warn', 'bad'], description: 'callout only.' },
          field: { type: 'string', description: 'options only: id of the choice or multi field these cards select. List every option exactly once.' },
          columns: { type: 'array', description: 'table only, 1 to 8 headings.', items: { type: 'string' } },
          rows: { type: 'array', description: 'table only, at most 40 rows with one text per column.', items: { type: 'array', items: { type: 'string' } } },
          items: {
            type: 'array', description: '1 to 12 entries for every type except table and callout.',
            items: {
              type: 'object', additionalProperties: false, required: ['label'],
              properties: {
                label: { type: 'string' }, value: { type: 'string' }, note: { type: 'string' }, badge: { type: 'string' },
                points: { type: 'array', items: { type: 'string' } }, percent: { type: 'number' },
                tone: { type: 'string', enum: ['good', 'warn', 'bad'] },
                state: { type: 'string', enum: ['done', 'active', 'todo', 'failed'] },
              },
            },
          },
        },
      },
    },
    charts: {
      type: 'array', description: 'rich only, at most four charts drawn by the plugin from data. Place one with <div data-chart="chart-id"></div>; unplaced charts follow the html. Use one unit per chart.',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'type', 'title', 'labels', 'series'],
        properties: {
          id: { type: 'string', description: 'Unique lowercase identifier, up to 32 characters.' },
          type: { type: 'string', enum: ['bar', 'line', 'stacked', 'area', 'hbar', 'donut'], description: 'bar compares categories; hbar does so with long labels; line and area show change over an ordered axis; stacked shows parts of each total; donut shows shares of one whole (one series, at most 6 labels). All but bar and line need values of zero or more.' },
          title: { type: 'string', description: 'Up to 80 characters.' },
          unit: { type: 'string', description: 'Unit of every value, up to 16 characters.' },
          labels: { type: 'array', description: '1 to 24 category or time labels.', items: { type: 'string' } },
          series: {
            type: 'array', description: '1 to 4 series with one finite number per label.',
            items: {
              type: 'object', additionalProperties: false, required: ['name', 'values'],
              properties: { name: { type: 'string' }, values: { type: 'array', items: { type: 'number' } } },
            },
          },
        },
      },
    },
  },
};

export function apply(ctx, config = {}) {
  const defaultTheme = THEMES.includes(config?.theme) ? config.theme : undefined;
  const operations = readOperations(config?.operations, text => ctx.logger?.warn?.(text));
  if (ctx.inject) ctx.inject(['commands'], inner => mountOperations(inner, operations));
  ctx.tools.register({
    name: TOOL_NAME,
    host: 'independent',
    description: 'Show an optional interactive preview below the completed reply in DSH Desktop or Web. Prefer choices for follow-up buttons, html for simple allowlisted document fragments, and rich for a self-contained, colorful CSS layout shown open inline (CSS-only controls work; author scripts are not accepted). rich also collects choices and parameters through fields and draws charts and ready-made blocks (stats, selectable option cards, steps, progress, facts, tables, callouts) from data, which suits option comparisons, parameter setup and pre-flight checklists. The tool returns immediately. Use ask_user_question if the answer is required before continuing.' + describeOperations(operations),
    parameters: schema,
    output: {
      schema,
      // The card itself travels in durable metadata: result text is truncated by the host when large, and repeats the arguments in model context.
      render: (_args, preview) => [{ type: 'text', text: `Preview "${preview.title}" (${preview.kind}) is shown below the completed reply. Any response arrives as a new user message.` }],
      presentationMeta: (_args, preview) => preview,
    },
    async execute(args) {
      const preview = normalizePreview(resolveOperations(args, operations));
      if (!preview) throw new Error('Invalid preview. Check the kind, title, HTML, distinct action IDs and labels, and, for rich only, fields (they need an action), blocks (each type needs its own data), operation parameters (each needs a matching field or fixed value) and charts (one finite value per label).');
      if (preview.kind === 'rich' && !preview.theme && defaultTheme) return { ...preview, theme: defaultTheme };
      return preview;
    },
  });
}
