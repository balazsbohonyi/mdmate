<div align="center">
   <img src="./docs/images/logo.png" alt="Gallery logo" width="64" height="64">
   <h1>HTML gallery</h1>
   <p>A header like a README's: a centred <b>logo</b>, a heading and a line with a <a href="https://example.com/docs">link</a>.</p>
</div>

This note is for looking at in the real window. Each section below says what to expect. The logo above has no file, so it shows its alt text in a box.

## Inline tags in a line

Press <kbd>Ctrl</kbd>+<kbd>C</kbd> to copy, mark a <mark>highlight</mark>, write H<sub>2</sub>O and x<sup>2</sup>, <u>underline</u>, <ins>inserted</ins>, <del>deleted</del>, <small>small print</small>, <abbr title="HyperText Markup Language">HTML</abbr>, <q>a quote</q> and <code>code</code>.<br>
A second line after a break, with a <!-- hidden note --> comment inside it.

## A block with several tags

<div align="center">
  <h2>Centred heading</h2>
  <p align="right">A paragraph pushed to the right.</p>
  <p>Text with <i>italic</i>, <strong>strong</strong> and a <br> break in it.</p>
  <hr>
  <figure>
    <img src="./docs/images/figure.png" alt="A figure" width="120">
    <figcaption>A caption under the figure.</figcaption>
  </figure>
</div>

## A fold

<details>
<summary>Closed by default</summary>
The body of the fold, with <b>bold</b> text.
</details>

<details open>
<summary>Open by default</summary>
This one starts open.
</details>

## What stays source

A div split by a blank line (the parser ends the block at the blank line, so nothing is drawn):

<div align="center">

Some Markdown in the middle.

</div>

A block with an HTML table in it (not drawn in this version):

<div>
<table><tr><td>cell</td></tr></table>
</div>

A fold with its body after a blank line stays source:

<details>
<summary>Split fold</summary>

Body after a blank line.

</details>

## In a list

- First item

  <div align="center">
    <p>A block under a list item, lined up under the item's text.</p>
  </div>

- Second item

  <div>
    <p>A left-aligned block under the second item.</p>
  </div>

## Hostile input (must be inert)

<div onclick="alert(1)" style="background:url(https://evil.example/x)" class="x" id="y">
  <script>alert(1)</script>
  <iframe src="https://evil.example"></iframe>
  <img src="x" onerror="alert(1)" srcset="https://evil.example/a.png 2x" alt="hostile picture">
  <a href="javascript:alert(1)" target="_blank">a link that goes nowhere</a>
  <p style="color:red">A paragraph that is not red.</p>
</div>

End.
