// Adapted from DeepSeek Harness dsh-v0.2.2-rc.1 (MIT, see docs/LICENSE-DeepSeek-Harness).
/**
 * ModelSelect: the composer's named model seat (`conversation.input.model`).
 * The root menu drills into the shared model directory, the Polza upstream
 * provider list for the selected model, and the reasoning effort list. The trigger (313:14108's
 * ToggleButton) shows both: model name + effort in the caption tone.
 * Model catalogs above four entries show search, which retains focus while
 * ↑/↓ cycle the highlighted result; Enter and Tab accept it. Smaller model
 * catalogs, root panes, and effort panes move focus between rows. Escape and Shift+Tab leave a drilled pane first and otherwise close
 * back to the trigger. A drilled pane focuses the current effort or model
 * search field. Provider headings paint their background only while pinned
 * by scrolling. Clearing a query restores the full list and search focus.
 * Selecting restores trigger focus without a ring until the trigger loses focus
 * or the menu reopens. Mobile devices restore button focus when opening or
 * drilling; model search takes focus only after explicit user input.
 * Model names match a case-insensitive ordered subsequence
 * within each provider group, ranked by
 * prefix, alignment score, then catalog order. Returning to the root pane
 * hands focus back to the cell that opened it. Data and submission ride the
 * same per-session ModelDirectory as the /model popup; exact-model reasoning
 * metadata and the selected effort come from the Host rather than a
 * client-owned vocabulary. A rejected selection announces through the shared
 * transient Toast anchored to the composer card; the in-menu strip with
 * Retry remains the catalog-load surface. While the directory's pending
 * selection is unsettled, the trigger shows a spinner in place of its
 * chevron, and each row whose value that selection carries shows one in place
 * of its check mark.
 */
import { MenuGroup, MenuSurface, observeStickyMenuGroups } from '@deepseek-ai/dsh-client-ui-primitives'
import {
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type KeyboardEvent, type FocusEvent,
} from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import type { ModelSelection } from '@deepseek-ai/dsh-api-remotes/client'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconChevronUpOutlineRegular, IconCloseFillRegular,
  IconDataOutlineRegular, IconQuestionOutlineRegular, IconWarningOutlineRegular, Input, isMobileDevice, StateDot, Tag, Toast,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ModelLabelOwner, ModelSelectInjected } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PolzaStore } from '../api.ts'
import type { PolzaKey, T } from '../locale.ts'
import { BRAND_LIME, PolzaMark } from '../brand.tsx'
import { useModelProvider } from './useModelProvider.ts'
import css from './ModelSelect.module.css'
import { orderModelProviders } from './provider-order.ts'
import { rankByName } from './rank-by-name.ts'
import { providerReasoningLevels } from '../../provider-reasoning.ts'
import type { ReasoningLevel } from '../../reasoning.ts'

/** The root menu or a drilled-in list. */
type Pane = 'root' | 'model' | 'provider' | 'effort'

const EFFORT_LABELS = new Map<string, PolzaKey>([
  ['minimal', 'effortMinimal'], ['low', 'effortLow'], ['medium', 'effortMedium'],
  ['high', 'effortHigh'], ['xhigh', 'effortXhigh'], ['max', 'effortMax'],
])

/** One dynamic effort row; undefined means preserve the provider default. */
interface EffortChoice {
  key: string
  effort: string | undefined
  label: string
  disabledReason?: string
}

/**
 * Render the composer model seat.
 * @param props - owner share (locked) + injected face (shared directory
 * store/verbs) + the standard locale seat.
 * @returns the trigger and, while open, the two-level menu.
 */
export function ModelSelect(
  { locked, available, directory, load, select, resolveText, t, store, providerT }:
  ModelSelectInjected & { locked: boolean } & PropsLocale<'model'>
    & { store: PolzaStore; providerT: T },
) {
  const state = useSyncExternalStore(
    fn => directory.subscribe(fn),
    () => directory.getSnapshot(),
  )
  const [open, setOpen] = useState(false)
  const [pane, setPane] = useState<Pane>('root')
  const [query, setQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState<number | null>(null)
  const [effortDraft, setEffortDraft] = useState<string>()
  const [effortDrag, setEffortDrag] = useState<number>()
  const [effortGlide, setEffortGlide] = useState(false)
  const [effortAnchor, setEffortAnchor] = useState<{ right: number; bottom: number }>()
  const effortSaving = useRef(false)
  const [selectionFocus, setSelectionFocus] = useState(false)
  // The in-menu error strip serves catalog loads (its Retry re-runs the
  // load); a rejected SELECTION announces through the transient toast
  // instead, so the strip renders only while the latest failure-capable
  // action was a load.
  const lastActionRef = useRef<'load' | 'select'>('load')
  const [toast, setToast] = useState<{ seq: number; text: string } | null>(null)
  const toastSeq = useRef(0)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const effortSliderRef = useRef<HTMLInputElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const groupsRef = useRef<HTMLDivElement | null>(null)
  const providerFocus = useRef<string | undefined>(undefined)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const id = useId()
  // CSS anchor positioning (as in harness 0.2.2-rc.4): the trigger names the anchor, the portaled card follows it.
  const anchorStyle: CSSProperties & Record<'--dsh-model-anchor' | '--pz-effort-accent', string> = {
    '--dsh-model-anchor': `--dsh-model-${id.replaceAll(':', '')}`,
    '--pz-effort-accent': BRAND_LIME,
  }

  const accountProviderName = t('provider.account')
  const groups = useMemo(() => orderModelProviders(state.groups).map(group => ({
    ...group,
    provider: {
      id: group.id,
      name: group.id === 'deepseek-account' ? accountProviderName : group.name,
    },
  })), [state.groups, accountProviderName])
  const choices = useMemo(() => groups.flatMap(group =>
    group.models.map(model => ({
      group,
      model,
      selection: {
        provider: group.id,
        model: model.id,
        ...model.reasoning?.defaultEffort === undefined
          ? {}
          : { reasoningEffort: model.reasoning.defaultEffort },
      } satisfies ModelSelection,
    }))), [groups])
  const showSearch = choices.length > 4
  const filteredGroups = useMemo(() => groups.map(group => ({
    ...group, models: rankByName(group.models, showSearch ? query.trim() : ''),
  })).filter(group => group.models.length > 0), [groups, query, showSearch])
  const visibleModels = useMemo(() => filteredGroups.flatMap(group => group.models.map(model => ({
    provider: group.id, model: model.id,
  }))), [filteredGroups])
  const currentVisibleIndex = visibleModels.findIndex(model =>
    model.provider === state.current?.provider && model.model === state.current.model)
  const activeModelIndex = Math.min(highlightedIndex ?? Math.max(0, currentVisibleIndex), visibleModels.length - 1)
  const selectedIndex = state.current === null
    ? -1
    : choices.findIndex(c => c.selection.provider === state.current?.provider && c.selection.model === state.current.model)
  const currentChoice = choices[selectedIndex]
  const polzaModel = currentChoice?.selection.provider === 'polza' ? currentChoice.selection.model : undefined
  const upstream = useModelProvider(store, polzaModel, open, async (providers): Promise<void> => {
    const current = state.current
    const effort = current?.reasoningEffort
    if (current === null || effort === undefined || routeReasoning === undefined
      || providerReasoningLevels(routeReasoning, providers).includes(effort as ReasoningLevel)) return
    const result = await select({ provider: current.provider, model: current.model })
    if (result !== undefined && !result.ok) settleSelection(result)
  })
  const providerSummary = upstream.selected.join(', ') || providerT('providerAuto')
  const availableProviders = upstream.providers.filter(provider => !upstream.selected.includes(provider))
  const providerLocked = locked || state.pending !== null || !upstream.ready
  const providerPrices = new Map(Object.entries(upstream.prices ?? {}))
  const unofficialProviders = new Set(upstream.unofficial)
  const showProviderListTitles = unofficialProviders.size > 0 && upstream.selected.length > 0 && availableProviders.length > 0
  const reasoning = currentChoice?.model.reasoning
  const routeReasoning = upstream.reasoning !== undefined && upstream.providers.length > 0
    ? new Map(Object.entries(upstream.reasoning))
    : undefined
  const levels = routeReasoning === undefined ? undefined : providerReasoningLevels(routeReasoning, upstream.selected)
  const offBlockers = routeReasoning !== undefined && providerReasoningLevels(routeReasoning).includes('off')
    ? upstream.selected.filter(provider => !routeReasoning.get(provider)?.includes('off'))
    : []
  const showEffort = reasoning !== undefined || (polzaModel !== undefined
    && ((levels?.length ?? 0) > 0 || offBlockers.length > 0 || state.current?.reasoningEffort !== undefined))
  const visibleEfforts = levels !== undefined ? levels.map(effort => ({
    id: effort,
    name: reasoning?.efforts.find(level => level.id === effort)?.name ?? effort.charAt(0).toUpperCase() + effort.slice(1),
  })) : polzaModel !== undefined && (upstream.selected.length > 0 || (open && upstream.status === 'loading'))
    ? [] : reasoning?.efforts ?? []
  const effectiveEffort = state.current?.reasoningEffort ?? reasoning?.defaultEffort
  const effortName = (effort: string, name: string): string => {
    const label = EFFORT_LABELS.get(effort)
    return polzaModel !== undefined && label !== undefined ? providerT(label) : name
  }
  const effortLabel = currentChoice === undefined
    ? undefined
    : !showEffort
      ? state.retainedEffort
      : effectiveEffort === undefined
        ? t('effort.providerDefault')
        : polzaModel !== undefined && effectiveEffort === 'off' && visibleEfforts.some(level => level.id === 'off')
          ? providerT('reasoningDisabled')
          : effortName(effectiveEffort, visibleEfforts.find(level => level.id === effectiveEffort)?.name ?? effectiveEffort)
  const effortChoices: readonly EffortChoice[] = showEffort ? [
    ...reasoning?.defaultEffort === undefined
      ? [{ key: 'provider-default', effort: undefined, label: t('effort.providerDefault') }]
      : [],
    ...(offBlockers.length > 0 ? [{
      key: 'effort:off', effort: 'off', label: providerT('reasoningOff'),
      disabledReason: providerT('reasoningOffUnavailable', { providers: offBlockers.join(', ') }),
    }] : []),
    ...visibleEfforts.map(effort => ({
      key: `effort:${effort.id}`,
      effort: effort.id,
      label: polzaModel !== undefined && effort.id === 'off' ? providerT('reasoningOff') : effortName(effort.id, effort.name),
    })),
  ] : []
  const effortSteps = polzaModel === undefined ? [] : effortChoices.filter(level => level.disabledReason === undefined)
  const draftStep = effortSteps.findIndex(level => level.key === effortDraft)
  const sliderValue = effortDrag ?? (draftStep >= 0 ? draftStep : Math.max(0, effortSteps.findIndex(level => level.effort === effectiveEffort)))
  const sliderStep = Math.round(sliderValue)
  const sliderChoice = effortSteps[sliderStep]
  const sliderProgress = sliderValue / Math.max(1, effortSteps.length - 1)
  const displayedEffort = sliderChoice?.effort === 'off' ? providerT('reasoningDisabled') : sliderChoice?.label ?? effortLabel
  const unavailableOff = effortChoices.find(level => level.disabledReason !== undefined)
  const { pending } = state
  const busy = pending !== null

  useLayoutEffect(() => {
    if (!open || pane !== 'effort' || polzaModel === undefined) return
    // The trigger's label may change width after a selection. Keep this pane anchored to its opening position.
    const measure = () => {
      const anchor = triggerRef.current?.getBoundingClientRect()
      const menu = menuRef.current?.getBoundingClientRect()
      if (anchor === undefined || menu === undefined) return
      const viewportWidth = document.documentElement.clientWidth
      const maxRight = Math.max(12, viewportWidth - menu.width - 12)
      const right = Math.min(maxRight, Math.max(12, viewportWidth - anchor.right))
      setEffortAnchor({ right, bottom: window.innerHeight - anchor.top + 8 })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => { window.removeEventListener('resize', measure) }
  }, [open, pane, polzaModel])

  const reload = (): void => {
    lastActionRef.current = 'load'
    load()
  }

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: MouseEvent): void => {
      // The portaled card is outside the trigger subtree; check both.
      if (rootRef.current?.contains(event.target as Node) === true) return
      if (menuRef.current?.contains(event.target as Node) === true) return
      setOpen(false)
    }
    document.addEventListener('mousedown', closeOutside)
    return () => { document.removeEventListener('mousedown', closeOutside) }
  }, [open])

  useLayoutEffect(() => {
    if (!showSearch) {
      setQuery('')
      setHighlightedIndex(null)
    }
  }, [showSearch])

  // Pane switches unmount the focused row; restore focus inside the menu so
  // keyboard navigation remains available.
  const paneFocus = useRef<'drill' | Exclude<Pane, 'root'> | null>(null)
  const previousShowSearch = useRef(showSearch)
  useEffect(() => {
    const changedSearchMode = previousShowSearch.current !== showSearch
    previousShowSearch.current = showSearch
    const intent = paneFocus.current ?? (changedSearchMode && pane === 'model' ? 'drill' : null)
    paneFocus.current = null
    if (!open || intent === null) return
    if (intent === 'drill') {
      if (pane === 'effort' && effortSliderRef.current !== null) {
        effortSliderRef.current.focus()
        return
      }
      if (pane === 'model' && showSearch && !isMobileDevice()) {
        searchRef.current?.focus()
        return
      }
      // The checked row is the value in use; a pane without one opens on its
      // first row.
      const checked = menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]:not([disabled])')
      const target = checked ?? itemRefs.current.find(item => item !== null && !item.disabled)
      // Rows a selection in flight disabled cannot take the keyboard; the
      // trigger does, so the card's keys still reach the menu.
      ;(target ?? triggerRef.current)?.focus()
      return
    }
    const index = intent === 'provider' ? 1 : intent === 'effort' ? (polzaModel === undefined ? 1 : 2) : 0
    const cell = itemRefs.current[index]
    ;(cell !== null && cell !== undefined && !cell.disabled ? cell : triggerRef.current)?.focus()
  }, [open, pane, showSearch, polzaModel])

  useEffect(() => {
    const viewport = groupsRef.current
    if (viewport === null) return
    return observeStickyMenuGroups(viewport)
  }, [available, open, pane, filteredGroups])

  useLayoutEffect(() => {
    if (open && pane === 'model' && activeModelIndex >= 0) {
      itemRefs.current[activeModelIndex]?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, pane, activeModelIndex, visibleModels])

  useEffect(() => {
    if (!open || pane !== 'provider' || !upstream.ready || document.activeElement !== triggerRef.current) return
    const active = menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]:not([disabled])')
    const target = active ?? itemRefs.current.find(item => item !== null && !item.disabled)
    target?.focus()
  }, [open, pane, upstream.ready])

  useLayoutEffect(() => {
    const provider = providerFocus.current
    if (provider === undefined || upstream.saving) return
    providerFocus.current = undefined
    if (!open || pane !== 'provider') return
    const row = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[data-upstream-provider]') ?? [])]
      .find(button => button.dataset.upstreamProvider === provider)
    row?.focus()
  }, [open, pane, upstream.saving, upstream.selected])

  if (!available) return null

  const show = (): void => {
    setEffortDraft(undefined)
    setEffortDrag(undefined)
    setSelectionFocus(false)
    triggerRef.current?.focus()
    setQuery('')
    setHighlightedIndex(null)
    if (currentChoice === undefined) paneFocus.current = 'drill'
    setPane(currentChoice === undefined ? 'model' : 'root')
    setOpen(true)
    reload()
  }

  const changeQuery = (next: string): void => {
    setQuery(next)
    setHighlightedIndex(0)
  }

  const close = (restoreFocus = false): void => {
    setEffortDraft(undefined)
    setEffortDrag(undefined)
    setOpen(false)
    setPane('root')
    if (restoreFocus) queueMicrotask(() => { triggerRef.current?.focus() })
  }

  const closeAfterSelection = (): void => {
    setSelectionFocus(true)
    close(true)
  }

  const drill = (next: Pane): void => {
    setQuery('')
    setHighlightedIndex(null)
    paneFocus.current = 'drill'
    setPane(next)
  }

  /** Leave a drilled pane for the root one, handing the keyboard back to its cell. */
  const back = (from: Exclude<Pane, 'root'>): void => {
    setEffortDraft(undefined)
    setEffortDrag(undefined)
    paneFocus.current = from
    setPane('root')
  }

  const moveFocus = (offset: number): void => {
    const candidates = pane === 'provider'
      ? [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]') ?? [])]
      : itemRefs.current
    const items = candidates.filter(item => item !== null && !item.hasAttribute('disabled') && item.getAttribute('aria-disabled') !== 'true')
    if (items.length === 0) return
    const active = items.findIndex(item => item === document.activeElement)
    // Focus outside the rows (the trigger, which keeps it while the menu
    // opens) enters at the end the step comes from: the first row forward,
    // the last row backward.
    const next = active === -1
      ? (offset > 0 ? 0 : items.length - 1)
      : (active + offset + items.length) % items.length
    items[next]?.focus()
  }

  const onRootKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      // Escape backs out of a drilled pane first, then closes.
      if (pane !== 'root' && currentChoice !== undefined) back(pane)
      else close(true)
      return
    }
    if (!open) return
    if (pane === 'model' && showSearch && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      if (!busy && visibleModels.length > 0) {
        const direction = event.key === 'ArrowDown' ? 1 : -1
        setHighlightedIndex((activeModelIndex + direction + visibleModels.length) % visibleModels.length)
        searchRef.current?.focus()
      }
      return
    }
    if (pane === 'model' && showSearch && event.target instanceof HTMLInputElement
      && (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey))) {
      if (event.key === 'Tab' && visibleModels.length === 0) return
      event.preventDefault()
      const highlighted = visibleModels[activeModelIndex]
      if (!busy && highlighted !== undefined) choose(highlighted)
      return
    }
    // Tab settles like Enter and Shift+Tab leaves like Escape, so the menu's
    // keys mean what they mean in the composer. Both are consumed: the card
    // keeps the browser's focus traversal out while it is open.
    if (event.key === 'Tab') {
      if (event.shiftKey) {
        event.preventDefault()
        if (pane !== 'root' && currentChoice !== undefined) back(pane)
        else close(true)
        return
      }
      // Settling activates the row the keyboard is on; with focus still on the
      // trigger, Tab enters the menu at the value in use instead. Any other
      // control inside the card (a retry button) keeps the browser's traversal,
      // so the keystroke stays unconsumed there.
      const focused = document.activeElement
      const rows = itemRefs.current.filter((item): item is HTMLButtonElement => item !== null && !item.disabled)
      if (focused instanceof HTMLButtonElement && rows.includes(focused)) {
        event.preventDefault()
        focused.click()
        return
      }
      if (focused !== triggerRef.current) return
      event.preventDefault()
      if (pane === 'model' && showSearch) {
        setHighlightedIndex(null)
        searchRef.current?.focus()
        return
      }
      const checked = menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]:not([disabled])')
      ;(checked ?? rows.find(item => !item.disabled))?.focus()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveFocus(event.key === 'ArrowDown' ? 1 : -1)
    }
  }

  const onBlur = (event: FocusEvent<HTMLDivElement>): void => {
    if (event.relatedTarget instanceof Node && (
      rootRef.current?.contains(event.relatedTarget) === true
      || menuRef.current?.contains(event.relatedTarget) === true
    )) return
    close()
  }

  const settleSelection = (result: Awaited<ReturnType<ModelSelectInjected['select']>>): void => {
    if (result === undefined) return
    if (result.ok) {
      if (rootRef.current !== null) closeAfterSelection()
      return
    }
    const { error } = result
    toastSeq.current += 1
    setToast({
      seq: toastSeq.current,
      text: error.code === 'session/writer-held'
        ? t('error.sessionInUse')
        : t('error.action', { message: `${error.code}: ${error.message}` }),
    })
  }

  const submit = (selection: ModelSelection): void => {
    lastActionRef.current = 'select'
    // Disabled option rows cannot retain focus while a selection is pending.
    setSelectionFocus(true)
    triggerRef.current?.focus()
    void select(selection).then(settleSelection)
  }

  const choose = (selection: ModelSelection): void => {
    if (state.current?.provider === selection.provider && state.current.model === selection.model) {
      closeAfterSelection()
      return
    }
    submit(selection)
  }

  const chooseEffort = (effort: string | undefined): void => {
    if (state.current === null) return
    if (effectiveEffort === effort) {
      closeAfterSelection()
      return
    }
    const selection: ModelSelection = {
      provider: state.current.provider,
      model: state.current.model,
      ...effort === undefined ? {} : { reasoningEffort: effort },
    }
    submit(selection)
  }

  const applySliderEffort = (index: number, glide = false): void => {
    const choice = effortSteps[index]
    const current = state.current
    if (choice === undefined || current === null || busy || effortSaving.current) return
    setEffortGlide(glide)
    setEffortDrag(undefined)
    if (choice.effort === effectiveEffort) {
      setEffortDraft(undefined)
      return
    }
    effortSaving.current = true
    setEffortDraft(choice.key)
    lastActionRef.current = 'select'
    void select({
      provider: current.provider,
      model: current.model,
      ...choice.effort === undefined ? {} : { reasoningEffort: choice.effort },
    }).then(result => {
      if (result !== undefined && !result.ok) settleSelection(result)
    }).finally(() => {
      effortSaving.current = false
      setEffortDraft(undefined)
    })
  }

  const waiting = currentChoice === undefined && state.status === 'loading'
  const modelLabel = waiting
    ? t('trigger.loading')
    : currentChoice?.model.name
      ?? t('trigger.fallback')
  const triggerLabel = effortLabel === undefined ? modelLabel : `${modelLabel} · ${effortLabel}`
  const triggerAria = waiting
    ? t('trigger.loading')
    : currentChoice === undefined
      ? t('trigger.selectAria')
      : effortLabel === undefined
        ? t('trigger.aria', { model: modelLabel })
        : t('trigger.ariaEffort', { model: modelLabel, effort: effortLabel })
  const renderModelLabel = (
    provider: ModelLabelOwner['provider'], model: ModelLabelOwner['model'],
    placement: ModelLabelOwner['placement'],
  ) => (
    <span data-provider-id={provider.id} data-model-id={model.id}>
      {model.badge === undefined ? model.name : (
        <span className={css.badgedName}>
          {placement === 'trigger' ? <><Tag className={css.badge} tone={model.badge.tone}>{resolveText(model.badge.text)}</Tag>{' '}</> : null}
          <span className={css.badgedNameText}>{model.name}</span>
          {placement === 'trigger' ? null : <>{' '}<Tag className={css.badge} tone={model.badge.tone}>{resolveText(model.badge.text)}</Tag></>}
        </span>
      )}
    </span>
  )
  let itemIndex = 0
  let modelIndex = 0
  const itemRef = () => {
    const at = itemIndex++
    return (node: HTMLButtonElement | null) => { itemRefs.current[at] = node }
  }

  const renderProviderRow = (provider: string) => {
    // Section order is visual. The rank and move controls refer to the routing list.
    const index = upstream.selected.indexOf(provider)
    const selected = index >= 0
    const price = providerPrices.get(provider)
    const rates = price === undefined ? undefined : `${formatProviderRate(price.promptPerMillion)} / ${formatProviderRate(price.completionPerMillion)}`
    const label = [provider]
    if (unofficialProviders.has(provider)) label.push(providerT('providerUnofficial'))
    if (rates !== undefined) label.push(`${providerT('providerPriceUnit')}: ${rates}`)
    const accessibleLabel = label.join(', ')
    return (
      <div key={provider} role="none" className={css.providerRow} data-ranked={selected ? '' : undefined}>
        <button ref={itemRef()} type="button" role="menuitemcheckbox" aria-checked={selected}
          className={clsx(css.option, selected && css.selected)}
          disabled={providerLocked} aria-disabled={upstream.saving || undefined}
          data-upstream-provider={provider}
          title={accessibleLabel} aria-label={accessibleLabel}
          aria-description={selected ? providerT('providerPriority', { rank: index + 1 }) : undefined}
          onClick={event => {
            if (event.currentTarget === document.activeElement) providerFocus.current = provider
            const next = selected ? upstream.selected.filter(name => name !== provider) : [...upstream.selected, provider]
            void upstream.save(next)
          }}>
          {selected && <span aria-hidden="true" className={css.providerRank}>{index + 1}</span>}
          <span className={css.optionCopy}><span className={css.modelName}>{provider}</span></span>
          {rates !== undefined && <span className={css.providerPrice} aria-hidden="true">{rates}</span>}
          <span className={css.check}>{selected && <IconCheckOutlineRegular />}</span>
        </button>
        {selected && upstream.selected.length > 1 && [-1, 1].map(offset => {
          const target = index + offset
          const blocked = upstream.saving || target < 0 || target >= upstream.selected.length
          const label = providerT(offset < 0 ? 'providerUp' : 'providerDown', { provider })
          return (
            <button ref={itemRef()} key={offset} type="button" role="menuitem"
              className={css.providerMove} aria-label={label} title={label}
              disabled={providerLocked} aria-disabled={blocked}
              onClick={() => {
                if (blocked) return
                const next = [...upstream.selected]
                next.splice(index, 1)
                next.splice(target, 0, provider)
                void upstream.save(next)
              }}>
              {offset < 0 ? <IconChevronUpOutlineRegular size={14} /> : <IconChevronDownOutlineRegular size={14} />}
            </button>
          )
        })}
      </div>
    )
  }

  const renderProviderList = (providers: readonly string[], label: string) => {
    if (providers.length === 0) return null
    const official = providers.filter(provider => !unofficialProviders.has(provider))
    const unofficial = providers.filter(provider => unofficialProviders.has(provider))
    const unofficialLabel = providerT('providerUnofficialGroup')
    return (
      <div className={css.providerList} role="group" aria-label={label}>
        {showProviderListTitles && <div className={css.providerListTitle} aria-hidden="true">{label}</div>}
        {official.map(renderProviderRow)}
        {unofficial.length > 0 && (
          <div className={css.providerUnofficialGroup} role="group" aria-label={unofficialLabel}>
            <div className={css.providerGroupTitle}>
              <span aria-hidden="true">{unofficialLabel}</span>
              <a className={css.providerGroupHelp} role="menuitem"
                href="https://polza.ai/docs/gaidy/unofficial-providers" target="_blank" rel="noopener noreferrer"
                aria-label={providerT('providerUnofficialGuide')}>
                <IconQuestionOutlineRegular size={14} aria-hidden="true" />
              </a>
            </div>
            {unofficial.map(renderProviderRow)}
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      ref={rootRef}
      className={css.root}
      onKeyDown={onRootKeyDown}
      onBlur={onBlur}
      onMouseDown={(event) => {
        // WebKit blurs a focused row before click unless the button's mousedown keeps focus.
        if (event.target instanceof Element && event.target.closest('button') !== null) event.preventDefault()
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className={css.trigger}
        style={anchorStyle}
        aria-label={triggerAria}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        title={triggerLabel}
        aria-busy={busy}
        data-selection-focus={selectionFocus ? '' : undefined}
        onBlur={() => { setSelectionFocus(false) }}
        disabled={locked}
        onClick={() => {
          if (open) {
            close(true)
          } else {
            show()
          }
        }}
      >
        <IconDataOutlineRegular className={css.triggerIcon} size={16} />
        <span className={css.triggerLabel}>
          {currentChoice === undefined ? modelLabel : renderModelLabel(currentChoice.group.provider, currentChoice.model, 'trigger')}
        </span>
        {effortLabel !== undefined && <span className={css.triggerEffort}>{effortLabel}</span>}
        {busy
          ? <StateDot state="ongoing" />
          : <IconChevronDownOutlineRegular className={clsx(css.chevron, open && css.chevronOpen)} />}
      </button>

      {/* Portaled to body (Menu primitive's portal mode) so the sidebar and
          column overflow clips cannot crop the card; synthetic events still
          bubble through this React subtree, keeping onKeyDown/onBlur live. */}
      {open && createPortal(
        <MenuSurface
          ref={menuRef}
          id={`${id}-menu`}
          className={clsx(css.menu, pane === 'effort' && polzaModel !== undefined && css.effortMenu)}
          style={pane === 'effort' && polzaModel !== undefined && effortAnchor !== undefined
            ? { ...anchorStyle, right: effortAnchor.right, bottom: effortAnchor.bottom }
            : anchorStyle}
          role={pane === 'model' || (pane === 'effort' && polzaModel !== undefined) ? 'group' : 'menu'}
          aria-label={pane === 'provider' ? providerT('provider') : pane === 'effort' ? t('menu.effort') : t('menu.aria')}
          aria-busy={state.status === 'loading' || busy || (pane === 'provider' && upstream.saving)}
          data-priced-provider-menu={pane === 'provider' && providerPrices.size > 0 ? '' : undefined}
        >
          {pane === 'root' && (
            <>
              <button ref={itemRef()} type="button" role="menuitem" className={css.cell} onClick={() => { drill('model') }}>
                <span className={css.cellLabel}>{t('menu.model')}</span>
                <span className={css.cellValue}>
                  {currentChoice === undefined ? modelLabel : renderModelLabel(currentChoice.group.provider, currentChoice.model, 'menu')}
                </span>
                <IconChevronRightOutlineRegular className={css.cellChevron} />
              </button>
              {polzaModel !== undefined && (
                <button ref={itemRef()} type="button" role="menuitem" className={css.cell}
                  onClick={() => { drill('provider') }}>
                  <span className={css.cellLabel}>{providerT('provider')}</span>
                  <span className={css.cellValue} title={providerSummary}>{providerSummary}</span>
                  <IconChevronRightOutlineRegular className={css.cellChevron} />
                </button>
              )}
              {showEffort && (
                <button ref={itemRef()} type="button" role="menuitem" className={css.cell} onClick={() => { drill('effort') }}>
                  <span className={css.cellLabel}>{t('menu.effort')}</span>
                  <span className={css.cellValue}>{effortLabel}</span>
                  <IconChevronRightOutlineRegular className={css.cellChevron} />
                </button>
              )}
            </>
          )}

          {pane === 'model' && (
            <>
              {showSearch && <div className={css.searchRow}>
                <Input
                  ref={searchRef}
                  className={clsx(css.search, query !== '' && css.searchWithQuery)}
                  type="text"
                  role="searchbox"
                  aria-label={t('search.placeholder')}
                  aria-controls={`${id}-models`}
                  aria-activedescendant={activeModelIndex < 0 ? undefined : `${id}-model-${activeModelIndex}`}
                  placeholder={t('search.placeholder')}
                  value={query}
                  readOnly={busy}
                  onChange={(event) => { changeQuery(event.target.value) }}
                />
                {query !== '' && (
                  <button
                    type="button"
                    className={css.searchClear}
                    aria-label={t('search.clear')}
                    disabled={busy}
                    onClick={() => {
                      changeQuery('')
                      searchRef.current?.focus()
                    }}
                  >
                    <IconCloseFillRegular />
                  </button>
                )}
              </div>}
              {state.status === 'loading' && (
                <div className={css.status}>{t('status.loading')}</div>
              )}
              {state.error !== null && lastActionRef.current === 'load' && (
                <div className={css.error}>
                  <span>{t('error.action', { message: state.error })}</span>
                  <button type="button" className={css.retry} onClick={reload}>{t('retry')}</button>
                </div>
              )}
              {state.failures.map(failure => (
                <div className={css.warning} key={failure.id}>
                  <span>{t('warning.groupLoad', { name: failure.id === 'deepseek-account' ? t('provider.account') : failure.name, message: failure.message })}</span>
                  <button type="button" className={css.retry} onClick={reload}>{t('retry')}</button>
                </div>
              ))}
              <div
                ref={groupsRef}
                id={`${id}-models`}
                className={clsx(css.groups, 'scrollable')}
                role="menu"
                aria-label={t('menu.model')}
                hidden={filteredGroups.length === 0}
              >
                {filteredGroups.map((group) => {
                  return (
                    <MenuGroup key={group.id} label={group.provider.name}>
                      {group.models.map((model) => {
                        const index = modelIndex++
                        const selected = state.current?.provider === group.id && state.current.model === model.id
                        return (
                          <button
                            ref={itemRef()}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selected}
                            id={`${id}-model-${index}`}
                            tabIndex={showSearch ? -1 : 0}
                            onFocus={() => { setHighlightedIndex(index) }}
                            data-highlighted={index === activeModelIndex ? '' : undefined}
                            className={clsx(
                              css.option, css.modelOption, selected && css.selected, index === activeModelIndex && css.optionActive,
                            )}
                            onMouseMove={busy || index === activeModelIndex ? undefined : () => {
                              if (showSearch) setHighlightedIndex(index)
                              else itemRefs.current[index]?.focus()
                            }}
                            key={model.id}
                            title={model.name}
                            disabled={busy}
                            onClick={() => { choose({ provider: group.id, model: model.id }) }}
                          >
                            <span className={css.optionCopy}>
                              <span className={css.modelName}>{renderModelLabel(group.provider, model, 'option')}</span>
                            </span>
                            <span className={css.check}>
                              {pending?.provider === group.id && pending.model === model.id
                                ? <StateDot state="ongoing" />
                                : selected ? <IconCheckOutlineRegular /> : null}
                            </span>
                          </button>
                        )
                      })}
                    </MenuGroup>
                  )
                })}
              </div>
              {state.status === 'ready' && filteredGroups.length === 0 && (
                <div className={css.empty} role="status">{t(choices.length === 0 ? 'empty.models' : 'search.empty')}</div>
              )}
            </>
          )}

          {pane === 'provider' && (
            <>
              {upstream.error && <div className={css.error} role="alert">
                <span>{upstream.error === 'load' ? providerT('providerUnavailable') : providerT('providerSaveError')}</span>
                {upstream.error === 'load' && <button type="button" className={css.retry} onClick={upstream.reload}>{t('retry')}</button>}
              </div>}
              {upstream.status === 'loading' && <div className={css.status} role="status">{providerT('providerLoading')}</div>}
              {providerPrices.size > 0 && <div className={css.providerPriceHeading}>{providerT('providerPriceUnit')}</div>}
              <div className={clsx(css.groups, 'scrollable')} data-reorder={upstream.selected.length > 1 ? '' : undefined}>
                {renderProviderList(upstream.selected, providerT('providerSelected'))}
                {renderProviderList(availableProviders, providerT('providerAvailable'))}
                <button ref={itemRef()} type="button" role="menuitemradio"
                  aria-checked={upstream.selected.length === 0} className={css.option}
                  disabled={providerLocked} aria-disabled={upstream.saving || undefined}
                  onClick={() => { if (upstream.selected.length > 0) void upstream.save([]) }}>
                  <span className={css.optionCopy}><span className={css.modelName}>{providerT('providerAuto')}</span></span>
                  <span className={css.check}>{upstream.selected.length === 0 && <IconCheckOutlineRegular />}</span>
                </button>
              </div>
            </>
          )}

          {pane === 'effort' && (
            <>
              {state.error !== null && lastActionRef.current === 'load' && (
                <div className={css.error}>
                  <span>{t('error.action', { message: state.error })}</span>
                  <button type="button" className={css.retry} onClick={reload}>{t('action.reload')}</button>
                </div>
              )}
              <div className={clsx(css.groups, 'scrollable')}>
                {polzaModel !== undefined && effortChoices.length > 0 && (
                  <div className={css.effortSummary}>
                    <span className={css.effortModel} title={currentChoice?.model.name}>{currentChoice?.model.name}</span>
                    <span className={css.effortValue}>{displayedEffort}</span>
                  </div>
                )}
                {effortSteps.length > 1 && (
                  <div className={css.effortScale} data-glide={effortGlide ? '' : undefined}>
                    <input
                      ref={effortSliderRef}
                      type="range"
                      className={css.effortSlider}
                      min={0}
                      max={effortSteps.length - 1}
                      step="any"
                      value={sliderValue}
                      aria-label={t('menu.effort')}
                      aria-valuetext={sliderChoice?.label}
                      aria-description={providerT('effortSliderKeys')}
                      aria-disabled={busy || undefined}
                      onChange={event => { setEffortDrag(event.currentTarget.valueAsNumber) }}
                      onPointerDown={event => {
                        if (busy || effortSaving.current) event.preventDefault()
                        else {
                          setEffortGlide(false)
                          event.currentTarget.setPointerCapture(event.pointerId)
                        }
                      }}
                      onPointerUp={event => { applySliderEffort(Math.round(event.currentTarget.valueAsNumber), true) }}
                      onPointerCancel={() => { setEffortDrag(undefined) }}
                      onKeyDown={event => {
                        if (busy && event.key !== 'Escape') {
                          event.preventDefault()
                          event.stopPropagation()
                          return
                        }
                        if (event.key === 'Enter' || event.key === ' ' || (event.key === 'Tab' && !event.shiftKey)) {
                          event.preventDefault()
                          event.stopPropagation()
                          applySliderEffort(sliderStep, true)
                          return
                        }
                        const direction = ['ArrowUp', 'ArrowRight', 'PageUp'].includes(event.key) ? 1
                          : ['ArrowDown', 'ArrowLeft', 'PageDown'].includes(event.key) ? -1 : 0
                        if (direction !== 0 || event.key === 'Home' || event.key === 'End') {
                          const last = effortSteps.length - 1
                          const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
                            : Math.max(0, Math.min(last, sliderStep + direction))
                          event.preventDefault()
                          event.stopPropagation()
                          setEffortGlide(false)
                          setEffortDrag(undefined)
                          setEffortDraft(effortSteps[next]?.key)
                        }
                      }}
                    />
                    <div className={css.effortTrack}>
                      <span className={css.effortRail} aria-hidden="true">
                        <span className={css.effortRailSegments} style={{ transform: `translateX(${100 * sliderProgress}%)` }} />
                      </span>
                      {effortSteps.map((level, index) => (
                        <button
                          key={level.key}
                          type="button"
                          tabIndex={-1}
                          className={css.effortPoint}
                          data-current={index === sliderStep ? '' : undefined}
                          data-passed={index < sliderValue ? '' : undefined}
                          style={{ left: `${100 * index / (effortSteps.length - 1)}%` }}
                          title={level.label}
                          aria-label={level.label}
                          aria-pressed={index === sliderStep}
                          aria-disabled={busy || undefined}
                          onPointerDown={event => { event.preventDefault() }}
                          onClick={() => { applySliderEffort(index, true) }}
                        />
                      ))}
                      <span className={css.effortThumbTravel} aria-hidden="true" style={{ transform: `translateX(${100 * sliderProgress}%)` }}>
                        <span className={css.effortThumb}><PolzaMark size={16} /></span>
                      </span>
                    </div>
                  </div>
                )}
                {polzaModel !== undefined && unavailableOff?.disabledReason !== undefined && (
                  <div className={css.effortUnavailable}>{unavailableOff.disabledReason}</div>
                )}
                {effortChoices.length === 0 && <div className={css.empty}>{t('empty.efforts')}</div>}
                {polzaModel === undefined && effortChoices.map(level => (
                      <button
                        ref={itemRef()}
                        type="button"
                        role="menuitemradio"
                        aria-checked={effectiveEffort === level.effort}
                        className={clsx(css.option, effectiveEffort === level.effort && css.selected)}
                        key={level.key}
                        disabled={busy}
                        onClick={() => { chooseEffort(level.effort) }}
                      >
                        <span className={css.optionCopy}>
                          <span className={css.modelName}>{level.label}</span>
                        </span>
                        <span className={css.check}>
                          {pending !== null && pending.provider === state.current?.provider
                            && pending.model === state.current.model && pending.reasoningEffort === level.effort
                            ? <StateDot state="ongoing" />
                            : effectiveEffort === level.effort ? <IconCheckOutlineRegular /> : null}
                        </span>
                      </button>
                ))}
              </div>
            </>
          )}
        </MenuSurface>,
        document.body,
      )}
      {toast !== null && (
        <Toast
          key={toast.seq}
          text={toast.text}
          icon={<IconWarningOutlineRegular />}
          anchor={rootRef.current?.closest<HTMLElement>('[data-composer-card]') ?? null}
          onDone={() => { setToast(null) }}
        />
      )}
    </div>
  )
}

const providerRateFormat = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' })

function formatProviderRate(rate: number | null): string {
  if (rate === null) return '—'
  if (rate > 0 && rate < 0.01) return `<${providerRateFormat.format(0.01)}`
  return providerRateFormat.format(rate)
}
