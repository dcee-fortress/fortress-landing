"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useCloseOnOutsideScroll, useEntrySuggestions } from "@/components/project/EntrySuggestionMenu"
import FormulaSuggestionMenu from "@/components/project/FormulaSuggestionMenu"
import {
  rememberMaterialFormula,
  searchMaterialFormulaSuggestions,
} from "@/lib/materialFormulaMemory"
import {
  commitFormulaInput,
  draftFormulaInput,
  evaluateFormula,
  isFormula,
} from "@/lib/materialScheduleFormulas"

const TEXT_KEYBOARD_PROPS = {
  type: "text",
  inputMode: "text",
  autoComplete: "off",
  autoCorrect: "off",
  autoCapitalize: "none",
  spellCheck: false,
  enterKeyHint: "enter",
}

export default function MaterialScheduleFormulaCell({
  projectId,
  description = "",
  columnKey = "",
  rawValue,
  formulaValue = "",
  fallbackDisplay = "",
  formatDisplay,
  onChange,
  onLiveChange,
  align = "left",
  numeric = false,
  wrapText,
  onSelect,
  isSelected = false,
  columnLabel = "",
  suggest = null,
  showFormulaOnFocus = false,
}) {
  const inputRef = useRef(null)
  const focusedRef = useRef(false)
  const formulaEditRef = useRef(false)
  const dirtyRef = useRef(false)
  const emitTimerRef = useRef(0)
  const draftRef = useRef("")
  const lastEmittedRef = useRef("")
  const selectOnRevealRef = useRef(false)
  const pinnedRef = useRef(null)
  const storedText = String(rawValue ?? "").trim()
  const formulaText = String(formulaValue ?? "").trim()
  const pin = pinnedRef.current
  const pinMatchesProps =
    pin &&
    String(pin.formula ?? "") === formulaText &&
    String(pin.value ?? "").trim() === storedText
  if (pinMatchesProps) pinnedRef.current = { ...pin, applied: true }
  const activePin = pinnedRef.current && !pinnedRef.current.applied ? pinnedRef.current : null
  const effectiveFormula = activePin ? String(activePin.formula ?? "") : formulaText
  const effectiveRaw = activePin ? activePin.value : rawValue
  const source = effectiveFormula || String(effectiveRaw ?? "")
  const sourceRef = useRef(source)
  const [draft, setDraft] = useState(source)
  // null means "show the saved amount". A string is the figure the user just typed,
  // and it stays until the saved amount is that same figure.
  const [liveText, setLiveText] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [menuRect, setMenuRect] = useState(null)

  const evaluatedFromFormula = isFormula(effectiveFormula)
    ? evaluateFormula(effectiveFormula)
    : isFormula(String(effectiveRaw ?? ""))
      ? evaluateFormula(String(effectiveRaw))
      : null
  const answerRaw =
    evaluatedFromFormula != null && evaluatedFromFormula !== ""
      ? evaluatedFromFormula
      : isFormula(String(effectiveRaw ?? ""))
        ? ""
        : effectiveRaw
  const answerText = String(answerRaw ?? "").trim()
  const autoAnswer = answerText === "" ? String(fallbackDisplay ?? "").trim() : ""
  const formattedAnswer =
    answerText !== ""
      ? formatDisplay
        ? formatDisplay(answerRaw)
        : String(answerRaw ?? "")
      : ""
  // A stored formula shows its own result. Never fall back to an older figure.
  const idleValue = isFormula(effectiveFormula)
    ? evaluatedFromFormula != null && evaluatedFromFormula !== ""
      ? formatDisplay
        ? formatDisplay(evaluatedFromFormula)
        : String(evaluatedFromFormula)
      : effectiveFormula
    : formattedAnswer || autoAnswer
  const display = String(liveText !== null ? liveText : (idleValue ?? ""))
  const showAnswerWeight = numeric && Boolean(display)

  const suggestions = useMemo(
    () =>
      dismissed || !menuOpen
        ? []
        : searchMaterialFormulaSuggestions({
            projectId,
            description,
            columnKey,
            query: draft,
            limit: 8,
          }),
    [projectId, description, columnKey, draft, dismissed, menuOpen]
  )

  const highlightedIndex = Math.min(activeIndex, Math.max(0, suggestions.length - 1))
  const closeFormulaMenu = useCallback(() => setMenuOpen(false), [])
  useCloseOnOutsideScroll(menuOpen && suggestions.length > 0, closeFormulaMenu)

  useEffect(() => {
    sourceRef.current = source
  }, [source])

  // Undo and redo replace the saved cell from outside this input. Drop the typed
  // text so the restored amount can show, including while the cell is focused.
  useEffect(() => {
    const incoming = formulaText || storedText
    const emitted = String(lastEmittedRef.current ?? "")
    if (emitted && (incoming === emitted || storedText === emitted || formulaText === emitted)) {
      return
    }
    if (!dirtyRef.current && liveText === null && !pinnedRef.current) return
    dirtyRef.current = false
    pinnedRef.current = null
    lastEmittedRef.current = incoming
    const nextDraft = formulaText || String(rawValue ?? "")
    draftRef.current = nextDraft
    setDraft(nextDraft)
    setLiveText(null)
  }, [formulaText, rawValue, storedText])

  const fitWrappedHeight = () => {
    const el = inputRef.current
    if (!el || el.tagName !== "TEXTAREA") return
    el.style.height = "auto"
    el.style.height = `${Math.max(el.scrollHeight, 44) + 2}px`
  }

  const formatCommitted = (text) => {
    const trimmed = String(text ?? "").trim()
    if (!trimmed) return autoAnswer
    if (isFormula(trimmed)) {
      const evaluated = evaluateFormula(trimmed)
      if (evaluated != null && evaluated !== "") {
        return formatDisplay ? formatDisplay(evaluated) : String(evaluated)
      }
      return trimmed
    }
    return formatDisplay ? formatDisplay(trimmed) : trimmed
  }

  // Drop the typed text only once the saved cell shows that same amount.
  // Until then the previous amount cannot paint back over the new one.
  useEffect(() => {
    if (focusedRef.current) return
    if (liveText === null) return
    if (idleValue === liveText) setLiveText(null)
  }, [idleValue, liveText])

  useLayoutEffect(() => {
    fitWrappedHeight()
    if (!selectOnRevealRef.current || !inputRef.current) return
    selectOnRevealRef.current = false
    if (typeof inputRef.current.select === "function") inputRef.current.select()
  }, [display])

  useEffect(() => () => window.clearTimeout(emitTimerRef.current), [])

  const persistDraft = (text) => {
    const { value, formula } = draftFormulaInput(text)
    let nextValue = value
    let nextFormula = formula
    if (numeric && isFormula(text)) {
      const evaluated = evaluateFormula(text)
      nextFormula = String(text).trim()
      nextValue =
        evaluated != null && evaluated !== ""
          ? String(Math.round(Number(evaluated) * 100) / 100)
          : nextFormula
    }
    lastEmittedRef.current = nextFormula || String(nextValue ?? "")
    pinnedRef.current = {
      formula: nextFormula,
      value: String(nextValue ?? ""),
      applied: false,
    }
    onChange(nextValue, nextFormula)
  }

  const enterFormulaEdit = (event) => {
    formulaEditRef.current = true
    const formulaSource = isFormula(sourceRef.current)
      ? sourceRef.current
      : isFormula(formulaText)
        ? formulaText
        : sourceRef.current
    draftRef.current = formulaSource
    setDraft(formulaSource)
    setLiveText(formulaSource)
    setDismissed(false)
    setActiveIndex(0)
    const target = event?.currentTarget || inputRef.current
    if (target) setMenuRect(target.getBoundingClientRect())
    setMenuOpen(isFormula(formulaSource) || formulaSource === "=")
    onLiveChange?.(formulaSource)
  }

  const rememberIfFormula = (formula) => {
    if (!isFormula(formula)) return
    rememberMaterialFormula({
      projectId,
      description,
      columnKey,
      columnLabel,
      formula,
    })
  }

  const applyFormula = (formula) => {
    const next = String(formula ?? "").trim()
    draftRef.current = next
    setDraft(next)
    setLiveText(next)
    persistDraft(next)
    onLiveChange?.(next)
    rememberIfFormula(next)
    setMenuOpen(false)
    setDismissed(true)
  }

  const dismissMenu = () => {
    setMenuOpen(false)
    setDismissed(true)
  }

  const applyEntry = (text) => {
    const next = String(text ?? "")
    draftRef.current = next
    setDraft(next)
    setLiveText(next)
    persistDraft(next)
    onLiveChange?.(next)
  }

  const entrySuggestions = useEntrySuggestions(suggest, applyEntry, { below: true })

  const refreshEntrySuggestions = (text, element) => {
    if (!suggest) return
    if (String(text ?? "").trim().startsWith("=")) entrySuggestions.close()
    else entrySuggestions.update(text, element)
  }

  // Descriptive / text cells wrap and grow so the whole entry stays visible.
  const shouldWrap = wrapText === true || (wrapText !== false && !numeric)

  const fieldClassName = `w-full rounded-md border bg-white px-2 py-1.5 text-sm outline-none ${
    shouldWrap ? "min-w-0" : "min-w-[7rem]"
  } ${
    isSelected
      ? "border-blue-500 ring-2 ring-blue-500/20"
      : "border-zinc-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
  } ${align === "right" ? "text-right tabular-nums" : "text-left"} ${
    showAnswerWeight ? "font-bold text-zinc-900" : "text-zinc-900"
  } ${
    shouldWrap
      ? "box-border block min-h-[2.75rem] resize-none overflow-hidden whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-snug"
      : ""
  }`

  const fieldHandlers = {
    onFocus: (event) => {
      focusedRef.current = true
      if (dirtyRef.current) return
      formulaEditRef.current = false
      onSelect?.()
      const pinNow = pinnedRef.current && !pinnedRef.current.applied ? pinnedRef.current : null
      const storedFormula = pinNow
        ? isFormula(pinNow.formula)
          ? String(pinNow.formula)
          : ""
        : [effectiveFormula, source, sourceRef.current].find((value) => isFormula(value)) || ""
      // A saved formula, such as fuel allocated, shows again on the first click.
      if (showFormulaOnFocus && storedFormula) {
        draftRef.current = storedFormula
        setDraft(storedFormula)
        selectOnRevealRef.current = true
        setLiveText(storedFormula)
        formulaEditRef.current = true
      } else {
        draftRef.current = pinNow ? String(pinNow.value ?? source) : sourceRef.current
        if (numeric && typeof event.target.select === "function") event.target.select()
      }
      setMenuOpen(false)
      onLiveChange?.(null)
    },
    onDoubleClick: (event) => {
      event.preventDefault()
      dirtyRef.current = false
      enterFormulaEdit(event)
    },
    onChange: (event) => {
      const text = event.target.value
      dirtyRef.current = true
      formulaEditRef.current = true
      draftRef.current = text
      setDraft(text)
      // Show the new characters immediately. The saved cell cannot put the old amount back.
      setLiveText(text)
      if (text.trim().startsWith("=")) {
        setDismissed(false)
        setActiveIndex(0)
        setMenuRect(event.currentTarget.getBoundingClientRect())
        setMenuOpen(true)
      } else if (!numeric) {
        refreshEntrySuggestions(text, event.currentTarget)
      }
      persistDraft(text)
    },
    onBlur: () => {
      window.clearTimeout(emitTimerRef.current)
      focusedRef.current = false
      formulaEditRef.current = false
      entrySuggestions.close()
      setMenuOpen(false)
      if (!dirtyRef.current) {
        onLiveChange?.(null)
        setLiveText(null)
        return
      }
      persistDraft(draftRef.current)
      const { value, formula } = commitFormulaInput(draftRef.current, numeric)
      rememberIfFormula(formula || draftRef.current)
      onLiveChange?.(null)
      dirtyRef.current = false
      setLiveText(formatCommitted(formula || value))
    },
    onKeyDown: (event) => {
      if (entrySuggestions.isOpen && entrySuggestions.handleKeyDown(event)) return

      if (menuOpen && suggestions.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault()
          setActiveIndex((current) => Math.min(current + 1, suggestions.length - 1))
          return
        }

        if (event.key === "ArrowUp") {
          event.preventDefault()
          setActiveIndex((current) => Math.max(current - 1, 0))
          return
        }

        if (event.key === "Tab" && suggestions[highlightedIndex]) {
          event.preventDefault()
          applyFormula(suggestions[highlightedIndex].formula)
          return
        }

        if (event.key === "x" || event.key === "X") {
          event.preventDefault()
          dismissMenu()
          return
        }

        if (event.key === "Escape") {
          event.preventDefault()
          dismissMenu()
          return
        }
      }

      if (event.key === "Enter" && !shouldWrap) {
        event.preventDefault()
        event.currentTarget.blur()
      }
      if (event.key === "Escape") {
        event.preventDefault()
        dirtyRef.current = false
        draftRef.current = sourceRef.current
        setLiveText(null)
        event.currentTarget.blur()
      }
    },
  }

  return (
    <div className={`relative w-full min-w-0 ${shouldWrap ? "" : "min-w-[7rem]"}`}>
      {shouldWrap ? (
        <textarea
          ref={inputRef}
          {...TEXT_KEYBOARD_PROPS}
          rows={1}
          wrap="soft"
          value={display}
          placeholder={autoAnswer ? "" : ""}
          aria-label={columnLabel}
          aria-autocomplete="list"
          className={fieldClassName}
          {...fieldHandlers}
        />
      ) : (
        <input
          ref={inputRef}
          {...TEXT_KEYBOARD_PROPS}
          value={display}
          placeholder={autoAnswer ? "" : numeric ? "0 or =3*4" : ""}
          aria-label={columnLabel}
          aria-autocomplete="list"
          className={fieldClassName}
          {...fieldHandlers}
        />
      )}

      {menuOpen ? (
        <FormulaSuggestionMenu
          below
          rect={menuRect}
          suggestions={suggestions}
          activeIndex={highlightedIndex}
          onHover={setActiveIndex}
          onSelect={applyFormula}
          onDismiss={dismissMenu}
        />
      ) : null}
      {entrySuggestions.menu}
    </div>
  )
}
