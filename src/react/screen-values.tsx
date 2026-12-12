/**
 * Drawing screen values (hub RFC-0016 §3.5 "Rendering rules"): every format as React text nodes.
 *
 * No value ever becomes markup: there is no `dangerouslySetInnerHTML`, no Markdown and no HTML in
 * any format. `code` is a `<pre>` text node with a Copy button (it copies text), `json` a
 * collapsible tree of text nodes (`<details>`), `badge` the design's `Badge` with the value as its
 * text, `datetime` the viewer's local time with the UTC instant as the `title`. Whatever a row
 * holds (an attacker's path, user agent or SQL recorded by the inspector) is shown as characters.
 *
 * @module
 */
import { type ReactElement, type ReactNode, useState } from 'react'
import {
  badgeTone,
  formatScreenValue,
  JSON_LIMITS,
  type JsonNode,
  jsonTree,
  jsonTreeTruncated,
  truncateText,
} from '../core/screen-format.ts'
import type { ScreenValueFormat } from '../core/screens.ts'
import { useStrutvane } from './context.ts'
import { useSkins } from './design-hooks.ts'

/** Props of {@link ScreenValue}. */
export interface ScreenValueProps {
  readonly value: unknown
  readonly format: ScreenValueFormat
  /** Where it is drawn: a table cell cuts long text; the detail panel shows it whole. */
  readonly place: 'cell' | 'detail'
  /** The field's label, for the Copy button's accessible name. */
  readonly label: string
}

/** One value, drawn as text in its format. */
export function ScreenValue(props: ScreenValueProps): ReactElement {
  const { locale } = useStrutvane()
  const { Badge } = useSkins()
  const { value, format, place } = props
  const formatted = formatScreenValue(value, format, locale)
  const empty = value === undefined || value === null
  if (empty) return <span data-sv-part="screen-value-empty">{formatted.text}</span>
  if (format === 'badge')
    return <Badge tone={badgeTone(value)}>{truncateText(formatted.text, 40)}</Badge>
  if (format === 'datetime')
    return (
      <time data-sv-part="screen-time" title={formatted.title} dateTime={formatted.title}>
        {formatted.text}
      </time>
    )
  if (place === 'cell') {
    const text = format === 'json' ? formatted.text.replace(/\s+/g, ' ') : formatted.text
    const shown = truncateText(text)
    const mono = format === 'code' || format === 'id' || format === 'json'
    return (
      <span
        data-sv-part={mono ? 'screen-mono' : 'screen-text'}
        title={shown === text ? undefined : truncateText(text, 2000)}
      >
        {shown}
      </span>
    )
  }
  if (format === 'code') return <CodeValue text={formatted.text} label={props.label} />
  if (format === 'json' && typeof value === 'object') return <JsonValue value={value} />
  if (format === 'id' || format === 'json')
    return <code data-sv-part="screen-mono">{formatted.text}</code>
  return <span data-sv-part="screen-text">{formatted.text}</span>
}

/** A `code` value: a `<pre>` text node with a Copy button. */
function CodeValue(props: { readonly text: string; readonly label: string }): ReactElement {
  const { t } = useStrutvane()
  const { Button } = useSkins()
  const [copied, setCopied] = useState(false)
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  return (
    <div data-sv-part="screen-code">
      <pre>{props.text}</pre>
      {clipboard ? (
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('ui.screen.copyNamed', { field: props.label })}
          onClick={() => {
            clipboard.writeText(props.text).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }}
        >
          {t('ui.screen.copy')}
        </Button>
      ) : null}
      <span role="status">{copied ? t('ui.screen.copied') : ''}</span>
    </div>
  )
}

/** A `json` value: a collapsible tree of text nodes, bounded, with "Show more". */
function JsonValue(props: { readonly value: unknown }): ReactElement {
  const { t } = useStrutvane()
  const { Button } = useSkins()
  const [limits, setLimits] = useState(JSON_LIMITS)
  const tree = jsonTree(props.value, limits)
  return (
    <div data-sv-part="screen-json">
      <JsonChildren node={tree} />
      {jsonTreeTruncated(tree) ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setLimits((l) => ({ depth: l.depth + 6, keys: l.keys * 2 }))}
        >
          {t('ui.screen.showMore')}
        </Button>
      ) : null}
    </div>
  )
}

function JsonChildren(props: { readonly node: JsonNode }): ReactNode {
  const { node } = props
  if (node.kind === 'value') return <span>{node.text}</span>
  return (
    <ul data-sv-part="screen-json-list">
      {node.children.map((child) => (
        <li key={child.key}>
          <JsonEntry node={child} />
        </li>
      ))}
      {node.hidden > 0 ? <li aria-hidden="true">…</li> : null}
    </ul>
  )
}

function JsonEntry(props: { readonly node: JsonNode }): ReactElement {
  const { t } = useStrutvane()
  const { node } = props
  if (node.kind === 'value')
    return (
      <span>
        <span data-sv-part="screen-json-key">{node.key}</span>: <span>{node.text}</span>
      </span>
    )
  return (
    <details open={node.size <= 10}>
      <summary>
        <span data-sv-part="screen-json-key">{node.key}</span> {node.array ? '[ ]' : '{ }'}{' '}
        {t('ui.screen.items', { count: node.size })}
      </summary>
      <JsonChildren node={node} />
    </details>
  )
}
