# Slide and component catalogue

Every slide is a `<section>` inside `<div id="stage">`. The stage is a fixed
1920×1080 canvas, scaled to the viewport, so all sizes are in canvas pixels.
The content area runs from 120 px to 1800 px horizontally and from 176 px to
960 px vertically. Everything is set flush left. Above the content area, over a
hairline, the top margin holds the kicker on the left and the slide number on the
right. A heading stays at the top; `.cols`, `.keys`, `.stats`, `.term`, `ul` and
`ol` stand on the bottom margin, so the room left over falls between the two. The
logo sits in the bottom-left corner.

`assets/template.html` has a working example of everything listed here.

## Slide variants (classes on `<section>`)

| Class | Use | Notes |
|---|---|---|
| `slide` | Standard content slide, dark text on paper white | Always present |
| `slide title` | Opening card | Very large heading on the bottom margin, icon instead of logo; each time it is shown, the text rises in. Often combined with `dark` |
| `slide divider` | Section break | Very large heading on the bottom margin; `.kicker` holds the section number. Usually combined with `dark` |
| `slide dark` | Dark emphasis slide | Near-black; re-points `--ink`, `--muted`, `--accent`, `--line` and so on to light-on-dark |
| `slide closing` | Final card | Large heading, icon instead of logo |

Attributes:
- `data-auto="600"` on a section reveals its `.build` elements by themselves, one every N ms, as soon as the slide is shown. Without a number it is 500. `→` and `←` take over.
- `data-skip` on a section skips the slide: it stays in the file and the edit view, and is left out of the show, the slide numbers and the print.

## Details

```html
<span data-detail="more">it costs less</span>   <!-- any element; a click opens the detail with that id -->
<aside class="detail" id="more">                <!-- inside the same section; hidden until opened -->
  <div class="kicker">Detail</div>
  <h2>Where the saving comes from</h2>
  <p>…</p>
  <div class="s-notes"><p>Notes for while it is open</p></div>
</aside>
```

The engine only shows and hides a detail; the theme gives it its shape. The default theme slides a panel over the right half of the slide and dims the rest: room for a heading and a few lines, not a second slide. A theme can add other shapes with a class, such as `<aside class="detail wide">` for a screenshot, see [theming.md](theming.md#skins).
Use it for the answer to a question you expect. Each detail prints on a page of its own after its slide.
`data-skip` on a detail keeps it in the file without opening it in the show or the print.

## Languages

```html
<html lang="en" data-langs="en fr">                     <!-- the languages of the deck, the first shown by default -->
<h2><span lang="en">Fast to start</span><span lang="fr">Démarrer vite</span></h2>
<p lang="en">One line</p>
<p lang="fr">Une ligne</p>                              <!-- one element per language, side by side -->
<div class="lang-switch"><button type="button" data-set-lang="en">EN</button><button type="button" data-set-lang="fr">FR</button></div>
```

Only mark what changes: text without `lang` shows in every language. Put the switch on the title card, with its look in the deck-specific CSS:

```css
.lang-switch{display:flex;gap:8px;margin-top:56px}
.lang-switch button{padding:10px 16px;border:1.5px solid var(--line);border-radius:2px;background:none;color:var(--muted);
  font:500 22px/1 var(--font-mono);letter-spacing:.06em;cursor:pointer}
.lang-switch button[aria-pressed=true]{border-color:var(--ink);color:var(--ink)}
```

Speaker notes take `lang` the same way. `data-fr="…"` on `<title>` gives the page title in French.

## Text

```html
<div class="kicker">02 · Section name</div>   <!-- small accent label in the top margin; a direct child of the section -->
<h1>Only on title, divider, closing</h1>
<h2>Slide heading</h2>
<h3>Label over a column</h3>                  <!-- small capitals with a rule under it -->
<p class="sub">Large lead sentence (title slide)</p>
<p class="byline">Your Name, Role at Organisation</p>
<p class="small">Footnote or source line</p>   <!-- also "Illustrative data", REQUIRED beside any unsourced number -->
<code>class="build"</code>                     <!-- code within a line -->
```

Use the kicker to show where you are (`02 · What we did`). On dividers it holds only the number (`02`).

## Lists

```html
<ul>                           <!-- large plain lines between rules, without bullets -->
  <li class="build">One sentence each</li>
</ul>

<ol class="agenda">            <!-- 01, 02, 03… numbered lines between rules -->
  <li class="build">Part one</li>
</ol>
```

Keep it to four or five bullets at most, each one line where possible.

## Stats row

```html
<div class="stats">            <!-- 3 equal columns, each a figure under a heavy rule; change grid-template-columns for 2 or 4 -->
  <div class="stat build"><span class="n">42%</span><span class="cap">What it measures · source</span></div>
</div>
```

## Two columns

```html
<div class="cols">             <!-- 1fr 1fr, 72px gap; override inline for other ratios -->
  <div>…</div>
  <div>…</div>
</div>
```

For a different ratio: `<div class="cols" style="grid-template-columns:1.4fr 1fr">`.

## Terminal panel

```html
<div class="term"><span class="b">$</span> <span class="w">command --flag</span>
<span class="d"># dim comment</span>
plain output line
</div>
```

`white-space:pre` applies, so line breaks inside the div are literal: do not indent the contents. It also suits markup and other code. The edit view moves a panel whole and doesn't type in it. A flat tinted panel: `.b` accent (prompt, values), `.w` semibold (typed command), `.d` muted (output, comments). Keep it to 12 lines or fewer.

## Window

```html
<div class="window"><img src="screenshot.png" alt="…"></div>   <!-- or an inline <svg viewBox> -->
```

A screenshot or drawing in a thin frame. Its width comes from the column it sits in.

## Table

```html
<table class="keys"><tr><td>Label</td><td>Value</td></tr></table>
```

Rows between rules. `kbd` renders keyboard keys as outlined caps. Put `class="build"` on the `<tr>` to reveal the table row by row.

## Buttons

```html
<a class="btn" href="…">Read more</a>          <!-- outlined button, with an arrow -->
<a class="btn action" href="…">Sign up</a>     <!-- filled accent button -->
```

## Charts and quotes

The theme has no chart or quote styles. Draw a chart as inline SVG in a `.window`, with an `aria-label` that gives the data in words, and write a quote as ordinary text. Put any CSS they need under `/* deck-specific */`.

## Images

Photos and screenshots are ordinary files next to `index.html`, referenced by a
relative path: `<img src="photo.jpg" alt="…">`. Use `<img>`, not a CSS
`background-image`, because backgrounds can go missing when printed to PDF.
Never base64-encode a photo into the HTML.

A common pattern is a photo beside text:

```html
<div class="cols" style="grid-template-columns:1fr 1fr;align-items:center">
  <div><h2>Heading</h2><p>Text.</p></div>
  <img src="photo.jpg" alt="…" style="width:100%;height:700px;object-fit:cover;border-radius:4px">
</div>
```

If a layout repeats more than once, give it a class under `/* deck-specific */` instead of inline styles.

## Layouts for New slide

`<template data-deck="layouts">`, just before `<div id="stage">`, holds what **New slide** offers in the edit view:

```html
<section class="slide" data-layout="Content">   <!-- the name in the menu -->
  <h2>New slide</h2>
  <ul>
    <li>First point</li>
  </ul>
</section>
```

Use placeholder text only, in elements that can be typed in. Leave out terminal panels and images, which can't be filled in from the edit view.

## Speaker notes

```html
<div class="s-notes"><p>What to say, in the speaker's voice.</p></div>
```

Put this as the last child of every section. Notes appear in the presenter view (`S`) and the edit view (`E`), where they can be changed. They never show on the slide or in the PDF.

## Builds

Add `class="build"` to any element to reveal it on the next `→`. Builds go in
document order. `↓` shows the whole slide at once. Advanced: a hidden marker
element with `class="build"` can drive styling through `:has()`, for example
`.slide:has(#step2.on) .diagram .b{opacity:1}`. Put such rules under
`/* deck-specific */`.
