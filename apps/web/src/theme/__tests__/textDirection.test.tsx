// "When I write Arabic and then switch to English, the English goes to the right of the Arabic" (playbook #161). Every free-text box
// takes its direction from what is typed in it (unicode-bidi: plaintext), so Arabic first makes it right to left and the English that
// follows continues to the LEFT of it. jsdom does not apply stylesheets, so the scope of the rule is pinned by taking the real
// selector out of themes.css and asking which elements it matches; how it lays text out was checked in headless Chrome.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { ThemeProvider } from '../ThemeContext'
import { Input } from '../../components/ui/Input'
import { Textarea } from '../../components/ui/Textarea'

// Read with fs: Vitest turns a `.css?raw` import into an empty string, which would make every "not" check pass.
const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')
const css = read('../themes.css').replace(/\r\n/g, '\n')

// The rule that sets unicode-bidi: its selector list and its body.
function bidiRule(): { selector: string; body: string } {
  // Found by its first selector, not by the property: the comment above the rule says "unicode-bidi: plaintext" too.
  const start = css.indexOf('input:not([type]):not([dir])')
  if (start < 0) return { selector: '', body: '' }
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return { selector: css.slice(start, open).trim(), body: css.slice(open + 1, close).trim() }
}

function matches(html: string): boolean[] {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.appendChild(host)
  const { selector } = bidiRule()
  const result = Array.from(host.querySelectorAll('input, textarea')).map((el) =>
    el.matches(selector),
  )
  document.body.removeChild(host)
  return result
}

describe('the mixed Arabic and English rule in themes.css', () => {
  it('reads the real stylesheet (so the checks below cannot pass on nothing)', () => {
    expect(css.length).toBeGreaterThan(1000)
    expect(bidiRule().selector).not.toBe('')
  })

  it('sets unicode-bidi: plaintext and nothing else', () => {
    expect(bidiRule().body.replace(/\s+/g, ' ')).toBe('unicode-bidi: plaintext;')
  })

  it('covers a text box with no type, a text box and a search box, and a textarea', () => {
    expect(matches('<input>')).toEqual([true])
    expect(matches('<input type="text">')).toEqual([true])
    expect(matches('<input type="search">')).toEqual([true])
    expect(matches('<textarea></textarea>')).toEqual([true])
  })

  it('leaves out the boxes whose content is always left to right', () => {
    const types = [
      'number',
      'email',
      'tel',
      'url',
      'password',
      'date',
      'datetime-local',
      'time',
      'month',
    ]
    for (const type of types) expect(matches(`<input type="${type}">`), type).toEqual([false])
  })

  it('leaves out checkboxes, radios, files and buttons', () => {
    const types = ['checkbox', 'radio', 'file', 'range', 'color', 'button', 'submit', 'hidden']
    for (const type of types) expect(matches(`<input type="${type}">`), type).toEqual([false])
  })

  it('keeps a direction a box sets for itself', () => {
    expect(matches('<input type="text" dir="ltr">')).toEqual([false])
    expect(matches('<textarea dir="rtl"></textarea>')).toEqual([false])
  })

  it('is not written as dir="auto" anywhere, which would put an empty box in an Arabic page on the left', () => {
    expect(bidiRule().body).not.toContain('direction')
  })

  it('applies to what the shared Input and Textarea draw (text type by default, number excluded)', () => {
    const { container } = render(
      <ThemeProvider>
        <Input label="Name" value="" onChange={() => undefined} />
        <Input label="Qty" type="number" value="" onChange={() => undefined} />
        <Textarea label="Notes" value="" onChange={() => undefined} />
      </ThemeProvider>,
    )
    const { selector } = bidiRule()
    const el = (q: string): Element => {
      const found = container.querySelector(q)
      if (!found) throw new Error(`no ${q}`)
      return found
    }
    expect(el('input[type="text"]').matches(selector)).toBe(true)
    expect(el('input[type="number"]').matches(selector)).toBe(false)
    expect(el('textarea').matches(selector)).toBe(true)
  })

  it('is not undone by a style the shared boxes set themselves', () => {
    const { container } = render(
      <ThemeProvider>
        <Input label="Name" field value="" onChange={() => undefined} />
        <Textarea label="Notes" field value="" onChange={() => undefined} />
      </ThemeProvider>,
    )
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('input, textarea'))) {
      expect(el.style.unicodeBidi).toBe('')
      expect(el.style.direction).toBe('')
      expect(el.getAttribute('dir')).toBeNull()
    }
  })
})
