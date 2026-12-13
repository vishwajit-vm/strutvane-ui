/**
 * Screen entries as framework 0.5 serves them (hub RFC-0016 §4): the inspector's timeline and a
 * dashboards grid, plus a manifest that carries them. Plain JSON, like a real manifest body.
 */
import { manifest } from './manifest.ts'

/** The inspector's served entry (RFC-0016 §4.1, labels resolved). */
export const inspectorScreen = {
  id: 'inspector',
  type: 'table-timeline',
  typeVersion: 1,
  path: '/inspector',
  title: 'Inspector',
  description: 'Requests, queries, exceptions, jobs and notifications.',
  nav: { group: 'Developer', icon: 'activity', order: 10 },
  list: {
    endpoint: '/_strutvane/inspector/api/entries',
    cursorParam: 'cursor',
    limitParam: 'limit',
    pageSize: { default: 50, max: 100 },
    order: 'newest-first',
  },
  rowKey: 'id',
  timeField: 'createdAt',
  columns: [
    { key: 'createdAt', label: 'Time', format: 'datetime' },
    { key: 'type', label: 'Type', format: 'badge' },
    { key: 'summary', label: 'Summary', format: 'text' },
    { key: 'status', label: 'Status', format: 'badge' },
    { key: 'durationMs', label: 'Duration', format: 'duration-ms' },
  ],
  tabs: [
    { id: 'all', label: 'All', filters: {} },
    { id: 'requests', label: 'Requests', filters: { type: 'request' } },
    { id: 'queries', label: 'Queries', filters: { type: 'query' } },
    { id: 'exceptions', label: 'Exceptions', filters: { type: 'exception' } },
  ],
  filters: [
    {
      kind: 'enum',
      param: 'type',
      label: 'Type',
      options: [
        { value: 'request', label: 'Request' },
        { value: 'query', label: 'Query' },
        { value: 'exception', label: 'Exception' },
      ],
    },
    { kind: 'text', param: 'status', label: 'Status', maxLength: 32 },
    { kind: 'text', param: 'request_id', label: 'Request id', maxLength: 64 },
  ],
  detail: {
    endpoint: '/_strutvane/inspector/api/entries/{id}',
    fields: [
      { key: 'summary', label: 'Summary', format: 'text' },
      { key: 'requestId', label: 'Request id', format: 'id' },
      {
        key: 'content.sql',
        label: 'SQL',
        format: 'code',
        showIf: { key: 'type', equals: 'query' },
      },
      {
        key: 'content.stack',
        label: 'Stack',
        format: 'code',
        showIf: { key: 'type', equals: 'exception' },
      },
      { key: 'content', label: 'Details', format: 'json' },
    ],
  },
  links: [
    {
      from: 'row',
      label: 'Same request',
      screen: 'inspector',
      filters: { request_id: '{requestId}' },
      when: 'requestId',
    },
    {
      from: 'detail',
      label: 'Other entries of this request',
      screen: 'inspector',
      filters: { request_id: '{requestId}' },
      when: 'requestId',
    },
  ],
  refresh: { seconds: 10 },
} as const

/** A dashboards entry (RFC-0016 §4.2). */
export const salesScreen = {
  id: 'dashboards.sales',
  type: 'widget-grid',
  typeVersion: 1,
  path: '/dashboards/sales',
  title: 'Sales',
  nav: { group: 'Dashboards', icon: 'layout-dashboard', order: 100 },
  layout: { endpoint: '/api/_dashboards/sales' },
  refresh: { seconds: 60 },
} as const

/** A manifest body with both screens and one navigation link. */
export function manifestWithScreens(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...(JSON.parse(JSON.stringify(manifest)) as Record<string, unknown>),
    screensVersion: 1,
    screens: [salesScreen, inspectorScreen],
    navigation: [
      {
        name: 'billing',
        label: 'Billing',
        path: '/billing',
        icon: 'credit-card',
        group: 'Account',
        order: 50,
      },
    ],
    ...extra,
  }
}

/** A deep, mutable copy of a fixture entry (to break one member in a test). */
export function copy<T>(value: T): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>
}
