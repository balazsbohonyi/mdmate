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

(Added in Phase 9.2, T5 onward.)
