import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AmountInput, groupThousands } from '@/components/ui/AmountInput';

const seen: string[] = [];
function Harness({ start = '' }: { start?: string }) {
  const [v, setV] = useState(start);
  return <AmountInput aria-label="amount" value={v} onValueChange={(r) => { seen.push(r); setV(r); }} />;
}
const box = () => screen.getByLabelText('amount') as HTMLInputElement;
const type = (value: string, selectionStart?: number) =>
  fireEvent.change(box(), { target: { value, ...(selectionStart != null && { selectionStart }) } });

beforeEach(() => { seen.length = 0; });

it('groups thousands and hands back the bare amount', () => {
  render(<Harness />);
  type('1000');
  expect(box().value).toBe('1,000');
  type('1,0005');
  expect(box().value).toBe('10,005');
  type('10,005.5');
  expect(box().value).toBe('10,005.5');
  expect(seen).toEqual(['1000', '10005', '10005.5']);
});

it('keeps a trailing point while the decimals are typed', () => {
  render(<Harness start="1234" />);
  type('1,234.');
  expect(box().value).toBe('1,234.');
});

it('ignores letters, signs and spaces, and refuses a second point', () => {
  render(<Harness start="1000" />);
  type('1,000a');
  type('-1,000');
  type('1,000.5.');
  expect(seen).toEqual([]);
  expect(box().value).toBe('1,000');
});

it('takes a pasted "NT$1,200" as 1200', () => {
  render(<Harness />);
  type('NT$1,200');
  expect(seen).toEqual(['1200']);
});

it('reads a leading point as 0. and drops leading zeros', () => {
  render(<Harness />);
  type('.');
  expect(box().value).toBe('0.');
  type('0.5');
  type('');
  type('007');
  expect(seen).toEqual(['0.', '0.5', '', '7']);
});

it('shows a value the caller sets on its own, even if it equals what was typed', () => {
  function Prefill() {
    const [v, setV] = useState('');
    return (
      <>
        <AmountInput aria-label="amount" value={v} onValueChange={setV} />
        <button onClick={() => setV('100.00')}>prefill</button>
      </>
    );
  }
  render(<Prefill />);
  type('100');
  fireEvent.click(screen.getByText('prefill'));
  expect(box().value).toBe('100.00');
});

it('reads full-width digits from a Chinese IME', () => {
  render(<Harness />);
  type('１２３４．５');
  expect(seen).toEqual(['1234.5']);
});

const del = (value: string, selectionStart: number, inputType: string) => {
  const el = box();
  // The prototype setter, so React's value tracker sees the edit as the browser's.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
  el.setSelectionRange(selectionStart, selectionStart);
  fireEvent(el, new InputEvent('input', { bubbles: true, inputType }));
};

it('deletes the digit beside a comma when backspace or delete lands on it', () => {
  render(<Harness start="12345" />); // "12,345"
  del('12345', 2, 'deleteContentBackward'); // "12,|345": the comma went
  expect(seen).toEqual(['1345']);
  expect(box().value).toBe('1,345');
  del('1345', 1, 'deleteContentForward'); // "1|,345": the comma went
  expect(seen).toEqual(['1345', '145']);
});

it('keeps the zeros a delete leaves at the front, so the next digit takes their place', () => {
  render(<Harness start="1000000" />); // "1,000,000"
  del('1000,000', 1, 'deleteContentBackward'); // "1,|000,000": the comma went, then the 1
  expect(seen).toEqual(['000000']);
  expect(box().value).toBe('000,000');
  del('2000,000', 1, 'insertText');
  expect(seen).toEqual(['000000', '2000000']);
  expect(box().value).toBe('2,000,000');
});

it('drops the zeros a delete left once the field is left', () => {
  render(<Harness start="10050" />); // "10,050"
  del('0,050', 0, 'deleteContentBackward'); // "1|0,050": the 1 went
  expect(box().value).toBe('0,050');
  fireEvent.blur(box());
  expect(seen).toEqual(['0050', '50']);
  expect(box().value).toBe('50');
});

it('takes the same amount typed or pasted without commas as it is', () => {
  render(<Harness start="30000" />);
  type('30000');
  expect(seen).toEqual([]); // nothing changed
  expect(box().value).toBe('30,000');
});

it('lets a caller that keeps a number type decimals and clear the field', () => {
  function NumberHarness() {
    const [n, setN] = useState(0);
    return <AmountInput aria-label="amount" value={n} onValueChange={(r) => setN(parseFloat(r) || 0)} />;
  }
  render(<NumberHarness />);
  type('');
  expect(box().value).toBe('');
  type('1000.');
  expect(box().value).toBe('1,000.');
  type('1,000.5');
  expect(box().value).toBe('1,000.5');
});

it('takes two decimals by default', () => {
  render(<Harness start="12.34" />);
  type('12.345');
  expect(box().value).toBe('12.34');
  expect(seen).toEqual([]);
});

it('leaves IME composition alone and takes the digits once it ends', () => {
  render(<Harness />);
  const el = box();
  fireEvent.compositionStart(el);
  fireEvent.change(el, { target: { value: '１２' } });
  expect(el.value).toBe('１２'); // shown as composed, not rewritten mid-way
  expect(seen).toEqual([]);
  fireEvent.compositionEnd(el);
  expect(seen).toEqual(['12']);
  expect(el.value).toBe('12');
});

it('reads the ideographic full stop as a point', () => {
  render(<Harness />);
  type('12。5');
  expect(seen).toEqual(['12.5']);
});

it('shows a tiny number in digits, not exponent form', () => {
  render(<AmountInput aria-label="amount" value={1.2e-7} decimals={8} onValueChange={() => {}} />);
  expect(box().value).toBe('0.00000012');
});

it('keeps a min as the browser submit check a number input had', () => {
  const { rerender } = render(<AmountInput aria-label="amount" min="1" value="0" onValueChange={() => {}} />);
  expect(box().checkValidity()).toBe(false);
  rerender(<AmountInput aria-label="amount" min="1" value="1,000" onValueChange={() => {}} />);
  expect(box().checkValidity()).toBe(true);
});

it('groups a number value too', () => {
  render(<AmountInput aria-label="amount" value={2500000} onValueChange={() => {}} />);
  expect(box().value).toBe('2,500,000');
  expect(groupThousands('')).toBe('');
});
