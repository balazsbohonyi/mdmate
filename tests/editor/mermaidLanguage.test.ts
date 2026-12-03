// @vitest-environment jsdom
/**
 * Colours for Mermaid source (ISC-993): what the tokenizer in `src/editor/mermaidLanguage.ts`
 * tags in a source of each diagram type, that the tags are the ones `highlight.ts` colours, that a
 * fence named `mermaid` loads it lazily, and that no text, however odd, can stall it.
 * The look in the four themes is checked in the real window.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { codeLanguage, languageName } from '@/editor/codeLanguages'
import { createState, createView } from '@/editor/create'
import { tokenHighlight } from '@/editor/highlight'
import { mermaidSupport } from '@/editor/mermaidLanguage'

vi.setConfig({ testTimeout: 30_000 })

/** One class name per tag, so two tags that share a colour are still told apart. */
const named = tagHighlighter([
  { tag: t.typeName, class: 'type' },
  { tag: t.keyword, class: 'keyword' },
  { tag: t.comment, class: 'comment' },
  { tag: t.processingInstruction, class: 'directive' },
  { tag: t.operator, class: 'arrow' },
  { tag: t.string, class: 'string' },
  { tag: t.number, class: 'number' },
  { tag: t.atom, class: 'atom' },
  { tag: t.bracket, class: 'bracket' },
  { tag: t.punctuation, class: 'punct' },
])

type Piece = readonly [text: string, kind: string]

/** The coloured pieces of a source, in order; what is not listed is plain. */
function pieces(doc: string): Piece[] {
  const state = EditorState.create({ doc, extensions: [mermaidSupport] })
  const tree = ensureSyntaxTree(state, doc.length, 5000)
  if (tree === null) throw new Error('the parse did not finish')
  const found: Piece[] = []
  highlightTree(tree, named, (from, to, kind) => {
    found.push([doc.slice(from, to), kind])
  })
  return found
}

/** Expects each of `wanted` to be among the pieces, as that text with that kind. */
function expectPieces(doc: string, wanted: readonly Piece[]): void {
  const found = pieces(doc)
  for (const [text, kind] of wanted) {
    expect(found, `${text} as ${kind}`).toContainEqual([text, kind])
  }
}

/** Expects `text` to carry no colour at all. */
function expectPlain(doc: string, text: string): void {
  expect(
    pieces(doc).filter(([piece]) => piece === text),
    text,
  ).toEqual([])
}

describe('a flowchart', () => {
  const doc = [
    '%% the first comment',
    'flowchart LR',
    '  A[Start] -->|yes| B{Valid?}',
    '  B -.-> C((Done))',
    '  C ==> D[/Slanted/]',
    '  subgraph one',
    '    E --- F',
    '  end',
    '',
  ].join('\n')

  it('colours the type, the direction, the comment and the keywords', () => {
    expectPieces(doc, [
      ['%% the first comment', 'comment'],
      ['flowchart', 'type'],
      ['LR', 'atom'],
      ['subgraph', 'keyword'],
      ['end', 'keyword'],
    ])
  })

  it('colours arrows and links of every shape', () => {
    expectPieces(doc, [
      ['-->', 'arrow'],
      ['-.->', 'arrow'],
      ['==>', 'arrow'],
      ['---', 'arrow'],
    ])
    const more = 'flowchart TD\n  A <--> B\n  A ~~~ B\n  A --o B\n  A --x B\n  A ---> B\n'
    const kinds = pieces(more).filter(([, kind]) => kind === 'arrow')
    expect(kinds.map(([text]) => text)).toEqual(['<-->', '~~~', '--o', '--x', '--->'])
  })

  it('colours the text of labels, and the brackets and the bars round them', () => {
    expectPieces(doc, [
      ['[', 'bracket'],
      ['Start', 'string'],
      [']', 'bracket'],
      ['{', 'bracket'],
      ['Valid?', 'string'],
      ['}', 'bracket'],
      ['((', 'bracket'],
      ['Done', 'string'],
      ['))', 'bracket'],
      ['[/', 'bracket'],
      ['Slanted', 'string'],
      ['/]', 'bracket'],
      ['|', 'punct'],
      ['yes', 'string'],
    ])
  })

  it('leaves the names of nodes plain', () => {
    for (const name of ['A', 'B', 'C', 'D', 'E', 'F', 'one']) expectPlain(doc, name)
  })

  it('takes a quoted label whole, even with a bracket in it, and one that runs over lines', () => {
    expectPieces('flowchart LR\n  A["a ] b (c) end"] --> B\n', [
      ['[', 'bracket'],
      ['"a ] b (c) end"', 'string'],
      [']', 'bracket'],
    ])
    const split = pieces('flowchart LR\n  A["one\ntwo end\nthree"] --> B\n')
    expect(split).toContainEqual(['"one', 'string'])
    expect(split).toContainEqual(['two end', 'string'])
    expect(split).toContainEqual(['three"', 'string'])
    expect(split.filter(([text]) => text === 'end')).toEqual([])
  })

  it('colours the words of an old-style graph and its directions the same way', () => {
    expectPieces('graph TB\n  A --> B\n', [
      ['graph', 'type'],
      ['TB', 'atom'],
      ['-->', 'arrow'],
    ])
  })
})

describe('a sequence diagram', () => {
  const doc = [
    'sequenceDiagram',
    '  autonumber',
    '  participant U as User',
    '  U->>E: types the end of a fence',
    '  E-->>U: draws',
    '  U-xE: lost',
    '  Note right of E: remembers it',
    '  loop Every minute',
    '    E->>E: check',
    '  end',
    '',
  ].join('\n')

  it('colours the type, the keywords and the arrows', () => {
    expectPieces(doc, [
      ['sequenceDiagram', 'type'],
      ['autonumber', 'keyword'],
      ['participant', 'keyword'],
      ['as', 'keyword'],
      ['->>', 'arrow'],
      ['-->>', 'arrow'],
      ['-x', 'arrow'],
      ['Note', 'keyword'],
      ['right', 'keyword'],
      ['of', 'keyword'],
      ['loop', 'keyword'],
      ['end', 'keyword'],
    ])
  })

  it('takes the text after a colon, and after `as`, as one string, keywords and all', () => {
    expectPieces(doc, [
      ['User', 'string'],
      ['types the end of a fence', 'string'],
      ['draws', 'string'],
      ['remembers it', 'string'],
      ['Every minute', 'string'],
    ])
    expect(pieces(doc).filter(([text]) => text === 'end')).toHaveLength(1)
  })
})

describe('a class diagram', () => {
  const doc = [
    'classDiagram',
    '  class Animal {',
    '    +int age',
    '    +eat()',
    '  }',
    '  Animal <|-- Dog',
    '  Dog *-- Leg',
    '  Dog ..> Food',
    '  Cat ..|> Pet',
    '  Animal : +name',
    '',
  ].join('\n')

  it('colours the type, `class`, and the links between classes', () => {
    expectPieces(doc, [
      ['classDiagram', 'type'],
      ['class', 'keyword'],
      ['<|--', 'arrow'],
      ['*--', 'arrow'],
      ['..>', 'arrow'],
      ['..|>', 'arrow'],
    ])
  })

  it('takes a member after a colon as text', () => {
    expectPieces(doc, [['+name', 'string']])
  })
})

describe('a state diagram', () => {
  const doc = [
    'stateDiagram-v2',
    '  [*] --> Idle',
    '  Idle --> Editing: focus',
    '  state Busy {',
    '    direction LR',
    '  }',
    '  Editing --> [*]',
    '',
  ].join('\n')

  it('reads the version suffix as part of the type, and colours the start and end marks', () => {
    expectPieces(doc, [
      ['stateDiagram-v2', 'type'],
      ['[*]', 'atom'],
      ['-->', 'arrow'],
      ['state', 'keyword'],
      ['direction', 'keyword'],
      ['LR', 'atom'],
      ['focus', 'string'],
    ])
    expect(pieces(doc).filter(([text]) => text === '[*]')).toHaveLength(2)
  })
})

describe('an entity relationship diagram', () => {
  it('colours relations of every cardinality', () => {
    const doc = [
      'erDiagram',
      '  NOTE ||--o{ TAG : has',
      '  A }o--|| B : of',
      '  C |o..o| D : maybe',
      '  E }|--|{ F : many',
      '',
    ].join('\n')
    const arrows = pieces(doc)
      .filter(([, kind]) => kind === 'arrow')
      .map(([text]) => text)
    expect(arrows).toEqual(['||--o{', '}o--||', '|o..o|', '}|--|{'])
    expectPieces(doc, [
      ['erDiagram', 'type'],
      ['has', 'string'],
      ['maybe', 'string'],
    ])
  })
})

describe('a gantt chart, a pie chart, a journey and a mind map', () => {
  it('colours the keywords, the texts and the dates of a gantt chart', () => {
    const doc = [
      'gantt',
      '  title Phase 9.2',
      '  dateFormat YYYY-MM-DD',
      '  section Math',
      '  Parser :done, a1, 2026-12-02, 1d',
      '  Widget :active, a2, after a1, 2w',
      '',
    ].join('\n')
    expectPieces(doc, [
      ['gantt', 'type'],
      ['title', 'keyword'],
      ['Phase 9.2', 'string'],
      ['dateFormat', 'keyword'],
      ['YYYY-MM-DD', 'string'],
      ['section', 'keyword'],
      ['Math', 'string'],
      ['done', 'keyword'],
      ['active', 'keyword'],
      ['after', 'keyword'],
      ['2026-12-02', 'number'],
      ['1d', 'number'],
      ['2w', 'number'],
    ])
  })

  it('colours the title, the quoted names and the values of a pie chart', () => {
    expectPieces('pie showData\n  title Bundle\n  "Entry" : 62\n  "Math" : 12.5\n', [
      ['pie', 'type'],
      ['showData', 'keyword'],
      ['title', 'keyword'],
      ['Bundle', 'string'],
      ['"Entry"', 'string'],
      ['62', 'number'],
      ['12.5', 'number'],
    ])
  })

  it('colours the sections of a journey', () => {
    expectPieces('journey\n  title My day\n  section Work\n    Code: 5: Me\n', [
      ['journey', 'type'],
      ['section', 'keyword'],
      ['Work', 'string'],
      ['5', 'number'],
    ])
  })

  it('colours the root and the labels of a mind map', () => {
    expectPieces('mindmap\n  root((mdmate))\n    Editor\n', [
      ['mindmap', 'type'],
      ['root', 'keyword'],
      ['((', 'bracket'],
      ['mdmate', 'string'],
      ['))', 'bracket'],
    ])
  })

  it('colours the commands of a git graph', () => {
    expectPieces('gitGraph\n  commit id: "first"\n  branch dev\n  checkout dev\n  merge main\n', [
      ['gitGraph', 'type'],
      ['commit', 'keyword'],
      ['branch', 'keyword'],
      ['checkout', 'keyword'],
      ['merge', 'keyword'],
      ['"first"', 'string'],
    ])
  })

  it('colours the axes of a chart', () => {
    expectPieces('xychart-beta\n  title "Sales"\n  x-axis [jan, feb]\n  bar [5, 8]\n', [
      ['xychart-beta', 'type'],
      ['title', 'keyword'],
      ['x-axis', 'keyword'],
      ['bar', 'keyword'],
      ['5', 'number'],
    ])
  })
})

describe('directives, front matter and comments', () => {
  it('colours a directive as one piece, on one line or over several', () => {
    expectPieces('%%{init: {"theme": "dark"}}%%\nflowchart LR\n  A --> B\n', [
      ['%%{init: {"theme": "dark"}}%%', 'directive'],
      ['flowchart', 'type'],
    ])
    const doc = '%%{\n  init: {\n    "theme": "dark"\n  }\n}%%\nflowchart LR\n  A --> B\n'
    const found = pieces(doc)
    expect(
      found
        .filter(([, kind]) => kind === 'directive')
        .map(([text]) => text)
        .join(''),
    ).toBe('%%{\n  init: {\n    "theme": "dark"\n  }\n}%%'.replaceAll('\n', ''))
    expect(found).toContainEqual(['flowchart', 'type'])
    expect(found).toContainEqual(['-->', 'arrow'])
  })

  it('colours the front matter, then finds the type after it', () => {
    expectPieces('---\ntitle: My chart\n---\nflowchart LR\n  A --> B\n', [
      ['---', 'directive'],
      ['title: My chart', 'directive'],
      ['flowchart', 'type'],
      ['-->', 'arrow'],
    ])
  })

  it('colours a comment on its own line and after other text, to the end of the line', () => {
    expectPieces('flowchart LR\n  %% a note\n  A --> B %% trailing\n', [
      ['%% a note', 'comment'],
      ['%% trailing', 'comment'],
    ])
  })

  it('finds the type after comments and blank lines', () => {
    expectPieces('%% one\n\n%% two\n\nsequenceDiagram\n  A->>B: hi\n', [
      ['sequenceDiagram', 'type'],
      ['->>', 'arrow'],
    ])
  })
})

describe('text that is not a diagram', () => {
  it('colours no type for a word that is not one, and the arrows and keywords after it', () => {
    const doc = 'notadiagram\n  A --> B\n  subgraph x\n  end\n'
    const found = pieces(doc)
    expect(found.filter(([, kind]) => kind === 'type')).toEqual([])
    expect(found).toContainEqual(['-->', 'arrow'])
    expect(found).toContainEqual(['subgraph', 'keyword'])
  })

  it('does not take a node called like a keyword of another diagram for one', () => {
    // `participant` is a sequence keyword; in a flowchart it is a name.
    expectPlain('flowchart LR\n  participant --> loop\n', 'participant')
    expectPlain('flowchart LR\n  participant --> loop\n', 'loop')
  })

  it('parses a line of fifty thousand characters at once', () => {
    const doc = 'flowchart LR\n' + 'A '.repeat(25_000) + '\n'
    const state = EditorState.create({ doc, extensions: [mermaidSupport] })
    const tree = ensureSyntaxTree(state, state.doc.length, 2000)
    expect(tree?.length).toBe(state.doc.length)
  })

  it('never stalls, whatever it is given, and leaves the text as it is', () => {
    let seed = 20261203
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 2 ** 32
    }
    const parts = [
      '-->',
      '---',
      '-.->',
      '==>',
      '->>',
      '--x',
      '<|--',
      '||--o{',
      '..|>',
      '%%',
      '%%{',
      '}%%',
      '"',
      '[',
      ']',
      '(',
      ')',
      '{',
      '}',
      '((',
      '))',
      '|',
      ':',
      ';',
      ',',
      '\n',
      '\n',
      ' ',
      '  ',
      'flowchart',
      'sequenceDiagram',
      'end',
      'title',
      'as',
      'LR',
      '[*]',
      '2026-12-02',
      '12',
      '1d',
      'node',
      '---',
      '\t',
      '\r\n',
      'é',
      '\u{1f600}',
      '\\',
      '/',
      '<',
      '>',
    ]
    for (let round = 0; round < 400; round++) {
      let doc = ''
      const count = 1 + Math.floor(next() * 60)
      for (let i = 0; i < count; i++) doc += parts[Math.floor(next() * parts.length)] ?? ''
      const state = EditorState.create({ doc, extensions: [mermaidSupport] })
      // The state reads a CRLF as one line break, so its text is the string with those folded.
      const tree = ensureSyntaxTree(state, state.doc.length, 5000)
      expect(tree, JSON.stringify(doc)).not.toBeNull()
      expect(tree?.length, JSON.stringify(doc)).toBe(state.doc.length)
      expect(state.doc.toString()).toBe(doc.replaceAll('\r\n', '\n'))
    }
  })
})

describe('the colours are the theme’s', () => {
  it('uses only tags the highlight style colours', () => {
    for (const tag of [
      t.typeName,
      t.keyword,
      t.comment,
      t.processingInstruction,
      t.operator,
      t.string,
      t.number,
      t.atom,
      t.bracket,
      t.punctuation,
    ]) {
      expect(tokenHighlight.style([tag]), String(tag)).not.toBeNull()
    }
  })

  it('gives the type, the keywords, the strings, the arrows and the comments different colours', () => {
    const classes = [t.typeName, t.keyword, t.string, t.operator, t.comment, t.number].map((tag) =>
      tokenHighlight.style([tag]),
    )
    expect(new Set(classes).size).toBe(classes.length)
  })
})

describe('a fence named mermaid', () => {
  const views: EditorView[] = []
  afterEach(() => {
    for (const view of views.splice(0)) view.destroy()
    document.body.replaceChildren()
  })

  function mount(doc: string): EditorView {
    const parent = document.createElement('div')
    document.body.append(parent)
    // Diagrams are drawn in the preview; a quote keeps the fence as code, so its source is what shows.
    const view = createView(parent, createState(doc, [], { preview: true }))
    views.push(view)
    return view
  }

  /** The kind each coloured piece of the page's own parse has. */
  function colours(view: EditorView): Map<string, string> {
    const doc = view.state.doc.toString()
    const found = new Map<string, string>()
    highlightTree(syntaxTree(view.state), named, (from, to, kind) => {
      found.set(doc.slice(from, to), kind)
    })
    return found
  }

  it('asks for no colours until a fence names it, then loads them and names the language', async () => {
    const description = codeLanguage('mermaid')
    expect(description?.support).toBeUndefined()
    expect(languageName('mermaid')).toBeNull()
    const view = mount('> ```mermaid\n> flowchart LR\n>   A[Start] --> B\n> ```\n')
    await vi.waitFor(() => expect(colours(view).get('flowchart')).toBe('type'), { timeout: 15_000 })
    expect(colours(view).get('-->')).toBe('arrow')
    expect(colours(view).get('Start')).toBe('string')
    expect(languageName('mermaid')).toBe('Mermaid')
  })

  it('colours a fence written in capitals, and leaves the word mmd alone', async () => {
    expect(codeLanguage('mmd')?.support).toBeUndefined()
    const view = mount('> ```MERMAID\n> sequenceDiagram\n>   A->>B: hi\n> ```\n')
    await vi.waitFor(() => expect(colours(view).get('sequenceDiagram')).toBe('type'), {
      timeout: 15_000,
    })
    expect(colours(view).get('->>')).toBe('arrow')
  })

  it('is loaded by a dynamic import only, so a document with no such fence never pays for it', () => {
    const source = readFileSync(join(process.cwd(), 'src', 'editor', 'codeLanguages.ts'), 'utf8')
    expect(source).toContain("import('./mermaidLanguage')")
    expect(source).not.toMatch(/from ['"]\.\/mermaidLanguage['"]/)
  })
})
