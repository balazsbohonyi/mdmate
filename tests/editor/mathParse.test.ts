import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { markdownSupport } from '@/editor/markdownSupport'

interface Found {
  name: string
  from: number
  to: number
  text: string
}

function nodes(doc: string, extension: Extension = markdownSupport()): Found[] {
  const state = EditorState.create({ doc, extensions: [extension] })
  return nodesOf(state)
}

function nodesOf(state: EditorState): Found[] {
  ensureSyntaxTree(state, state.doc.length, 5000)
  const found: Found[] = []
  syntaxTree(state).iterate({
    enter(node) {
      found.push({
        name: node.name,
        from: node.from,
        to: node.to,
        text: state.doc.sliceString(node.from, node.to),
      })
    },
  })
  return found
}

const named = (found: Found[], name: string) => found.filter((n) => n.name === name)
const texts = (found: Found[], name: string) => named(found, name).map((n) => n.text)
const shape = (found: Found[]) => found.map((n) => `${n.name}@${n.from}-${n.to}`).join(' ')
const MATH = /^(?:InlineMath|InlineMathMark|MathBlock|MathMark)$/
const anyMath = (found: Found[]) => found.filter((n) => MATH.test(n.name))

/** The parser as it was before math: GFM, no math extension. */
const withoutMath = markdown({ base: markdownLanguage, pasteURLAsLink: false })

describe('inline math (ISC-960)', () => {
  it('parses $…$ within a line as an inline math node with its two dollars as marks', () => {
    const found = nodes('a $x^2$ b')
    expect(texts(found, 'InlineMath')).toEqual(['$x^2$'])
    expect(named(found, 'InlineMathMark').map((n) => [n.from, n.to])).toEqual([
      [2, 3],
      [6, 7],
    ])
  })

  it('finds several formulas on one line, each on its own', () => {
    expect(texts(nodes('$a$ and $b$, then $c + d$.'), 'InlineMath')).toEqual([
      '$a$',
      '$b$',
      '$c + d$',
    ])
  })

  it('skips a closing dollar that follows a space, and reads on', () => {
    expect(texts(nodes('$a $ b$'), 'InlineMath')).toEqual(['$a $ b$'])
  })

  it('takes a backslash in the formula with the character after it, so \\$ does not close', () => {
    expect(texts(nodes(String.raw`$a\$b$`), 'InlineMath')).toEqual([String.raw`$a\$b$`])
  })

  it('stays on one line: a dollar that closes on the next line is not math', () => {
    expect(anyMath(nodes('$a\nb$'))).toEqual([])
  })

  it('treats $$ inside a line as text, not as two empty formulas', () => {
    expect(anyMath(nodes('so $$x$$ here'))).toEqual([])
  })
})

describe('display math on one line (ISC-961)', () => {
  it('parses a line holding only $$…$$ as a display math block with two marks', () => {
    const found = nodes('$$x^2 + y^2$$\n')
    expect(texts(found, 'MathBlock')).toEqual(['$$x^2 + y^2$$'])
    expect(named(found, 'MathMark').map((n) => [n.from, n.to])).toEqual([
      [0, 2],
      [11, 13],
    ])
    expect(named(found, 'InlineMath')).toEqual([])
  })

  it('allows spaces around it and after it', () => {
    expect(texts(nodes('  $$ x $$  \n'), 'MathBlock')).toEqual(['$$ x $$'])
  })

  it('is not display math when other text shares the line', () => {
    expect(named(nodes('before $$x$$\n'), 'MathBlock')).toEqual([])
    expect(named(nodes('$$x$$ after\n'), 'MathBlock')).toEqual([])
  })

  it('is not math when there is nothing between the dollars', () => {
    expect(anyMath(nodes('$$$$\n'))).toEqual([])
  })
})

describe('display math over lines (ISC-962)', () => {
  it('parses the lines from a $$ line to the next $$ line as one block', () => {
    const doc = 'before\n\n$$\nx^2\n+ y^2\n$$\n\nafter\n'
    const found = nodes(doc)
    expect(texts(found, 'MathBlock')).toEqual(['$$\nx^2\n+ y^2\n$$'])
    expect(named(found, 'MathMark').map((n) => n.text)).toEqual(['$$', '$$'])
  })

  it('keeps lines that would start a list, heading or quote inside the block', () => {
    const doc = '$$\n\\begin{aligned}\n- a\n+ b\n# c\n> d\n---\n\\end{aligned}\n$$\n'
    const found = nodes(doc)
    expect(named(found, 'MathBlock')).toHaveLength(1)
    for (const outside of ['BulletList', 'ATXHeading1', 'Blockquote', 'HorizontalRule'])
      expect(named(found, outside)).toEqual([])
  })

  it('keeps a blank line inside the block', () => {
    expect(texts(nodes('$$\na\n\nb\n$$\n'), 'MathBlock')).toEqual(['$$\na\n\nb\n$$'])
  })

  it('is not math with no closing line, and the lines after it parse as they always did', () => {
    const found = nodes('$$\nx\n\n# Heading\n')
    expect(anyMath(found)).toEqual([])
    expect(texts(found, 'ATXHeading1')).toEqual(['# Heading'])
  })

  it('pairs each $$ line with the next one', () => {
    expect(texts(nodes('$$\na\n$$\n\n$$\nb\n$$\n'), 'MathBlock')).toEqual([
      '$$\na\n$$',
      '$$\nb\n$$',
    ])
  })

  it('does not let a lone $$ line swallow a closed block after it', () => {
    // The first $$ closes at the second; the third has no partner.
    expect(texts(nodes('$$\na\n$$\n\n$$\nb\n'), 'MathBlock')).toEqual(['$$\na\n$$'])
  })
})

describe('math fences (ISC-963)', () => {
  it('parses a fence whose language word is math as display math, not as code', () => {
    const found = nodes('```math\nx^2\n```\n')
    expect(texts(found, 'MathBlock')).toEqual(['```math\nx^2\n```'])
    expect(named(found, 'FencedCode')).toEqual([])
    expect(named(found, 'MathMark').map((n) => n.text)).toEqual(['```', '```'])
  })

  it('takes ~~~ fences and a longer closing fence', () => {
    expect(named(nodes('~~~math\nx\n~~~~\n'), 'MathBlock')).toHaveLength(1)
  })

  it('takes a math fence with more words after the language word', () => {
    expect(named(nodes('```math title\nx\n```\n'), 'MathBlock')).toHaveLength(1)
  })

  it('leaves other languages alone, including ones that start with math', () => {
    for (const info of ['js', 'mathematica', 'maths', 'math-x', ''])
      expect(named(nodes('```' + info + '\nx\n```\n'), 'MathBlock')).toEqual([])
  })

  it('runs an unclosed math fence to the end of the document, as a code fence does', () => {
    expect(texts(nodes('```math\nx\ny'), 'MathBlock')).toEqual(['```math\nx\ny'])
  })
})

describe('what starts no math (ISC-964)', () => {
  const none: [string, string][] = [
    ['an escaped opening dollar', String.raw`\$x$`],
    ['an escaped pair', String.raw`\$x\$`],
    ['a dollar and a digit', 'it costs $5 and $6'],
    ['a dollar and a space', 'it costs $ 3 or $ 4'],
    ['a lone dollar', 'a $ b'],
    ['a dollar at the end of the line', 'total $'],
    ['inline code', 'use `$x$` here'],
    ['inline code with a display pair', 'use `$$x$$` here'],
    ['a fenced block', '```\n$x$\n$$\ny\n$$\n```\n'],
    ['a fenced block in a language', '```tex\n$$x$$\n```\n'],
    ['an indented code block', '    $$x$$\n'],
  ]
  it.each(none)('%s', (_label, doc) => {
    expect(anyMath(nodes(doc))).toEqual([])
  })

  it('does not take an escaped dollar for a closing one', () => {
    expect(texts(nodes(String.raw`$a\$ b`), 'InlineMath')).toEqual([])
  })
})

describe('no inline syntax inside math (ISC-965)', () => {
  it.each([
    ['underscores', '$a_b_c$'],
    ['asterisks', '$x*y*z$'],
    ['double asterisks', '$a**b**c$'],
    ['a tilde pair', '$a~~b~~c$'],
    ['a backtick pair', '$a`b`c$'],
    ['a link', '$[a](b)$'],
  ])('holds none in %s', (_label, doc) => {
    const found = nodes(doc)
    expect(named(found, 'InlineMath')).toHaveLength(1)
    const inside = found.filter(
      (n) => n.from >= 0 && n.to <= doc.length && !MATH.test(n.name) && n.name !== 'Document',
    )
    expect(inside.map((n) => n.name).filter((n) => n !== 'Paragraph')).toEqual([])
  })

  it('holds none across a display block either', () => {
    const found = nodes('$$\na_b_c *d* `e`\n$$\n')
    expect(named(found, 'Emphasis')).toEqual([])
    expect(named(found, 'EmphasisMark')).toEqual([])
    expect(named(found, 'InlineCode')).toEqual([])
  })

  it('still parses emphasis on both sides of a formula', () => {
    const found = nodes('*before* $a_b_c$ *after*')
    expect(named(found, 'Emphasis')).toHaveLength(2)
  })
})

describe('math inside other blocks (ISC-966)', () => {
  it('parses inline math in a table cell', () => {
    const found = nodes('| a | b |\n|---|---|\n| $x^2$ | plain |\n')
    expect(texts(found, 'InlineMath')).toEqual(['$x^2$'])
    expect(named(found, 'TableCell').some((c) => c.text.includes('$x^2$'))).toBe(true)
  })

  it('parses inline math in a list item and a blockquote', () => {
    expect(texts(nodes('- item $x$\n'), 'InlineMath')).toEqual(['$x$'])
    expect(texts(nodes('1. item $x$\n'), 'InlineMath')).toEqual(['$x$'])
    expect(texts(nodes('> quote $x$\n'), 'InlineMath')).toEqual(['$x$'])
  })

  it('parses a one-line display block in a list item and a blockquote', () => {
    expect(texts(nodes('- $$x$$\n'), 'MathBlock')).toEqual(['$$x$$'])
    expect(texts(nodes('> $$x$$\n'), 'MathBlock')).toEqual(['$$x$$'])
  })

  it('parses a $$ block over lines in a list item and keeps the item', () => {
    const found = nodes('- item\n\n  $$\n  x\n  $$\n\n- next\n')
    expect(named(found, 'MathBlock')).toHaveLength(1)
    expect(named(found, 'ListItem')).toHaveLength(2)
  })

  it('parses a $$ block over lines in a blockquote with its quote marks inside', () => {
    const found = nodes('> $$\n> x\n> $$\n')
    const block = named(found, 'MathBlock')
    expect(block).toHaveLength(1)
    expect(block[0]?.text).toBe('$$\n> x\n> $$')
    expect(named(found, 'QuoteMark').length).toBeGreaterThanOrEqual(3)
  })

  it('parses a math fence in a list item', () => {
    expect(named(nodes('- a\n\n  ```math\n  x\n  ```\n'), 'MathBlock')).toHaveLength(1)
  })

  it('leaves a $$ line in a blockquote unpaired when its partner is outside it', () => {
    expect(anyMath(nodes('> $$\n> x\n\n$$\n'))).toEqual([])
  })
})

describe('the rest of the parser is unchanged', () => {
  /** A seeded generator, so a failure names its input. */
  function rng(seed: number): () => number {
    let s = seed
    return () => {
      s = (s * 1664525 + 1013904223) >>> 0
      return s / 2 ** 32
    }
  }

  function randomDoc(next: () => number, alphabet: readonly string[], length: number): string {
    let out = ''
    for (let i = 0; i < length; i++) out += alphabet[Math.floor(next() * alphabet.length)]
    return out
  }

  const PLAIN = ['a', 'b', ' ', ' ', '_', '*', '`', '\\', '\n', '\n', '-', '#', '>', '|', '1.', '~']

  it('parses any text without a dollar as it did before the extension', () => {
    const next = rng(42)
    for (let i = 0; i < 300; i++) {
      const doc = randomDoc(next, PLAIN, 1 + Math.floor(next() * 60))
      expect(shape(nodes(doc)), JSON.stringify(doc)).toBe(shape(nodes(doc, withoutMath)))
    }
  })

  it('never opens math at an escaped dollar', () => {
    const next = rng(7)
    const alphabet = [...PLAIN, '\\$', '\\$', '\\\\', 'x', ' ', '`']
    for (let i = 0; i < 400; i++) {
      const doc = randomDoc(next, alphabet, 1 + Math.floor(next() * 50))
      const found = nodes(doc)
      for (const mark of named(found, 'InlineMathMark')) {
        // An odd run of backslashes before a dollar escapes it; an even run escapes only itself.
        let run = 0
        while (doc[mark.from - 1 - run] === '\\') run++
        expect(run % 2, JSON.stringify(doc)).toBe(0)
      }
    }
  })

  it('gives every math node marks at its edges and nothing else but container marks inside', () => {
    const next = rng(99)
    const alphabet = [...PLAIN, '$', '$', '$$', '\n$$\n', 'x', '```math\n', ' ']
    for (let i = 0; i < 300; i++) {
      const doc = randomDoc(next, alphabet, 1 + Math.floor(next() * 40))
      const found = nodes(doc)
      for (const block of named(found, 'MathBlock')) {
        const marks = found.filter(
          (n) => n.name === 'MathMark' && n.from >= block.from && n.to <= block.to,
        )
        expect(marks.length, JSON.stringify(doc)).toBeGreaterThanOrEqual(1)
        const edge = marks[0]
        expect(edge?.from, JSON.stringify(doc)).toBe(block.from)
      }
      for (const math of named(found, 'InlineMath')) {
        expect(math.text.startsWith('$') && math.text.endsWith('$'), JSON.stringify(doc)).toBe(true)
        expect(math.text.includes('\n'), JSON.stringify(doc)).toBe(false)
      }
    }
  })

  describe('typing a closing line below an open one', () => {
    const padding = 'A paragraph of filler text that takes up some room.\n\n'.repeat(12)

    /** Applies each edit as its own transaction and compares with a fresh parse after every one. */
    function typeAndCompare(start: string, edits: { at: 'end' | number; insert: string }[]) {
      let state = EditorState.create({ doc: start, extensions: [markdownSupport()] })
      ensureSyntaxTree(state, state.doc.length, 5000)
      for (const [i, edit] of edits.entries()) {
        const at = edit.at === 'end' ? state.doc.length : edit.at
        state = state.update({ changes: { from: at, insert: edit.insert } }).state
        const fresh = EditorState.create({
          doc: state.doc.toString(),
          extensions: [markdownSupport()],
        })
        expect(
          shape(nodesOf(state)),
          `edit ${i} on ${JSON.stringify(state.doc.toString().slice(-40))}`,
        ).toBe(shape(nodesOf(fresh)))
      }
      return state
    }

    it('after a blank line', () => {
      const state = typeAndCompare(`${padding}$$\nx\n\n`, [{ at: 'end', insert: '$$\n' }])
      expect(named(nodesOf(state), 'MathBlock')).toHaveLength(1)
    })

    it('after lines that would start a list', () => {
      const state = typeAndCompare(`${padding}$$\n\\begin{aligned}\na\n- b\n`, [
        { at: 'end', insert: '$$\n' },
      ])
      expect(named(nodesOf(state), 'MathBlock')).toHaveLength(1)
    })

    it('one keystroke at a time', () => {
      const keys = ['x', '\n', '- b', '\n', '$', '$'].map((insert) => ({
        at: 'end' as const,
        insert,
      }))
      const state = typeAndCompare(`${padding}$$\n`, keys)
      expect(named(nodesOf(state), 'MathBlock')).toHaveLength(1)
    })

    it('when the opening line is typed last', () => {
      const state = typeAndCompare(`${padding}x\n$$\n\ntail\n`, [
        { at: padding.length, insert: '$$\n' },
      ])
      expect(named(nodesOf(state), 'MathBlock')).toHaveLength(1)
    })
  })

  it('reparses after random edits to the tree a fresh parse gives', () => {
    const next = rng(2026)
    const alphabet = [
      '$$\n',
      '$$\n',
      'x',
      ' ',
      '\n',
      '\n\n',
      '- b\n',
      '> ',
      '$',
      '```math\n',
      '```\n',
      'text ',
    ]
    const filler = 'A paragraph of filler text that takes up some room.\n\n'
    for (let round = 0; round < 200; round++) {
      let state = EditorState.create({
        doc:
          filler.repeat(4) +
          randomDoc(next, alphabet, 12) +
          filler.repeat(4) +
          randomDoc(next, alphabet, 8),
        extensions: [markdownSupport()],
      })
      ensureSyntaxTree(state, state.doc.length, 5000)
      for (let step = 0; step < 8; step++) {
        const tail = filler.length * 6
        const at = tail + Math.floor(next() * (state.doc.length - tail + 1))
        const to = Math.min(state.doc.length, at + (next() < 0.3 ? Math.floor(next() * 6) : 0))
        const insert = next() < 0.8 ? randomDoc(next, alphabet, 1 + Math.floor(next() * 2)) : ''
        state = state.update({ changes: { from: at, to, insert } }).state
        const fresh = EditorState.create({
          doc: state.doc.toString(),
          extensions: [markdownSupport()],
        })
        expect(
          shape(nodesOf(state)),
          'round ' + round + ' step ' + step + ': ' + JSON.stringify(state.doc.toString()),
        ).toBe(shape(nodesOf(fresh)))
      }
    }
  })

  it('reparses after an edit to the tree a fresh parse gives, with a closing line added or removed', () => {
    const padding = 'A paragraph of filler text that takes up some room.\n\n'.repeat(12)
    const doc = `${padding}$$\nx^2\n$$\n\n${padding}Tail $y$.\n`
    const base = EditorState.create({ doc, extensions: [markdownSupport()] })
    ensureSyntaxTree(base, base.doc.length, 5000)
    const closing = doc.indexOf('$$\n\n')
    for (const change of [
      { from: closing, to: closing + 3 }, // remove the closing line's dollars
      { from: closing, insert: 'y\n' }, // add a line before it
      { from: 0, insert: '$$\n' }, // a new opening far above
      { from: doc.length - 3, insert: '$' }, // a stray dollar in the tail
    ]) {
      const edited = base.update({ changes: change }).state
      const fresh = EditorState.create({
        doc: edited.doc.toString(),
        extensions: [markdownSupport()],
      })
      expect(shape(nodesOf(edited)), JSON.stringify(change)).toBe(shape(nodesOf(fresh)))
    }
  })
})
