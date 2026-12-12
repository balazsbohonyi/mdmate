# Math and diagrams

Every form the editor draws, in one note. Put the caret in a formula to see its source; move it away to see the drawing.

## Inline math

Euler's identity, $e^{i\pi} + 1 = 0$, sits in a sentence. So does $\sum_{k=1}^{n} k = \frac{n(n+1)}{2}$, and a fraction like $\frac{a}{b}$ keeps the line readable.

Dollars that are not math: it costs $5 and then $10, and a lone \$ stays as typed. Code like `$x$` is code. Underscores and stars are not emphasis inside math: $a_i + b_j + c_k$ and $x*y*z$.

A heading can hold math too, as can *emphasis with $\alpha$ inside* and a [link to $\beta$](https://example.com).

## Display math

One line:

$$\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}$$

Over lines:

$$
\begin{aligned}
\nabla \cdot \mathbf{E} &= \frac{\rho}{\varepsilon_0} \\
\nabla \times \mathbf{B} &= \mu_0 \mathbf{J} + \mu_0 \varepsilon_0 \frac{\partial \mathbf{E}}{\partial t}
\end{aligned}
$$

As a fence:

```math
f(x) = \begin{cases} x^2 & x \ge 0 \\ -x & x < 0 \end{cases}
```

## Math in a list and a quote

- A list item with a formula, $E = mc^2$.
- An item with a block:

  $$
  \lim_{n \to \infty} \left(1 + \frac{1}{n}\right)^n = e
  $$

- The last item.

> A quote with $x^2 + y^2 = r^2$ inside.
>
> $$
> \oint_C \mathbf{F} \cdot d\mathbf{r} = \iint_S (\nabla \times \mathbf{F}) \cdot d\mathbf{S}
> $$

## Math in a table

| Name | Formula | Note |
| ---- | :-----: | ---- |
| Area | $\pi r^2$ | circle |
| Slope | $\frac{\Delta y}{\Delta x}$ | line |
| Sum | $\sum_i x_i$ | a, b \| c |

## What cannot be drawn

An unknown command shows its source with the reason on hover: $\nosuchcommand{x}$ and an unclosed brace $\frac{1$ stay as typed in the error colour.

Links and images cannot come from math: $\href{https://example.com}{click}$ is text.

## Diagrams

A flowchart, with colours the author chose:

```mermaid
flowchart TD
  A[Start] --> B{Is it valid?}
  B -->|yes| C[Render]
  B -->|no| D[Show error]
  C --> E((Done))
  D --> E
  classDef good fill:#2d7a3a,stroke:#1b4d24,color:#fff
  classDef bad fill:#c62828,stroke:#7f1d1d,color:#fff
  class C good
  class D bad
```

A sequence diagram:

```mermaid
sequenceDiagram
  participant U as User
  participant E as Editor
  U->>E: types a fence
  E-->>U: draws the diagram
```

A class diagram, a state diagram and an ER diagram:

```mermaid
classDiagram
  class Document {
    +string text
    +save()
  }
  Document <|-- Tab
  Tab <|-- Editor
```

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Editing: focus
  Editing --> Saved: save
  Saved --> [*]
```

```mermaid
erDiagram
  NOTE ||--o{ TAG : has
  NOTE {
    string path
    string title
  }
```

A gantt chart, a pie chart and a mind map:

```mermaid
gantt
  title Phase 9.2
  dateFormat YYYY-MM-DD
  section Math
  Parser :done, a1, 2026-12-02, 1d
  Widget :done, a2, after a1, 1d
  section Diagrams
  Renderer :active, b1, after a2, 3d
```

```mermaid
pie title Bundle
  "Entry" : 62
  "Math" : 12
  "Diagrams" : 26
```

```mermaid
mindmap
  root((mdmate))
    Editor
      Live preview
      Minimap
    Tabs
```

In a list item:

- A diagram under an item:

  ```mermaid
  flowchart LR
    X[Item] --> Y[Diagram]
  ```

- The last item.

In a quote it stays code:

> ```mermaid
> flowchart LR
>   A --> B
> ```

An invalid diagram shows the reason above its source, and a type that cannot be drawn says so:

```mermaid
flowchart LR
  A --> -->
```

```mermaid
notadiagramtype
  A --> B
```
