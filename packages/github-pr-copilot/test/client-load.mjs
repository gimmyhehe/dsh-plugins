/**
 * Offline client-bundle load test: executes lib/client.js exactly the way the
 * browser's `__ModuleLoader__` would (register factory → materialize with
 * require → call apply(ctx)), with stub React and a recording cordis-ish ctx.
 * Catches require-time and registration-time crashes before they only show up
 * in the user's browser console.
 *
 * Usage: node test/client-load.mjs
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

/* Minimal React createElement/useState/useEffect/useReducer/Fragment, enough
   for the panel tree to be CONSTRUCTED (not rendered). */
const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  Fragment: Symbol.for('react.fragment'),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useReducer: (reducer, initial) => [initial, () => {}],
}
React.default = React

const moduleTable = new Map()
const factories = new Map()
globalThis.window = {
  __ModuleLoader__: {
    load: ({ id, factory }) => { factories.set(id, factory) },
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
}
globalThis.document = {
  createElement: () => {
    const node = {
      setAttribute() {}, append() {}, remove() {}, addEventListener() {},
      style: { cssText: '' }, dataset: {}, className: '', title: '', type: '',
    }
    return node
  },
  head: { append() {} },
  body: { },
  querySelectorAll: () => [],
  querySelector: () => null,
}
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
}
globalThis.sessionStorage = {
  getItem: () => null,
  setItem: () => {},
}
globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) })
globalThis.setTimeout = setTimeout

const requireFromTable = (spec) => {
  if (spec === 'react') return React
  if (moduleTable.has(spec)) return moduleTable.get(spec)
  throw new Error(`require("${spec}") missed the module table`)
}

/* 1. Script execution only REGISTERS the factory. */
const runScript = new Function('window', 'document', 'sessionStorage', 'setTimeout', source)
runScript(globalThis.window, globalThis.document, globalThis.sessionStorage, globalThis.setTimeout)
assert.equal(factories.size, 1, 'exactly one factory registered')
const id = [...factories.keys()][0]
assert.equal(id, 'dsh-github-pr-copilot')

/* 2. Materialization runs the module body and returns its exports. */
const exports = factories.get(id)(requireFromTable)
assert.equal(exports.name, 'github-pr-copilot')
assert.deepEqual(exports.inject, ['slots', 'layout', 'uiWorkspace', 'locale', 'workspaces'])
assert.equal(typeof exports.apply, 'function')
assert.equal(typeof exports.PANEL_ID, 'string')
moduleTable.set('dsh-github-pr-copilot', exports)

/* 3. apply(ctx) registers the slots without touching anything else. */
const registrations = { main: [], panellist: [] }
const slotService = {
  inject: (slotName, callback) => {
    const collected = []
    if (slotName === 'main') registrations.main = collected
    if (slotName === 'sidebar.panellist') registrations.panellist = collected
    // The real contract: callback() returns one disposer or an iterable of
    // them. Generator callbacks are called to get the iterable.
    const result = callback()
    if (result !== undefined && typeof result[Symbol.iterator] === 'function') {
      for (const entry of result) collected.push(entry)
    } else {
      collected.push(result)
    }
  },
  register: (options, component) => ({ options, component }),
}
const effects = []
const ctx = {
  slots: slotService,
  locale: {
    resolveText: ({ zh }) => zh,
    subscribe: () => () => {},
    getSnapshot: () => ({ id: 'zh-CN' }),
  },
  effect: (disposer, tag) => { effects.push(tag) },
  uiWorkspace: { openSession: () => {} },
  layout: { selectPanel: () => {} },
  workspaces: {
    list: {
      subscribe: () => () => {},
      getSnapshot: () => ({ items: [{ workspaceId: 'w1', path: '/tmp/w1' }] }),
    },
  },
}

exports.apply(ctx)

assert.equal(registrations.main.length, 1, 'one main slot registration')
const mainReg = registrations.main[0]
assert.equal(mainReg.options.name, 'main')
assert.equal(mainReg.options.key, exports.PANEL_ID)
assert.equal(typeof mainReg.options.inject, 'function')
assert.equal(typeof mainReg.component, 'function')
const face = mainReg.options.inject()
assert.equal(face.ctx, ctx)
assert.equal(typeof face.t, 'function')
assert.equal(face.t('你好', 'hello'), '你好')

assert.equal(registrations.panellist.length, 1, 'one sidebar registration')
const panelReg = registrations.panellist[0]
assert.equal(panelReg.options.id, exports.PANEL_ID)
assert.equal(typeof panelReg.options.label, 'function')
assert.equal(panelReg.options.label(), 'GitHub PR')
assert.equal(typeof panelReg.component, 'function')
const icon = panelReg.component({ size: 16 })
assert.equal(typeof icon.type, 'function', 'icon renders the GithubMark component')
assert.equal(icon.props.size, 16)

assert.ok(effects.includes('github-pr-copilot: panel styles'), 'style effect registered')
assert.ok(effects.includes('github-pr-copilot: workspace row buttons'), 'workspace-entry effect registered')

console.log('✓ client bundle: script registration, materialization, apply(), both slots, and the style effect all run clean')
