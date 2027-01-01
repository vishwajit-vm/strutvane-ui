/**
 * `<FilterBar>`: add filter chips and remove them.
 *
 * Pick a filterable field, one of ITS allowed operators, and a value. The value goes through
 * `buildFilter` (the same function that parses URLs), so the UI can never send a filter the server
 * would reject. Active filters render as a labelled list of removable chips.
 *
 * The value box fits the field ({@link filterValueKind}), so nobody has to know the API's value
 * formats: a Yes/No choice for booleans, the allowed values for an enum (`is` / `is not`), a date
 * picker for dates, and a date-and-time picker for instants, read in the viewer's time zone and sent
 * as the ISO instant the API requires (typing `2027-01-01` into a text box was refused). The field
 * picked first is the first one a person filters by, not the record id.
 *
 * @module
 */
import type {
  FieldDescriptor,
  FilterOperator,
  ResourceDescriptor,
} from '@strutvane/framework/contracts'
import { type FormEvent, type ReactElement, useId, useState } from 'react'
import { buildFilter, type SimpleFilter } from '../core/filter-builder.ts'
import type { MessageParams } from '../core/messages.ts'
import { useStrutvane } from './context.ts'
import { useSkins } from './design-hooks.ts'
import { fromLocalInput } from './widgets.tsx'

type Translate = (key: string, params?: MessageParams) => string

/** Human-readable chip text, e.g. "Status is any of draft, sent". */
export function describeFilter(
  f: SimpleFilter,
  field: FieldDescriptor | undefined,
  t: Translate,
): string {
  const attribute = field?.label ?? f.field
  const operator = t(`ui.op.${f.op}`)
  switch (f.op) {
    case 'isNull':
    case 'isNotNull':
      return t('ui.filter.chipNull', { attribute, operator })
    case 'in':
    case 'nin':
      return t('ui.filter.chip', { attribute, operator, value: f.values.join(', ') })
    case 'between':
      return t('ui.filter.chipBetween', { attribute, operator, from: f.from, to: f.to })
    default:
      return t('ui.filter.chip', { attribute, operator, value: String(f.value) })
  }
}

/** Split the value box into raw values for an operator (`in` takes a comma-separated list). */
export function rawFilterValues(op: FilterOperator, value: string, valueTo: string): string[] {
  if (op === 'isNull' || op === 'isNotNull') return ['true']
  if (op === 'between') return [value.trim(), valueTo.trim()]
  if (op === 'in' || op === 'nin') {
    return value
      .split(',')
      .map((v) => v.trim())
      .filter((v) => v !== '')
  }
  // Text operators keep inner spaces; trimming the ends avoids accidental whitespace matches.
  return [value.trim()]
}

/** The value box a filter needs: see {@link filterValueKind}. */
export type FilterValueKind = 'boolean' | 'choice' | 'date' | 'datetime' | 'text'

/** Field types whose filter values are instants (ISO-8601 with an offset). */
const INSTANT_FIELD_TYPES: ReadonlySet<string> = new Set(['datetime', 'timestamp'])

/**
 * The value box for a field and operator: `boolean` (Yes/No), `choice` (one of an enum's values, for
 * the single-value operators), `date`, `datetime` (a local date and time, sent as an ISO instant), or
 * `text` (everything else, and every list operator such as `is any of`).
 *
 * @example
 * filterValueKind(statusField, 'eq') // 'choice'
 * filterValueKind(statusField, 'in') // 'text' (comma-separated values)
 */
export function filterValueKind(field: FieldDescriptor, op: FilterOperator | ''): FilterValueKind {
  if (field.type === 'boolean') return 'boolean'
  if (op === 'in' || op === 'nin') return 'text'
  if (field.type === 'enum' && field.enumValues !== undefined && (op === 'eq' || op === 'ne'))
    return 'choice'
  if (field.type === 'date') return 'date'
  if (INSTANT_FIELD_TYPES.has(field.type)) return 'datetime'
  return 'text'
}

/**
 * The field the filter form starts on: the first filterable field that is not the record's id
 * (hardly anyone filters by id, and starting there made the form look technical), else the first.
 *
 * @example
 * defaultFilterField([idField, statusField])?.name // 'status'
 */
export function defaultFilterField(
  filterable: readonly FieldDescriptor[],
): FieldDescriptor | undefined {
  return filterable.find((f) => f.type !== 'id') ?? filterable[0]
}

/** Props of {@link FilterBar}. */
export interface FilterBarProps {
  readonly resource: ResourceDescriptor
  readonly filters: readonly SimpleFilter[]
  readonly onAdd: (filter: SimpleFilter) => void
  readonly onRemove: (index: number) => void
  /** Render the active-filter chips here (default). The list page renders its own, with search. */
  readonly showChips?: boolean
}

/** Filter chips for one resource. Renders nothing when no field is filterable. */
export function FilterBar({
  resource,
  filters,
  onAdd,
  onRemove,
  showChips = true,
}: FilterBarProps): ReactElement | null {
  const { t } = useStrutvane()
  const { Select, Button, Chip } = useSkins()
  const filterable = resource.fields.filter((f) => f.filterOperators.length > 0)
  const ids = useId()
  const [fieldName, setFieldName] = useState(defaultFilterField(filterable)?.name ?? '')
  const field = filterable.find((f) => f.name === fieldName)
  const [op, setOp] = useState<FilterOperator | ''>(field?.filterOperators[0] ?? '')
  const [value, setValue] = useState('')
  const [valueTo, setValueTo] = useState('')
  const [error, setError] = useState<string | null>(null)

  if (filterable.length === 0) return null

  const needsValue = op !== 'isNull' && op !== 'isNotNull' && op !== ''
  const isList = op === 'in' || op === 'nin'
  const kind = field ? filterValueKind(field, op) : 'text'
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!field || op === '') return
    const raw = rawFilterValues(op, value, valueTo)
    // A date-and-time picker gives the viewer's wall clock; the API wants an ISO instant.
    const values = kind === 'datetime' ? raw.map((v) => fromLocalInput(v) ?? v) : raw
    const built = buildFilter(field, op, values)
    if (!built.ok) {
      setError(t('ui.filter.invalid', { attribute: field.label }))
      return
    }
    setError(null)
    setValue('')
    setValueTo('')
    onAdd(built.filter)
  }

  const describedBy = [isList ? `${ids}-help` : undefined, error ? `${ids}-error` : undefined]
    .filter((x) => x !== undefined)
    .join(' ')

  return (
    <div data-sv-part="filters">
      <form
        aria-label={t('ui.filter.form', { resource: resource.pluralLabel })}
        onSubmit={submit}
        noValidate
      >
        <label htmlFor={`${ids}-field`}>{t('ui.filter.field')}</label>
        <Select
          id={`${ids}-field`}
          value={fieldName}
          onChange={(e) => {
            const next = filterable.find((f) => f.name === e.target.value)
            setFieldName(e.target.value)
            setOp(next?.filterOperators[0] ?? '')
            // A value typed for another field rarely fits this one (and a choice may not exist).
            setValue('')
            setValueTo('')
            setError(null)
          }}
        >
          {filterable.map((f) => (
            <option key={f.name} value={f.name}>
              {f.label}
            </option>
          ))}
        </Select>
        <label htmlFor={`${ids}-op`}>{t('ui.filter.operator')}</label>
        <Select
          id={`${ids}-op`}
          value={op}
          onChange={(e) => {
            const next = field?.filterOperators.find((o) => o === e.target.value)
            if (!next) return
            // Switching between a choice and a text box (is ↔ is any of) starts the value afresh.
            if (field && filterValueKind(field, next) !== kind) {
              setValue('')
              setValueTo('')
            }
            setOp(next)
          }}
        >
          {(field?.filterOperators ?? []).map((o) => (
            <option key={o} value={o}>
              {t(`ui.op.${o}`)}
            </option>
          ))}
        </Select>
        {needsValue && (
          <>
            <label htmlFor={`${ids}-value`}>
              {op === 'between' ? t('ui.filter.from') : t('ui.filter.value')}
            </label>
            <FilterValueInput
              id={`${ids}-value`}
              kind={kind}
              field={field}
              value={value}
              invalid={error !== null}
              describedBy={describedBy || undefined}
              onChange={setValue}
            />
            {isList && <p id={`${ids}-help`}>{t('ui.filter.valuesHelp')}</p>}
          </>
        )}
        {op === 'between' && (
          <>
            <label htmlFor={`${ids}-to`}>{t('ui.filter.to')}</label>
            <FilterValueInput
              id={`${ids}-to`}
              kind={kind}
              field={field}
              value={valueTo}
              invalid={error !== null}
              describedBy={error ? `${ids}-error` : undefined}
              onChange={setValueTo}
            />
          </>
        )}
        <Button type="submit">{t('ui.filter.add')}</Button>
        {error && (
          <p id={`${ids}-error`} role="alert">
            {error}
          </p>
        )}
      </form>
      {showChips && filters.length > 0 && (
        <ul aria-label={t('ui.filter.active')}>
          {filters.map((f, i) => {
            const text = describeFilter(
              f,
              resource.fields.find((x) => x.name === f.field),
              t,
            )
            return (
              <li key={`${f.field}-${f.op}`}>
                <Chip
                  remove={
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('ui.filter.remove', { filter: text })}
                      onClick={() => onRemove(i)}
                    >
                      ×
                    </Button>
                  }
                >
                  {text}
                </Chip>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** The value box of the filter form, fitted to the field (see {@link filterValueKind}). */
function FilterValueInput(props: {
  readonly id: string
  readonly kind: FilterValueKind
  readonly field: FieldDescriptor | undefined
  readonly value: string
  readonly invalid: boolean
  readonly describedBy: string | undefined
  readonly onChange: (value: string) => void
}): ReactElement {
  const { t } = useStrutvane()
  const { Select, Input } = useSkins()
  const common = {
    id: props.id,
    value: props.value,
    'aria-invalid': props.invalid ? true : undefined,
    'aria-describedby': props.describedBy,
  }
  if (props.kind === 'boolean' || props.kind === 'choice') {
    // The option values are exactly what `buildFilter` accepts (`true`/`false`, an enum value).
    const options =
      props.kind === 'boolean'
        ? [
            { value: 'true', label: t('ui.cell.yes') },
            { value: 'false', label: t('ui.cell.no') },
          ]
        : (props.field?.enumValues ?? []).map((v) => ({ value: v, label: v }))
    return (
      <Select {...common} onChange={(e) => props.onChange(e.target.value)}>
        <option value="">{t('ui.form.select')}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    )
  }
  const type =
    props.kind === 'date' ? 'date' : props.kind === 'datetime' ? 'datetime-local' : 'text'
  return <Input {...common} type={type} onChange={(e) => props.onChange(e.target.value)} />
}
