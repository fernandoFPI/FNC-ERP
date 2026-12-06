import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { buildInvoiceHTML, type InvoiceLine, type InvoiceRenderData } from '../invoiceHtml'

// The letterhead invoice repeats the company stamp on every printed page (position: fixed), so
// no page's table may reach into the band the stamp occupies. The page split is made by a script
// inside the generated HTML that measures real row heights. jsdom has no layout, so these tests
// run that script against a small stand-in layout where a row's height is written in its
// description ("h=200"). That pins the algorithm (which rows go where, the "continued" notes,
// page numbers, ids, restoring on failure); the real geometry was checked in headless Chrome by
// printing to PDF and looking for text inside the stamp band.

const PX_PER_MM = 96 / 25.4
// What the script allows below its anchor (297 mm minus the page's top padding minus the 85 mm reserve)
const FIRST_PAGE_BUDGET = (297 - 54 - 85) * PX_PER_MM // 597 px
const OTHER_PAGE_BUDGET = (297 - 74 - 85) * PX_PER_MM // 521 px
const BAR = 40 // the head row, like every other row unless it says otherwise
const SECTION = 120 // one totals / payment section
const LONG_WORDS = 20 // a description of at least this many words is as tall as its text
const WORD_PX = 3 // one word of a long description

function line(n: number, h: number): InvoiceLine {
  return {
    lineNumber: n,
    description: `row ${n} h=${h}`,
    qty: 1,
    unitCost: 10,
    subtotal: 10,
    marginPct: 0,
    marginAmount: 0,
    taxPct: 0,
    taxAmount: 0,
    lineTotal: 10,
  }
}

function invoice(
  heights: number[],
  letterhead: string | null = 'data:image/png;base64,AAAA',
  invoiceNumber = 'INV-1',
  qr: string | null = null,
): string {
  const data: InvoiceRenderData = {
    invoiceNumber,
    status: 'issued',
    invoiceDate: '2026-11-01',
    dueDate: '2026-12-01',
    billingMethod: 'fixed_lump_sum',
    paymentTermsDays: 30,
    currencyCode: 'USD',
    companyLetterheadImage: letterhead,
    grossTotal: 10,
    retentionAmount: 0,
    retentionPct: 0,
    netPayable: 10,
    lines: heights.map((h, i) => line(i + 1, h)),
  }
  return buildInvoiceHTML(data, null, 'cash', null, qr)
}

// ── stand-in layout ──────────────────────────────────────────────────────────
function heightOf(el: Element): number {
  // a block the test gave a height of its own (the header boxes above the lines table have none in the stand-in layout)
  const fixed = el.getAttribute('data-test-h')
  if (fixed) return Number(fixed)
  if (el.tagName === 'TR') {
    if (!el.closest('table.inv-lines')) return 0
    const m = /h=(\d+)/.exec(el.textContent)
    if (m) return Number(m[1])
    // A long description is as tall as its text (the real column wraps it), so cutting words off it makes it shorter.
    const words = ((el as HTMLTableRowElement).cells.item(1)?.textContent ?? '')
      .split(' ')
      .filter(Boolean).length
    return words >= LONG_WORDS ? BAR + words * WORD_PX : BAR
  }
  if (el.classList.contains('js-trailing-section')) return SECTION
  return Array.from(el.children).reduce((sum, c) => sum + heightOf(c), 0)
}

function topOf(el: Element): number {
  let top = 0
  let node: Element = el
  while (node !== document.body) {
    for (let s = node.previousElementSibling; s; s = s.previousElementSibling) top += heightOf(s)
    const parent = node.parentElement
    if (!parent) break
    node = parent
  }
  return top
}

// An invoice whose lines carry the given descriptions (the heights of a long one come from its word count).
function invoiceOfDescriptions(descriptions: string[]): string {
  const data: InvoiceRenderData = {
    invoiceNumber: 'INV-1',
    status: 'issued',
    invoiceDate: '2026-11-01',
    dueDate: '2026-12-01',
    billingMethod: 'fixed_lump_sum',
    paymentTermsDays: 30,
    currencyCode: 'USD',
    companyLetterheadImage: 'data:image/png;base64,AAAA',
    grossTotal: 10,
    retentionAmount: 0,
    retentionPct: 0,
    netPayable: 10,
    lines: descriptions.map((d, i) => ({ ...line(i + 1, BAR), description: d })),
  }
  return buildInvoiceHTML(data, null, 'cash', null, null)
}
// The same invoice with a block of the given height in front of the first page's lines table: the header boxes (Deliver To, Bill To...).
function withTallHeader(html: string, px: number): string {
  const at = html.lastIndexOf('<table class="inv-lines"')
  if (at < 0) throw new Error('no lines table')
  return `${html.slice(0, at)}<div data-test-h="${px}"></div>${html.slice(at)}`
}
const words = (n: number, prefix = 'w'): string =>
  Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`).join(' ')

function find<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector)
  if (!el) throw new Error(`missing ${selector}`)
  return el
}

function mockLayout(): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = topOf(this)
    const height = heightOf(this)
    return {
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 0,
      width: 0,
      x: 0,
      y: top,
    } as DOMRect
  })
}

// Loads the generated page into the test document and runs its script, as the iframe would.
function load(html: string): void {
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1]
  document.documentElement.className = ''
  document.body.innerHTML = parsed.body.innerHTML
  // Running the generated page's own script is the point of these tests.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  if (script) new Function(script)()
}

interface PageSummary {
  rows: number[]
  continued: boolean
  id: string
  footer: string | null
  sections: number
  tableBottom: number
}

function pages(): PageSummary[] {
  const root = find<HTMLElement>(document, '.page')
  return [root, ...Array.from(document.querySelectorAll<HTMLElement>('.page2-break'))].map((el) => {
    const table = el.querySelector<HTMLTableElement>(':scope > table.inv-lines')
    const anchor = find(el, ':scope > .content-anchor')
    return {
      rows: table
        ? Array.from(table.tBodies[0].rows).map((r) => Number(r.cells[0].textContent))
        : [],
      continued: !!el.querySelector(':scope > .page-footer-bar .page-continued'),
      id: el.id,
      footer: el.querySelector(':scope > .page-footer-bar .page-count')?.textContent ?? null,
      sections: Array.from(el.querySelectorAll('.js-trailing-section')).filter(
        (s) => s.closest('.page2-break, .page') === el,
      ).length,
      tableBottom: table
        ? table.getBoundingClientRect().bottom - anchor.getBoundingClientRect().top
        : 0,
    }
  })
}

describe('letterhead invoice pagination', () => {
  beforeEach(() => {
    vi.useFakeTimers() // the script arms a fallback timer
    mockLayout()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    document.documentElement.className = ''
    document.documentElement.removeAttribute('style')
  })

  it('keeps a short invoice on one page, totals included', () => {
    load(invoice([BAR, BAR, BAR]))
    const p = pages()
    expect(p).toHaveLength(1)
    expect(p[0]).toMatchObject({
      rows: [1, 2, 3],
      continued: false,
      id: 'page-last',
      footer: 'Page 1 of 1',
      sections: 2,
    })
  })

  it('starts a new page before a row would push the table into the stamp band', () => {
    load(invoice([200, 200, 200, 200, 200]))
    const p = pages()
    // page 1: head + 2 rows = 440 of 597; a third row would make 640
    expect(p.map((x) => x.rows)).toEqual([[1, 2], [3, 4], [5]])
    expect(p.map((x) => x.continued)).toEqual([true, true, false])
    expect(p.map((x) => x.footer)).toEqual(['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3'])
    expect(p.map((x) => x.id)).toEqual(['', '', 'page-last'])
    // and every page really ends above its limit
    p.forEach((x, i) => {
      expect(x.tableBottom).toBeLessThanOrEqual(i === 0 ? FIRST_PAGE_BUDGET : OTHER_PAGE_BUDGET)
    })
    expect(p[2].sections).toBe(2)
  })

  it('splits by height, not by a fixed row count', () => {
    load(invoice([BAR, BAR, BAR, BAR, BAR, BAR, BAR, BAR, BAR, BAR, BAR, BAR]))
    const p = pages()
    // short rows: far more than the old six per page fit
    expect(p[0].rows.length).toBeGreaterThan(6)
    expect(p.flatMap((x) => x.rows)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  })

  it('moves the totals to their own page when they do not fit under the last rows', () => {
    load(invoice([200, 200, 200, 200]))
    const p = pages()
    expect(p.map((x) => x.rows)).toEqual([[1, 2], [3, 4], []])
    expect(p.map((x) => x.sections)).toEqual([0, 0, 2])
    expect(p.map((x) => x.footer)).toEqual(['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3'])
    // the rows end on page 2, but the invoice goes on to the totals page: page 2 must say so
    expect(p.map((x) => x.continued)).toEqual([true, true, false])
  })

  it('says "continued" on every page but the last, and nowhere else', () => {
    load(invoice([200, 200, 200, 200, 200]))
    const notes = Array.from(document.querySelectorAll('.page-continued'))
    expect(notes).toHaveLength(2)
    expect(notes.every((n) => n.textContent === 'Continued on next page →')).toBe(true)
    // no bar inside the tables any more
    expect(document.querySelectorAll('tfoot')).toHaveLength(0)
  })

  it('puts only the page number and the note in a page marker: no company text, no rule', () => {
    load(invoice([200, 200, 200, 200, 200]))
    const bars = Array.from(document.querySelectorAll<HTMLElement>('.page-footer-bar'))
    // one line each, the page number above the note
    expect(bars.map((b) => Array.from(b.children).map((c) => c.textContent))).toEqual([
      ['Page 1 of 3', 'Continued on next page →'],
      ['Page 2 of 3', 'Continued on next page →'],
      ['Page 3 of 3'],
    ])
    // the rule above the old footer was an inline border; the marker carries no inline style at all
    expect(bars.every((b) => !b.hasAttribute('style'))).toBe(true)
  })

  it('gives every page marker the QR code, the ones the script builds included', () => {
    const QR = 'data:image/png;base64,QQQQ'
    load(invoice([200, 200, 200, 200, 200], 'data:image/png;base64,AAAA', 'INV-1', QR))
    const bars = Array.from(document.querySelectorAll<HTMLElement>('.page-footer-bar'))
    expect(bars).toHaveLength(3)
    for (const bar of bars) {
      const qr = bar.querySelectorAll('img.page-qr')
      expect(qr).toHaveLength(1)
      expect(qr[0].getAttribute('src')).toBe(QR)
    }
    // and the page number and the note are still the only text in each marker
    expect(
      bars.map((b) =>
        Array.from(b.querySelectorAll('.page-count, .page-continued')).map((c) => c.textContent),
      ),
    ).toEqual([
      ['Page 1 of 3', 'Continued on next page →'],
      ['Page 2 of 3', 'Continued on next page →'],
      ['Page 3 of 3'],
    ])
  })

  it('keeps database text out of the continuation header it builds', () => {
    const HOSTILE = '<img src=x onerror="window.__pwned=1">'
    load(invoice([200, 200, 200, 200, 200], 'data:image/png;base64,AAAA', `INV-${HOSTILE}`))
    expect(document.querySelectorAll('.page2-break').length).toBeGreaterThan(0)
    expect(document.querySelector('img[src="x"]')).toBeNull()
    for (const el of Array.from(document.querySelectorAll('*'))) {
      for (const a of Array.from(el.attributes)) expect(a.name.startsWith('on')).toBe(false)
    }
    const header = find(document, '.page2-break .p2-screen-hdr')
    expect(header.textContent).toContain(HOSTILE) // shown, as text
  })

  it('gives the page that receives the moved totals no "page-mid" bottom padding', () => {
    load(invoice([200, 200, 200, 200]))
    // In print "page-mid" adds 85 mm of padding under the content, and Chrome cannot break between the last block and
    // the padding below it. A page holding the payment block (about 85 mm) then needs block + 85 mm + the first page's
    // 50 mm to fit on the sheet, which it does not, so the whole block was pushed onto an extra sheet with no header
    // or page number and the page the script had made was left empty (NY-INV-2026-0011). Every wire-transfer invoice
    // of 5 or more rows hit it. jsdom has no layout; the sheets were counted in a real printed PDF.
    expect(document.querySelectorAll('.page-mid')).toHaveLength(0)
    expect(Array.from(document.querySelectorAll('.page2-break')).map((el) => el.className)).toEqual(
      ['page2-break', 'page2-break'],
    )
  })

  it('terminates on a row taller than a whole page that cannot be cut (one unbreakable word), and keeps every row', () => {
    load(invoiceOfDescriptions(['row1', 'row2_h=2000', 'row3']))
    const p = pages()
    expect(p.map((x) => x.rows)).toEqual([[1], [2], [3]])
  })

  it('restarts the zebra stripe on every page', () => {
    load(invoice([200, 200, 200, 200, 200]))
    const second = document.querySelectorAll<HTMLElement>('.page2-break')[0]
    const rows = second.querySelectorAll<HTMLTableRowElement>('tbody tr')
    expect(rows[0].cells[0].style.background).toBe('')
    expect(rows[1].cells[0].style.background).not.toBe('')
  })

  it('puts the server-rendered pages back untouched if measuring fails', () => {
    const html = invoice([BAR, BAR, BAR])
    const original = find(
      new DOMParser().parseFromString(html, 'text/html').body,
      '.page',
    ).innerHTML
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => {
      throw new Error('layout unavailable')
    })
    load(html)
    const root = find<HTMLElement>(document, '.page')
    expect(root.innerHTML).toBe(original)
    expect(root.id).toBe('page-last')
    expect(document.documentElement.classList.contains('measuring')).toBe(false)
  })

  it('leaves no measuring class behind', () => {
    load(invoice([200, 200, 200]))
    expect(document.documentElement.classList.contains('measuring')).toBe(false)
  })
})

// The stamp sits just above the footer artwork of the company's own letterhead, which the
// script reads from the image. jsdom cannot decode images, so the image and the canvas are
// faked: a 1000 x 2000 px letterhead whose footer ink starts `inkRow` rows into its bottom
// 40 % (rows 1200 to 2000). With inkRow 700 the footer begins 14.85 mm above the bottom edge.
describe('stamp placement from the letterhead footer', () => {
  function fakeLetterhead(inkRow: number | null, tainted = false): void {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(2000)
    const ctx = {
      fillStyle: '',
      fillRect: () => undefined,
      drawImage: () => undefined,
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        if (tainted) throw new Error('SecurityError')
        const data = new Uint8ClampedArray(w * h * 4).fill(255)
        if (inkRow !== null) {
          for (let y = inkRow; y < h; y++) data.fill(0, y * w * 4, (y * w + w) * 4)
        }
        return { data }
      },
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => ctx) as unknown as HTMLCanvasElement['getContext'],
    )
  }
  const stampBottom = (): string =>
    document.documentElement.style.getPropertyValue('--stamp-bottom')

  beforeEach(() => {
    vi.useFakeTimers()
    mockLayout()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    document.documentElement.className = ''
    document.documentElement.removeAttribute('style')
  })

  it('puts the stamp 2 mm above the footer and frees the band below it for rows', () => {
    fakeLetterhead(700)
    load(invoice([200, 200, 200, 200, 200]))
    expect(parseFloat(stampBottom())).toBeCloseTo(16.85, 1)
    // reserve 55 mm instead of 85: page 1 now takes a third 200 px row (head + 3 rows = 640
    // of 710 px), where the default budget of 597 px stopped at two
    const p = pages()
    expect(p[0].rows).toEqual([1, 2, 3])
    expect(p.flatMap((x) => x.rows)).toEqual([1, 2, 3, 4, 5])
  })

  it('never lets the stamp sink below 12 mm, whatever the footer', () => {
    fakeLetterhead(null) // no ink at all in the bottom 40 %
    load(invoice([BAR]))
    expect(parseFloat(stampBottom())).toBe(12)
  })

  it('keeps today’s 43 mm stamp and 85 mm reserve when the image cannot be read', () => {
    fakeLetterhead(700, true) // a tainted canvas throws on getImageData
    load(invoice([200, 200, 200, 200, 200]))
    expect(stampBottom()).toBe('')
    expect(pages().map((x) => x.rows)).toEqual([[1, 2], [3, 4], [5]])
  })

  it('keeps the defaults while the image has not loaded', () => {
    load(invoice([200, 200, 200, 200, 200])) // jsdom: naturalWidth is 0
    expect(stampBottom()).toBe('')
    expect(pages().map((x) => x.rows)).toEqual([[1, 2], [3, 4], [5]])
  })
})

describe('letterhead invoice markup', () => {
  it('declares the stamp position once for print and once for the measuring mode', () => {
    const html = invoice([BAR])
    const rule = (scope: string) =>
      new RegExp(
        `${scope}\\s*\\.lh-stamp \\{ position: fixed; bottom: var\\(--stamp-bottom, 43mm\\);`,
      )
    expect(html).toMatch(rule('html\\.measuring'))
    // the @media print copy: same declaration without the scope
    expect(
      html.match(/\.lh-stamp \{ position: fixed; bottom: var\(--stamp-bottom, 43mm\);/g),
    ).toHaveLength(2)
    expect(html).toContain('html.measuring .page { padding: 54mm 15mm 50mm; }')
  })

  it('has no pagination script without a letterhead (the stamp is in the flow there)', () => {
    expect(invoice([BAR], null)).not.toContain('<script>')
  })

  it('puts the page marker bottom right, level with the stamp, once for print and once for measuring', () => {
    const html = invoice([BAR])
    // QR code bottom left, page number bottom right: one 19 mm high box whose bottom is level with the stamp's
    const decl =
      '.page-footer-bar { position: absolute; top: calc(297mm - var(--stamp-bottom, 43mm) - 19mm); left: 15mm; right: 15mm; height: 19mm; margin: 0; grid-template-rows: 10mm auto auto; }'
    expect(html.split(decl)).toHaveLength(3) // plain (@media print) and under html.measuring
    expect(html).toContain(`html.measuring ${decl}`)
  })

  it('keeps the marker and the title at the same place on a continuation page, which is already inset 15 mm', () => {
    const html = invoice([BAR])
    for (const nested of [
      '.page .page2-break > .page-footer-bar { left: 0; right: 0; }',
      '.page .page2-break > .p2-print-hdr { right: 0; }',
    ]) {
      expect(html.split(nested)).toHaveLength(3)
      expect(html).toContain(`html.measuring ${nested}`)
    }
    // it must come after the general rule, or the general rule would win on equal footing
    expect(html.indexOf('.page .page2-break > .page-footer-bar')).toBeGreaterThan(
      html.indexOf('.page-footer-bar { position: absolute;'),
    )
    expect(html.indexOf('.page .page2-break > .p2-print-hdr')).toBeGreaterThan(
      html.indexOf('.p2-print-hdr { display: block !important;'),
    )
  })

  describe('before the script runs (what is printed if it cannot)', () => {
    const bars = (html: string) =>
      Array.from(
        new DOMParser()
          .parseFromString(html, 'text/html')
          .querySelectorAll<HTMLElement>('.page-footer-bar'),
      )
    const lines = (el: HTMLElement) => Array.from(el.children).map((c) => c.textContent)

    it('every page carries the QR code', () => {
      const html = invoice(
        Array.from({ length: 20 }, () => BAR),
        'data:image/png;base64,AAAA',
        'INV-1',
        'data:image/png;base64,QQQQ',
      )
      const b = bars(html)
      expect(b.length).toBeGreaterThanOrEqual(3)
      expect(b.every((el) => el.querySelectorAll('img.page-qr').length === 1)).toBe(true)
    })

    it('a one-page invoice has just "Page 1 of 1"', () => {
      const b = bars(invoice([BAR]))
      expect(b.map(lines)).toEqual([['Page 1 of 1']])
    })

    it('a long invoice says "continued" on every page but the last, with no table bar', () => {
      const html = invoice(Array.from({ length: 20 }, () => BAR))
      const b = bars(html)
      expect(b.length).toBeGreaterThanOrEqual(3)
      b.forEach((el, i) => {
        const last = i === b.length - 1
        expect(lines(el)).toEqual(
          last
            ? [`Page ${i + 1} of ${b.length}`]
            : [`Page ${i + 1} of ${b.length}`, 'Continued on next page →'],
        )
        expect(el.hasAttribute('style')).toBe(false)
      })
      expect(
        new DOMParser().parseFromString(html, 'text/html').querySelectorAll('tfoot'),
      ).toHaveLength(0)
    })
  })

  it('leaves the plain (no letterhead) layout as it was: company text, rule and a bar in the table', () => {
    const html = invoice(
      Array.from({ length: 20 }, () => BAR),
      null,
    )
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const first = doc.querySelector<HTMLElement>('.page-footer-bar')
    expect(first?.getAttribute('style')).toContain('border-top:1px solid #e5e5e5')
    expect(first?.textContent).toContain('INV-1')
    expect(doc.querySelectorAll('tfoot').length).toBeGreaterThan(0)
  })
})

describe('a row too tall for any page is split across pages (playbook #159)', () => {
  beforeEach(() => {
    vi.useFakeTimers() // the script arms a fallback timer
    mockLayout()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    document.documentElement.className = ''
    document.documentElement.removeAttribute('style')
  })

  // AW-INV-2026-0011: one line with a 903-character description. In the narrow description column it is taller than the room on
  // any page, and it used to be left whole: Chrome pushed it onto a bare sheet (no title block, no page number, over the letterhead
  // header) and page 1 was left with a gap. Now its description is cut at a word boundary and continues on the next page.
  const allText = (): string[] =>
    Array.from(document.querySelectorAll<HTMLTableRowElement>('table.inv-lines tbody tr')).map(
      (r) => r.cells[1].textContent,
    )
  const rowsOf = () =>
    Array.from(document.querySelectorAll<HTMLTableRowElement>('table.inv-lines tbody tr'))
  const pageBudgets = () =>
    pages().map((p, i) => (i === 0 ? FIRST_PAGE_BUDGET : OTHER_PAGE_BUDGET) - p.tableBottom)

  it('cuts a long description so that every piece fits its page, and keeps all of the text once and in order', () => {
    const text = words(400)
    load(invoiceOfDescriptions([text]))
    expect(allText().join(' ')).toBe(text)
    expect(allText().length).toBeGreaterThan(2)
    // room left on every page is not negative: no table reaches into the band of the stamp
    for (const room of pageBudgets()) expect(room).toBeGreaterThanOrEqual(-1)
  })

  it('keeps the quantity and the prices on the first piece only', () => {
    load(invoiceOfDescriptions([words(400), 'short']))
    const rows = rowsOf()
    const pieces = rows.slice(0, rows.length - 1)
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces[0].cells[0].textContent).toBe('1')
    expect(pieces[0].cells[2].textContent).toBe('1')
    for (const cont of pieces.slice(1)) {
      for (const c of [0, 2, 3, 4, 5, 6]) expect(cont.cells[c].textContent).toBe('')
    }
  })

  it('fills the first page before continuing (no gap under the header)', () => {
    load(invoiceOfDescriptions([words(400)]))
    const first = pages()[0]
    expect(first.rows).toEqual([1])
    // the first page's table is nearly as tall as the room it has
    expect(first.tableBottom).toBeGreaterThan(FIRST_PAGE_BUDGET - 60)
  })

  it('gives every page a page number, and the pieces continue on the pages after the first', () => {
    load(invoiceOfDescriptions([words(400), 'short']))
    const p = pages()
    expect(p.length).toBeGreaterThanOrEqual(3)
    p.forEach((x, i) => {
      expect(x.footer).toBe(`Page ${i + 1} of ${p.length}`)
    })
    // every page but the last says it continues
    expect(p.map((x) => x.continued)).toEqual(p.map((_, i) => i < p.length - 1))
  })

  it('lets the next row follow the last piece on the same page when it fits', () => {
    load(invoiceOfDescriptions([words(400), 'short']))
    const withRows = pages().filter((x) => x.rows.length > 0)
    const last = withRows[withRows.length - 1]
    // the last page with rows holds the tail of the long description (a piece, no number) and then the next line
    expect(last.rows).toEqual([0, 2])
  })

  it('splits a description taller than several pages into as many pieces as it needs', () => {
    const text = words(1500)
    load(invoiceOfDescriptions([text]))
    expect(allText().join(' ')).toBe(text)
    expect(pages().length).toBeGreaterThanOrEqual(4)
    for (const room of pageBudgets()) expect(room).toBeGreaterThanOrEqual(-1)
  })

  it('does not touch a row that fits, even a tall one', () => {
    load(invoiceOfDescriptions([words(60), words(60, 'v'), words(60, 'u')]))
    const rows = rowsOf()
    expect(rows).toHaveLength(3)
    for (const r of rows) expect(r.cells[0].textContent).not.toBe('')
  })

  it('starts a row on the next page when a row before it already fills this one, then cuts it there', () => {
    load(invoiceOfDescriptions(['first', words(400)]))
    const p = pages()
    expect(p[0].rows).toEqual([1])
    expect(allText().slice(1).join(' ')).toBe(words(400))
  })

  it('leaves a single word that is taller than a page alone', () => {
    load(invoiceOfDescriptions(['row1_h=3000']))
    // (the totals still move to a page of their own after a row this tall, as they always did)
    expect(
      pages()
        .map((x) => x.rows)
        .filter((r) => r.length > 0),
    ).toEqual([[1]])
    expect(pages()[0].rows).toEqual([1])
  })

  it('starts the row on the next page, and draws no table head on the first, when not even one word fits under a tall header', () => {
    const text = words(400)
    load(withTallHeader(invoiceOfDescriptions([text]), 590))
    const first = find<HTMLTableElement>(document, '.page > table.inv-lines')
    expect(first.style.display).toBe('none') // no orphan table head on a page that holds no row
    expect(pages()[0].rows).toEqual([])
    expect(allText().join(' ')).toBe(text)
    expect(pages()[1].rows[0]).toBe(1)
  })

  it('fills what is left under a header that leaves room for a few words, then continues', () => {
    const text = words(400)
    load(withTallHeader(invoiceOfDescriptions([text]), 300))
    const first = find<HTMLTableElement>(document, '.page > table.inv-lines')
    expect(first.style.display).not.toBe('none')
    expect(pages()[0].rows).toEqual([1])
    expect(allText().join(' ')).toBe(text)
    expect(allText().length).toBeGreaterThan(2)
  })
})
