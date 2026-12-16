import { normalizePreview, THEMES, TOOL_NAME } from './protocol.js';
import { describeOperations, mountOperations, readOperations, resolveOperations } from './operations.js';

export const name = 'dsh-interactive-chat-preview';
export const inject = ['tools'];

const schema = {
  type: 'object', additionalProperties: false,
  required: ['version', 'kind', 'title', 'actions'],
  properties: {
    version: { type: 'integer', const: 1 },
    id: { type: 'string', description: 'Optional lowercase id, up to 32 characters. A later card with the same id replaces this one.' },
    kind: { type: 'string', enum: ['choices', 'html', 'rich'], description: 'choices: follow-up buttons only. rich: blocks, charts, fields. html: a plain document fragment.' },
    title: { type: 'string', description: 'Visible heading, up to 160 characters.' },
    html: {
      type: 'string',
      description: 'Last resort, only when no block or chart fits; keep it under 3,000 characters. html kind (required there): text, lists, headings, tables and <button data-action="id">, at most 16,000 characters, no styles. rich kind (optional): also <style>, style attributes and CSS-only radio/checkbox/label/details controls, at most 64,000 characters; place blocks and charts with <div data-block="id"></div> or <div data-chart="id"></div>; color only with --dsh-bg, --dsh-surface, --dsh-fg, --dsh-muted, --dsh-border, --dsh-accent, --dsh-success, --dsh-warning and --dsh-danger. Scripts, links, images, forms, SVG and external resources are removed.',
    },
    actions: {
      type: 'array', description: 'At most five. choices needs two or more; html and rich may use [] for a read-only card.',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'label', 'message'],
        properties: {
          id: { type: 'string', description: 'Unique lowercase identifier, up to 32 characters.' },
          label: { type: 'string', description: 'Unique visible label, up to 64 characters.' },
          message: { type: 'string', description: 'Text sent when the user picks this action, up to 240 characters. With operation it only explains, and nothing is sent.' },
          operation: { type: 'string', description: 'Id of an operation the user configured, as listed in the tool description. The user confirms the exact command; you can never supply one. Every parameter needs a field with the same id and type, or a fixed value in params.' },
          params: {
            type: 'array', description: 'Fixed parameter values of the operation.',
            items: { type: 'object', additionalProperties: false, required: ['id', 'value'], properties: { id: { type: 'string' }, value: { type: 'string' } } },
          },
        },
      },
    },
    fields: {
      type: 'array', description: 'rich only, at most eight, and at least one action is required. Values the user fills in; they are added to the message of the confirmed action. Controls are drawn automatically; to place one yourself in html use <input name="field-id"> (radio, checkbox, number, range or text, with option values) and <output for="field-id">. Never ask for passwords or other secrets.',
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
      type: 'array', description: 'rich only, at most eight, shown in order. The plugin draws them, so give data only. tree: hierarchy, org chart, mind map or file tree as an outline, each item with label and level, optional note and badge, e.g. [{"label":"App","level":0},{"label":"API","level":1}]. stats: label, value, optional note and tone. options: choices to compare with label, optional badge, note, points; set field to a choice or multi field and each item value to one of its option values to make them selectable. steps: a process or timeline with label, note, state. progress: label, percent, note. facts: label, value. table: columns and rows. callout: text and tone.',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'type'],
        properties: {
          id: { type: 'string', description: 'Unique lowercase identifier, up to 32 characters.' },
          type: { type: 'string', enum: ['tree', 'stats', 'options', 'steps', 'progress', 'facts', 'table', 'callout'] },
          title: { type: 'string', description: 'Up to 80 characters.' },
          text: { type: 'string', description: 'callout only, up to 600 characters.' },
          tone: { type: 'string', enum: ['good', 'warn', 'bad'], description: 'callout only.' },
          field: { type: 'string', description: 'options only: id of the choice or multi field these cards select. List every option exactly once.' },
          columns: { type: 'array', description: 'table only, 1 to 8 headings.', items: { type: 'string' } },
          rows: { type: 'array', description: 'table only, at most 40 rows with one text per column.', items: { type: 'array', items: { type: 'string' } } },
          items: {
            type: 'array', description: 'Every type except table and callout. 1 to 12 entries, tree up to 60.',
            items: {
              type: 'object', additionalProperties: false, required: ['label'],
              properties: {
                label: { type: 'string' }, value: { type: 'string' }, note: { type: 'string' }, badge: { type: 'string' },
                level: { type: 'integer', description: 'tree only: 0 for a root, 1 for its children, up to 8.' },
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
      type: 'array', description: 'rich only, at most four charts drawn by the plugin from data. Use one unit per chart.',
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

const BLOCK_NEEDS = {
  tree: '1 to 60 items, each with label (up to 80 characters) and an integer level from 0 to 8; note up to 120, badge up to 24',
  stats: '1 to 12 items, each with label and value (up to 40 characters)',
  options: '1 to 12 items with label; with field, exactly one item per option of that choice or multi field, its value equal to the option value',
  steps: '1 to 12 items with label; state is done, active, todo or failed',
  progress: '1 to 12 items with label and a percent from 0 to 100',
  facts: '1 to 12 items, each with label and value',
  table: '1 to 8 columns and at most 40 rows, each row with one text per column',
  callout: 'text up to 600 characters; tone is good, warn or bad',
};

/** Name the first part that fails on its own, so a retry changes one value instead of redesigning the card. */
function explainRefusal({ title, kind, actions, fields, blocks, charts, theme }) {
  const base = { version: 1, kind: 'rich', title: 'x', actions: [{ id: 'a', label: 'a', message: 'a' }] };
  const filler = [{ id: 'filler', type: 'callout', text: 'x' }];
  const bad = (list, probe) => (Array.isArray(list) ? list.findIndex(item => !normalizePreview({ ...base, ...probe(item) })) : -1);
  const name = item => [item?.id, item?.type].filter(word => typeof word === 'string').map(word => `"${word.slice(0, 40)}"`).join(' ');
  if (!normalizePreview({ ...base, title, blocks: filler })) return 'title must be 1 to 160 characters.';
  if (kind !== 'rich' && (fields ?? blocks ?? charts ?? theme) !== undefined) return 'fields, blocks, charts and theme need kind "rich".';
  let index = bad(fields, field => ({ fields: [field] }));
  if (index >= 0) return `fields[${index}] ${name(fields[index])} needs a lowercase id and a label; choice and multi need 1 to 12 options with distinct values.`;
  if (!normalizePreview({ ...base, actions, fields: actions?.length ? fields : undefined, blocks: filler })) return 'actions must be a list of at most five, each with a distinct lowercase id, a distinct label up to 64 characters and a message up to 240 characters; an operation parameter needs a matching field or a fixed value.';
  index = bad(blocks, block => ({ blocks: [block], fields }));
  if (index >= 0) return `blocks[${index}] ${name(blocks[index])} needs a lowercase id and ${BLOCK_NEEDS[blocks[index]?.type] ?? 'a known type'}.`;
  index = bad(charts, chart => ({ charts: [chart] }));
  if (index >= 0) return `charts[${index}] ${name(charts[index])} needs a lowercase id, a title up to 80 characters, 1 to 24 labels up to 40 characters and 1 to 4 series with one finite number per label; only bar and line take negative numbers, and donut takes one series of at most 6 labels.`;
  return 'Check the limits: choices need two actions, html kind needs html, rich needs blocks, charts, fields or html, fields need an action, at most eight blocks, eight fields and four charts with distinct ids, and one block per selectable field.';
}

export function apply(ctx, config = {}) {
  const defaultTheme = THEMES.includes(config?.theme) ? config.theme : undefined;
  const operations = readOperations(config?.operations, text => ctx.logger?.warn?.(text));
  if (ctx.inject) ctx.inject(['commands'], inner => mountOperations(inner, operations));
  ctx.tools.register({
    name: TOOL_NAME,
    host: 'independent',
    description: 'Show an optional interactive card below the completed reply in DSH Desktop or Web. Call it right away with data: the plugin does all layout and color, so do not plan or design HTML or CSS, and do not draft the card in your reasoning. Pick the first that fits: choices for follow-up buttons; rich with blocks for trees, comparisons, steps, progress, figures, facts, tables and notes; rich with charts for numbers; rich with fields to collect choices and parameters; html only when nothing else fits. If it gets long, show fewer items. The tool returns immediately. Use ask_user_question if the answer is required before continuing.' + describeOperations(operations),
    parameters: schema,
    output: {
      schema,
      // The card itself travels in durable metadata: result text is truncated by the host when large, and repeats the arguments in model context.
      render: (_args, preview) => [{ type: 'text', text: `Preview "${preview.title}" (${preview.kind}) is shown below the completed reply. Any response arrives as a new user message.` }],
      presentationMeta: (_args, preview) => preview,
    },
    async execute(args) {
      const card = resolveOperations(args, operations);
      const preview = normalizePreview(card);
      if (!preview) throw new Error(`Invalid preview. ${explainRefusal(card)} Fix only that and call again.`);
      if (preview.kind === 'rich' && !preview.theme && defaultTheme) return { ...preview, theme: defaultTheme };
      return preview;
    },
  });
}
