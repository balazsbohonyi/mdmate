/**
 * Colours for the source of a Mermaid diagram (P9.2-T7). `@codemirror/language-data` has no
 * Mermaid, so this is a small stream tokenizer of our own. It colours what makes a diagram read:
 * the diagram type on the first line, `%%` comments and `%%{…}%%` directives, arrows and links,
 * the text of bracketed labels and of quoted strings, numbers and dates, and the keywords of each
 * kind of diagram. The tags it gives are the ones the other languages use, so `highlight.ts` colours
 * them with the same `--syntax-*` tokens in every theme.
 *
 * It is not a parser. A line it does not follow leaves the words plain, and nothing here can fail
 * a document: every call consumes at least one character.
 *
 * `codeLanguages.ts` loads this module the first time a fence names `mermaid`.
 */
import { LanguageSupport, StreamLanguage, type StringStream } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'

/** The first word of a diagram: what kind it is. */
const DIAGRAM_TYPES = new Set([
  'flowchart',
  'flowchart-elk',
  'graph',
  'sequenceDiagram',
  'classDiagram',
  'classDiagram-v2',
  'stateDiagram',
  'stateDiagram-v2',
  'erDiagram',
  'journey',
  'gantt',
  'pie',
  'quadrantChart',
  'requirementDiagram',
  'gitGraph',
  'mindmap',
  'timeline',
  'sankey-beta',
  'sankey',
  'xychart-beta',
  'xychart',
  'block-beta',
  'block',
  'packet-beta',
  'packet',
  'architecture-beta',
  'architecture',
  'kanban',
  'radar-beta',
  'treemap-beta',
  'C4Context',
  'C4Container',
  'C4Component',
  'C4Dynamic',
  'C4Deployment',
  'zenuml',
])

const FLOW = [
  'subgraph',
  'end',
  'direction',
  'class',
  'classDef',
  'style',
  'linkStyle',
  'click',
  'interpolate',
  'call',
  'href',
  'default',
]
const SEQUENCE = [
  'Note',
  'participant',
  'actor',
  'as',
  'activate',
  'deactivate',
  'note',
  'over',
  'of',
  'left',
  'right',
  'loop',
  'alt',
  'else',
  'opt',
  'par',
  'and',
  'critical',
  'option',
  'break',
  'rect',
  'box',
  'end',
  'autonumber',
  'create',
  'destroy',
  'title',
  'link',
  'links',
]
const CLASS = [
  'Note',
  'class',
  'namespace',
  'note',
  'direction',
  'link',
  'callback',
  'click',
  'style',
  'classDef',
  'cssClass',
  'interface',
  'enum',
  'abstract',
  'static',
  'for',
  'title',
]
const STATE = [
  'Note',
  'state',
  'as',
  'note',
  'of',
  'left',
  'right',
  'end',
  'direction',
  'fork',
  'join',
  'choice',
  'class',
  'classDef',
  'style',
  'title',
]
const GANTT = [
  'title',
  'dateFormat',
  'axisFormat',
  'tickInterval',
  'excludes',
  'includes',
  'todayMarker',
  'weekday',
  'weekend',
  'section',
  'done',
  'active',
  'crit',
  'milestone',
  'after',
  'until',
  'click',
]
const GIT = [
  'commit',
  'branch',
  'checkout',
  'switch',
  'merge',
  'cherry-pick',
  'tag',
  'reset',
  'id',
  'type',
  'msg',
  'order',
]

/** The keywords of each diagram type; a type not listed (or a missing one) takes the flowchart's. */
const KEYWORDS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  (
    [
      ['flowchart', FLOW],
      ['flowchart-elk', FLOW],
      ['graph', FLOW],
      ['sequenceDiagram', SEQUENCE],
      ['classDiagram', CLASS],
      ['classDiagram-v2', CLASS],
      ['stateDiagram', STATE],
      ['stateDiagram-v2', STATE],
      ['erDiagram', ['title', 'direction', 'style', 'classDef', 'class']],
      ['gantt', GANTT],
      ['pie', ['title', 'showData']],
      ['journey', ['title', 'section']],
      ['timeline', ['title', 'section']],
      ['mindmap', ['root']],
      ['gitGraph', GIT],
      [
        'quadrantChart',
        ['title', 'x-axis', 'y-axis', 'quadrant-1', 'quadrant-2', 'quadrant-3', 'quadrant-4'],
      ],
      ['xychart-beta', ['title', 'x-axis', 'y-axis', 'line', 'bar']],
      ['xychart', ['title', 'x-axis', 'y-axis', 'line', 'bar']],
    ] as const
  ).map(([type, words]) => [type, new Set<string>(words)]),
)
const FALLBACK_KEYWORDS: ReadonlySet<string> = new Set(FLOW)

/** Words after which the rest of the line is free text, such as a title. */
const TEXT_KEYWORDS = new Set([
  'loop',
  'alt',
  'else',
  'opt',
  'par',
  'and',
  'critical',
  'option',
  'break',
  'rect',
  'box',
  'title',
  'accTitle',
  'accDescr',
  'section',
  'as',
  'dateFormat',
  'axisFormat',
  'tickInterval',
  'excludes',
  'includes',
  'todayMarker',
  'msg',
])

/** The diagrams whose `: text` is the label of a message, a transition or a relation. */
const COLON_TEXT = new Set([
  'sequenceDiagram',
  'stateDiagram',
  'stateDiagram-v2',
  'classDiagram',
  'classDiagram-v2',
  'erDiagram',
])

const DIRECTIONS = new Set(['TB', 'TD', 'BT', 'RL', 'LR'])

/** The opening of a bracketed label and what closes it, longest openings first. */
const BRACKETS: readonly (readonly [string, string])[] = [
  ['((', '))'],
  ['[[', ']]'],
  ['[(', ')]'],
  ['([', '])'],
  ['{{', '}}'],
  ['[/', '/]'],
  ['[\\', '\\]'],
  ['[', ']'],
  ['(', ')'],
  ['{', '}'],
]

/**
 * Arrows and links of every diagram: flowchart (`-->`, `---`, `-.->`, `==>`, `~~~`, `--o`), sequence
 * (`->>`, `-->>`, `-x`, `--)`), class (`<|--`, `*--`, `..>`, `..|>`) and entity relations (`||--o{`).
 */
const ARROW = new RegExp(
  '^(?:' +
    [
      // Entity cardinalities on both sides of a line.
      String.raw`(?:\|\||\|o|o\||\}\||\}o|\|\{|o\{)(?:--|\.\.)(?:\|\||\|o|o\||\}\||\}o|\|\{|o\{)`,
      // Sequence arrows.
      String.raw`--?(?:>>|[>x)])`,
      // Flowchart, state and class links, with an optional head at either end.
      String.raw`(?:<\|?|\*|<)?(?:-\.+-|--+|==+|\.\.+|~~~+)(?:\|?>|[ox*])?`,
    ].join('|') +
    ')',
)

/** The diagrams whose brackets hold data (a list of numbers, a message) and not the label of a node. */
const NO_LABELS = new Set([
  'sequenceDiagram',
  'gantt',
  'pie',
  'journey',
  'timeline',
  'gitGraph',
  'xychart-beta',
  'xychart',
  'quadrantChart',
  'sankey-beta',
  'sankey',
  'packet-beta',
  'packet',
  'radar-beta',
  'treemap-beta',
])
const LABELLED = (diagram: string): boolean => !NO_LABELS.has(diagram)

/** What the tokenizer remembers between tokens and lines. */
interface State {
  /** The diagram type is still to come: no word has been read, only comments and blanks. */
  first: boolean
  /** The diagram type once read, or '' while none is. */
  diagram: string
  /** Inside a `%%{ … }%%` directive that has not ended. */
  directive: boolean
  /** Inside the front matter at the top (`---` … `---`). */
  front: boolean
  /** Inside a bracketed label or an edge label: what ends it, or '' for none. */
  label: string
  /** Inside a quoted string that began on an earlier line. */
  quote: boolean
  /** The last token was an arrow, so a `|` now opens an edge label. */
  afterArrow: boolean
  /** The rest of the line is free text. */
  text: boolean
}

/** Eats up to and including the next `"`, or to the end of the line; returns whether it closed. */
function eatQuoted(stream: StringStream): boolean {
  while (!stream.eol()) {
    if (stream.next() === '"') return true
  }
  return false
}

function token(stream: StringStream, state: State): string | null {
  if (stream.sol()) {
    state.label = ''
    state.afterArrow = false
    state.text = false
  }
  if (state.directive) {
    if (!stream.skipTo('}%%')) {
      stream.skipToEnd()
      return 'directive'
    }
    stream.match('}%%')
    state.directive = false
    return 'directive'
  }
  if (state.front) {
    if (stream.sol() && stream.match(/^---\s*$/)) {
      state.front = false
      return 'directive'
    }
    stream.skipToEnd()
    return 'directive'
  }
  if (state.quote) {
    state.quote = !eatQuoted(stream)
    return 'string'
  }
  if (stream.eatSpace()) return null

  if (stream.match('%%{')) {
    state.directive = true
    return token(stream, state) ?? 'directive'
  }
  if (stream.match('%%')) {
    stream.skipToEnd()
    return 'comment'
  }
  if (state.first && stream.sol() && stream.match(/^---\s*$/)) {
    state.front = true
    return 'directive'
  }

  const afterArrow = state.afterArrow
  state.afterArrow = false

  if (state.text) {
    if (stream.eat(':')) return 'punctuation'
    stream.skipToEnd()
    return 'string'
  }
  if (stream.peek() === '"') {
    stream.next()
    state.quote = !eatQuoted(stream)
    return 'string'
  }
  if (state.label !== '') {
    if (stream.match(state.label)) {
      state.label = ''
      return 'bracket'
    }
    while (!stream.eol() && !stream.match(state.label, false) && stream.peek() !== '"')
      stream.next()
    return 'label'
  }
  if (afterArrow && stream.eat('|')) {
    state.label = '|'
    return 'punctuation'
  }

  const arrow = stream.match(ARROW)
  if (arrow !== null) {
    state.afterArrow = true
    return 'arrow'
  }
  if (stream.match('[*]')) return 'atom'
  if (LABELLED(state.diagram)) {
    for (const [open, close] of BRACKETS) {
      if (!stream.match(open)) continue
      state.label = close
      return 'bracket'
    }
  }
  if (stream.match(/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?/)) return 'number'
  if (stream.match(/^\d+(?:\.\d+)?[a-zA-Z]{0,2}(?![\w-])/)) return 'number'
  if (stream.eat(':')) {
    if (COLON_TEXT.has(state.diagram)) state.text = true
    return 'punctuation'
  }
  if (stream.eat(/[;,&]/)) return 'punctuation'
  if (stream.eat(/[()[\]{}]/)) return 'bracket'

  if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/) !== null) {
    const keywords = KEYWORDS.get(state.diagram) ?? FALLBACK_KEYWORDS
    // A hyphen joins words only in a name Mermaid knows (`stateDiagram-v2`, `x-axis`): `A-xB` is a link.
    const joined = /^(?:-[A-Za-z0-9_]+)+/.exec(stream.string.slice(stream.pos))
    if (joined !== null) {
      const whole = stream.current() + joined[0]
      if (state.first ? DIAGRAM_TYPES.has(whole) : keywords.has(whole))
        stream.pos += joined[0].length
    }
    const text = stream.current()
    if (state.first) {
      state.first = false
      if (DIAGRAM_TYPES.has(text)) {
        state.diagram = text
        return 'diagramType'
      }
      return null
    }
    if (DIRECTIONS.has(text)) return 'atom'
    if (keywords.has(text)) {
      if (TEXT_KEYWORDS.has(text)) state.text = true
      return 'keyword'
    }
    return null
  }
  stream.next()
  if (state.first) state.first = false
  return null
}

const language = StreamLanguage.define<State>({
  name: 'mermaid',
  startState: () => ({
    first: true,
    diagram: '',
    directive: false,
    front: false,
    label: '',
    quote: false,
    afterArrow: false,
    text: false,
  }),
  copyState: (state) => ({ ...state }),
  token,
  blankLine(state) {
    state.label = ''
    state.text = false
    state.afterArrow = false
  },
  languageData: { commentTokens: { line: '%%' } },
  tokenTable: {
    diagramType: t.typeName,
    directive: t.processingInstruction,
    arrow: t.operator,
    label: t.string,
    atom: t.atom,
  },
})

/** The language of a `mermaid` fence. */
export const mermaidSupport = new LanguageSupport(language)
