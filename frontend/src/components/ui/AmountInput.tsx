'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

/** "1234567.5" → "1,234,567.5"; a trailing "." or decimals being typed are kept as they are. */
export function groupThousands(raw: string): string {
  const [int, ...dec] = raw.split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return dec.length ? `${grouped}.${dec.join('')}` : grouped;
}

// Full-width digits and points from a Chinese IME, read as ASCII.
const toAscii = (s: string) =>
  s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[．。｡]/g, '.');

// Only digits and the point count: commas, currency signs and spaces are dropped.
// shortcut: a comma is always grouping, never a decimal comma ("12,50" is 1250);
// the app's users type a point. Revisit if it serves comma-decimal locales.
const keep = (s: string) => s.replace(/[^0-9.]/g, '');

// Index in `shown` just after its first `digits` digits (commas skipped).
function caretAt(shown: string, digits: number): number {
  let i = 0;
  while (i < shown.length && digits > 0) { if (shown[i] !== ',') digits--; i++; }
  return i;
}

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'inputMode'> & {
  /** The bare amount, as a string or number ('' or null when empty). */
  value: string | number | null | undefined;
  /** Receives the bare amount without commas, e.g. "1234.5", or '' when cleared. */
  onValueChange: (raw: string) => void;
  /** Most decimals accepted (default 2, the cents the API stores); prices pass more. */
  decimals?: number;
  ref?: React.Ref<HTMLInputElement>;
};

/**
 * A money input that groups thousands as it is typed ("1000" shows "1,000").
 * A text input, not type="number": a number input cannot hold the commas.
 */
export function AmountInput({ value, onValueChange, decimals = 2, min, ref, onBlur, onCompositionStart, onCompositionEnd, ...props }: Props) {
  const { t } = useTranslation('common');
  const inner = useRef<HTMLInputElement | null>(null);
  // How many digits sit left of the caret after an edit; the caret is put back
  // after them once the regrouped value renders, so it does not jump to the end.
  const caretDigits = useRef<number | null>(null);
  // What was last typed, shown while it still means the caller's value: a caller
  // that keeps a number turns "100." into 100 and "" into 0, which would
  // otherwise wipe the point being typed or refill a cleared field.
  const [typed, setTyped] = useState<string | null>(null);
  // The caller's value as plain digits: a number never in exponent form ("1.2e-7").
  const given = value == null || value === '' ? ''
    : Number.isFinite(Number(value)) && (typeof value === 'number' || /e/i.test(value))
      ? Number(value).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 })
      : String(value).replace(/,/g, '');
  const raw = typed != null && (parseFloat(typed) || 0) === (parseFloat(given) || 0) ? typed : given;
  // A value the caller sets on its own (a reset, a prefill) wins over what was typed.
  const emitting = useRef(false);
  useEffect(() => {
    if (!emitting.current) setTyped(null);
  }, [given]);
  // Cleared after every render, so a keystroke that left the caller's value as it
  // was does not make the next outside change read as ours.
  useEffect(() => { emitting.current = false; });
  const shown = groupThousands(raw);
  // While an IME (Zhuyin full-width digits) composes, its text is shown untouched:
  // rewriting a controlled value mid-composition makes the IME commit it twice.
  const [composing, setComposing] = useState<string | null>(null);
  const valid = new RegExp(`^\\d*(\\.\\d{0,${decimals}})?$`);

  // A text field has no native min, so the browser's submit check is kept by hand.
  useEffect(() => {
    const below = min != null && raw !== '' && Number(raw) < Number(min);
    inner.current?.setCustomValidity(below ? t('amountMin', { min, defaultValue: 'Enter at least {{min}}' }) : '');
  }, [raw, min, t]);

  useLayoutEffect(() => {
    const el = inner.current;
    if (caretDigits.current == null || !el) return;
    const at = caretAt(el.value, caretDigits.current);
    el.setSelectionRange(at, at);
    caretDigits.current = null;
  });

  const setRef = (el: HTMLInputElement | null) => {
    inner.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) (ref as React.MutableRefObject<HTMLInputElement | null>).current = el;
  };

  return (
    <input
      {...props}
      ref={setRef}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={composing ?? shown}
      onBlur={(e) => {
        // The zeros a delete left ("0,050") are tidied once the field is left.
        const clean = raw.replace(/^0+(?=\d)/, '');
        if (clean !== raw) {
          emitting.current = true;
          setTyped(clean);
          onValueChange(clean);
        }
        onBlur?.(e);
      }}
      onCompositionStart={(e) => { setComposing(e.currentTarget.value); onCompositionStart?.(e); }}
      onCompositionEnd={(e) => {
        setComposing(null);
        apply(e.currentTarget, undefined);
        onCompositionEnd?.(e);
      }}
      onChange={(e) => {
        if (composing != null || (e.nativeEvent as InputEvent).isComposing) {
          setComposing(e.target.value);
          return;
        }
        apply(e.target, (e.nativeEvent as InputEvent).inputType);
      }}
    />
  );

  function apply(el: HTMLInputElement, kind: string | undefined) {
    const input = toAscii(el.value);
    let next = keep(input);
    const pos = el.selectionStart ?? input.length;
    let caret = keep(input.slice(0, pos)).length;
    // Backspace or Delete on a comma removed only the comma, which regrouping
    // would put straight back: remove the digit beside it instead.
    if (next === raw && shown[pos] === ',' && shown.slice(0, pos) + shown.slice(pos + 1) === input) {
      if (kind === 'deleteContentBackward' && caret > 0) {
        next = next.slice(0, caret - 1) + next.slice(caret);
        caret -= 1;
      } else if (kind === 'deleteContentForward') {
        next = next.slice(0, caret) + next.slice(caret + 1);
      }
    }
    // An over-long value the caller gave (say 1.234 here) stays editable rather than stuck.
    if (next === raw || (!valid.test(next) && valid.test(raw))) {
      // Nothing to change (a stray letter), a second point or one decimal too many:
      // React puts the old text back and the caret would jump to the end, so put it back too.
      const at = caretAt(shown, caret);
      requestAnimationFrame(() => el.setSelectionRange(at, at));
      return;
    }
    if (!/^\d*\.?\d*$/.test(next)) return;
    // Typed "05" reads as "5" and ".5" as "0.5". Zeros a delete leaves stay, so
    // deleting the 1 of 1,000 and typing 2 gives 2,000, not 20.
    const trimmed = (kind?.startsWith('delete') ? next : next.replace(/^0+(?=\d)/, '')).replace(/^\./, '0.');
    caret = Math.max(0, caret + trimmed.length - next.length);
    next = trimmed;
    caretDigits.current = caret;
    emitting.current = true;
    setTyped(next);
    onValueChange(next);
  }
}
