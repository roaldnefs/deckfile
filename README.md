<p align="center">
  <img src="docs/icon.svg" width="128" height="128" alt="deckfile icon: two stacked white slides on a vermilion tile">
</p>

<h1 align="center">deckfile</h1>

<p align="center">
  <b>Presentations as one self-contained HTML file; no build step, no bundler, no dependencies.</b><br>
  The slides, the engine and the theme live in a single <code>index.html</code> that opens straight from disk,<br>
  without a network, and works the same from any static host.
</p>

<p align="center">
  <img alt="One HTML file" src="https://img.shields.io/badge/one-HTML%20file-0071e3?style=flat-square&logo=html5&logoColor=white">
  <img alt="No dependencies" src="https://img.shields.io/badge/dependencies-none-2d81ff?style=flat-square">
  <img alt="Works offline from file://" src="https://img.shields.io/badge/offline-file%3A%2F%2F-2d81ff?style=flat-square">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-3a3a3a?style=flat-square"></a>
  <a href="https://github.com/roaldnefs/deckfile/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/roaldnefs/deckfile/test.yml?style=flat-square&label=tests"></a>
</p>

<p align="center">
  <a href="https://roaldnefs.github.io/deckfile/"><b>See the live demo</b></a> ·
  <a href="template.html">Template</a> ·
  <a href="skills/deck">Claude Code skill</a>
</p>

<br>

<p align="center">
  <img src="docs/edit-view.png" alt="The edit view: thumbnails on the left, a slide with one element outlined in orange and a suggestion box beside it, speaker notes below, suggestions on the right" width="100%">
  <br>
  <sub>The edit view: change the deck in place, or collect suggestions and copy them as one prompt.</sub>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#presenting">Presenting</a> ·
  <a href="#keys">Keys</a> ·
  <a href="#writing-slides">Writing slides</a> ·
  <a href="#editing-and-suggesting">Editing</a> ·
  <a href="#theming">Theming</a> ·
  <a href="#updating-the-engine">Updating</a> ·
  <a href="#with-claude-code">Claude Code</a> ·
  <a href="#limits">Limits</a>
</p>

<br>

<table>
  <tr>
    <td width="25%" valign="top">
      <h3>One file</h3>
      1920×1080 slides, scaled to any screen, with builds one step at a time or timed. About 1,700 lines of plain JavaScript and 50 of CSS, readable in the file itself.
    </td>
    <td width="25%" valign="top">
      <h3>Present</h3>
      A presenter view in a second window, with speaker notes, the next slide and a timer. Print to PDF with one page per slide.
    </td>
    <td width="25%" valign="top">
      <h3>Edit in place</h3>
      Change text, move elements, add and reorder slides in the browser, then save the file. No editor, no build.
    </td>
    <td width="25%" valign="top">
      <h3>Agent-ready</h3>
      Collect suggestions on the slides and copy them as one prompt for a coding agent, or have the Claude Code skill write the deck from a brief.
    </td>
  </tr>
</table>

<br>

## Quick start

1. Copy [`template.html`](template.html) to `my-talk/index.html`.
2. Open it in a browser. Press `→` to step through it.
3. Replace the example slides with your own, and change the theme tokens to
   your brand.

The template explains deckfile, and shows every slide type and component of the
default theme. They are listed in
[`skills/deck/references/components.md`](skills/deck/references/components.md).
The template's header comment is a short reference to the markup.

## Presenting

1. Set the laptop to extend the display to the projector, not mirror it.
2. Open the deck and press `S`. A second window opens with the presenter view.
   If nothing opens, allow pop-ups for the page.
3. Drag the deck window to the projector and press `F` there for fullscreen.
   Keep the presenter view on the laptop screen.
4. Steer from either window with the arrow keys, Space or a clicker. Both
   windows stay in step.

While the deck or the presenter view is showing, it asks the browser to keep
the screen awake, so the laptop does not dim or lock halfway through a talk.

<p align="center">
  <img src="docs/presenter-view.png" alt="The presenter view: timer on top, the current slide on the left, the next slide above the speaker notes on the right" width="100%">
  <br>
  <sub>The presenter view: the current slide, what comes next, the notes and the timer.</sub>
</p>

The presenter view shows the current slide, what the next press brings, the
speaker notes, a clock and a timer that starts when the deck first moves. Drag
the bars between the panes to resize them. A red "Not linked" badge means the
deck window was closed or stopped answering; after a reload of the deck the two
link up again by themselves.

The deck, the presenter view and its slide previews are all the same file
(`?presenter` and `?view`). They talk with `postMessage`, which also works
between pages opened from `file://`.

## Keys

| Key | Action |
|---|---|
| `→` `Space` `PgDn` | next build step, then next slide |
| `←` `PgUp` | undo build step, then previous slide |
| `↓` / `↑` | skip a whole slide forward / back, all builds shown |
| `Home` / `End` | first / last slide |
| `F` | fullscreen |
| `P` | print to PDF, one page per slide, all builds shown |
| `S` | presenter view in a second window |
| `E` | edit view, see [Editing and suggesting](#editing-and-suggesting) |
| `N` / `Esc` | in the edit view: fold the notes pane / drop the selection, or else leave the view |
| `Cmd/Ctrl+↑` / `↓` | in the edit view: move the current slide earlier / later |
| `Cmd/Ctrl+S` / `Cmd/Ctrl+Z` | in the edit view: save the file / undo the last edit |
| click / tap / swipe | left 30 % of the screen back, the rest forward; swipe left / right on touch |
| pointer near the bottom-left corner | buttons for back, the presenter view, the edit view, the shortcuts and forward |

Add `?print` to the URL to open the print dialog as soon as the deck has
loaded, for a "Print to PDF" link. The current slide is kept in
`sessionStorage`, so a reload during a talk lands on the same slide.

## Writing slides

The engine needs very little markup:

```html
<div id="stage">
  <section class="slide">
    <h2>One idea per slide</h2>
    <ul>
      <li class="build">Revealed on the first →</li>
      <li class="build">and this one on the second</li>
    </ul>
    <div class="s-notes"><p>What to say here.</p></div>
  </section>
</div>
```

| Markup | Meaning |
|---|---|
| `<div id="stage">` | holds the slides, a fixed 1920×1080 canvas |
| `<section class="slide">` | one slide, in document order |
| `class="build"` on any element | revealed one at a time with `→` |
| `data-auto="600"` on a section | its builds reveal by themselves, one every 600 ms (500 without a number), as soon as the slide shows; `→` and `←` take over |
| `data-skip` on a section | the slide is skipped: left out of the show, the slide numbers and the print, and still there in the edit view |
| `data-themes="light dark"` and `data-theme="light"` on `<html>`, `data-theme="dark"` on any element | one deck, two themes; the edit view chooses the one it has, see [Themes](#themes) |
| `<div class="s-notes">` inside a slide | speaker notes, for the presenter and edit views |
| `data-public` on the stage | set by **Save public copy…** on the copy it makes: the deck opens without the edit view |

The engine sets `.current` on the slide shown and `.on` on each build it
reveals, and adds a `<span class="counter">` with the slide number to every
slide. Style against those classes: `.slide.current .diagram{animation:…}`
starts an animation each time a slide shows, and `.slide:has(#step2.on)`
changes a slide as a build lands. Saving from the edit view leaves all three out
of the file.

Everything else, such as title cards, dividers, dark slides, stat rows, code
panels and windows, comes from the theme. Its components are listed in
[`skills/deck/references/components.md`](skills/deck/references/components.md).

### Themes

One file can hold the deck in several themes, such as two brands that share
their layouts. List them on `<html>` with the deck's own, and give what belongs
to one theme a `data-theme`:

```html
<html lang="en" data-themes="light dark" data-theme="light">
<link rel="icon" data-theme="light" href="…">
<link rel="icon" data-theme="dark" href="…">
<style data-deck="theme">…what both themes share…</style>
<style data-deck="theme" data-theme="dark">…what dark changes…</style>
…
<img data-theme="light" src="logo-light.svg" alt="Light">
<img data-theme="dark" src="logo-dark.svg" alt="Dark">
```

- An element, a style block or a favicon with `data-theme` is only there in
  that theme; one without is there in every theme. The theme's CSS can also
  key on `html[data-theme="dark"]`.
- The theme is the author's, not the audience's: there is no key for it in the
  show. In the edit view, the theme button in the toolbar gives the deck the
  next one, as an edit you can undo; Save writes it to `<html>`. The
  thumbnails and the presenter view follow.
- **Save public copy…** keeps only the deck's theme: the elements, style
  blocks and favicons of the others go.

Photographs live beside the deck as ordinary files and are referenced by
relative path. Inline small things such as logos and icons as SVG; don't
base64 large images into the slides.

### Assets

A deck that has to travel as one file, by email or chat, can carry its images
and fonts in a block at its end, one per line. The slides name them:

```html
<img data-asset="team" alt="The team">
<div style="background-image:var(--asset-team)"></div>
<style>@font-face{font-family:"Brand";font-weight:700;src:local("asset:brand-bold")}</style>
…
<script type="application/json" data-deck="assets">
{
"team":"data:image/jpeg;base64,…",
"brand-bold":"data:font/woff2;base64,…"
}
</script>
</body>
```

- The names are letters, digits, `-` and `_`.
- The data is in the file once. Saving, the thumbnails and the Suggest prompt
  leave it out of the slides, so they stay short to read and to diff.
- A public copy keeps only the assets it uses.
- A deck without the block works as it does without this.

## Editing and suggesting

Press `E` for the edit view: thumbnails on the left, the slide with its speaker
notes in the middle, and the unsaved edits or the suggestions on the right. The
**Edit** / **Suggest** switch in the toolbar sets what a click on the slide does.
The view shows every slide with all its builds. **Slide Show** starts the show
on the slide you are on, its builds still to come; `E` leaves with the slide as
it looks.

**Edit** changes the deck:

- Double-click text to type in it. `Enter` keeps it, `Esc` takes it back.
- Click an element to select it, then move, duplicate or delete it from the
  toolbar.
- Type in the notes pane to change the speaker notes.
- In a deck with themes, the theme button in the toolbar gives the deck the
  next one. It is an edit of the whole deck: listed first, undone like any
  other, written by Save.
- Add, duplicate and delete slides from the toolbar, and drag a thumbnail to
  reorder. New slides come from the layouts in the deck's
  `<template data-deck="layouts">`, which you can change or add to.
- **Skip slide** keeps the current slide in the file and out of the show: a
  backup slide, or one that is not ready. Its thumbnail is dimmed, and the
  button brings it back. A show started on it from the edit view still shows
  it, for the question it answers; the next key goes on with the deck.
- **Undo** or `Cmd/Ctrl+Z` takes back one change. × on a row in the list of
  unsaved edits removes just that edit.
- **Save** opens a menu with two choices:
  - **Save**, or `Cmd/Ctrl+S` straight away, writes the deck: to a file you
    choose in Chromium, as a download elsewhere. It overwrites what is there,
    so reload first if an agent or editor changed the file since you opened it.
  - **Save public copy…** makes a copy to send to your audience, named
    `…-public.html`: the deck as it is now, without the speaker notes, the
    skipped slides, the layouts and the comments between the slides. A deck with
    themes keeps only its own. The menu
    says what it leaves out, then it asks where to put the copy in Chromium and
    downloads it elsewhere. The copy has no edit view, and not the code for it
    either; it still presents and prints.

**Suggest** leaves the deck alone and collects notes for whoever edits the file:

- Click an element, click the background to pin a spot, or drag a box around an
  area, then type the suggestion.
- **Copy prompt** puts every suggestion on the clipboard as one Markdown prompt,
  each with its slide, its position and a selector for its element, ready to
  paste into Claude Code or another coding agent. In a deck with themes, it says
  which one the deck is in.
- Suggestions are kept per deck in the browser's `localStorage`. One whose
  element has changed since is labelled **Changed**.

## Theming

A deck has three `<style>` blocks:

```html
<style data-deck="engine">…</style>   <!-- the engine: don't edit -->
<style data-deck="theme">…</style>    <!-- the theme: yours to change -->
<style>/* deck-specific */</style>    <!-- CSS for this deck alone -->
```

The default theme sets paper-white slides flush left on a grid, with hairlines
instead of boxes and one accent colour, and near-black `.dark` slides for emphasis. To
brand it, change the tokens in its `:root`: colours, three font stacks, and
logo slots that take an SVG data URI. Anything bigger, such as square panels
or a different title card, goes in the theme block or the deck-specific block.
The tokens are listed in
[`skills/deck/references/theming.md`](skills/deck/references/theming.md).

Use only fonts whose license permits it, such as SIL Open Font License faces
from Google Fonts, and fall back to generic families (`system-ui`, `serif`,
`monospace`) so the deck still reads well offline. The default theme uses Geist
and Geist Mono, the same on every platform when online.

## Updating the engine

The engine lives in a deck between two pairs of tags:
`<style data-deck="engine">` in the head and `<script data-deck="engine">` at
the end of the body. To bring a deck up to the current version:

```sh
npx github:roaldnefs/deckfile update my-talk/index.html
```

This replaces only what is inside the engine tags. The theme, the slides and
your own scripts stay as they are. `update --check` writes nothing and exits 1
when a deck is out of date, for use in CI. From a clone, run
`node bin/deckfile.mjs update …` instead.

An update leaves `<template data-deck="layouts">` alone too. A deck from before it
existed adds plain slides until you copy the block from `template.html`.

If you'd rather not inline the engine, link it. A plain script works from
`file://`:

```html
<link rel="stylesheet" href="deckfile/src/deck.css">
<link rel="stylesheet" href="deckfile/src/theme.css">
…
<script src="deckfile/src/deck.js"></script>
```

Saving from the edit view writes the engine blocks back unchanged, so
`update` keeps working on a saved deck.

## Extending

Don't edit the engine. Put behaviour a deck needs in a small `<script>` of its
own after the engine's, and watch the `.current` class. For example, to play a
video while its slide is shown:

```html
<script>
(() => {
  const video = document.querySelector('.slide video');
  const slide = video.closest('.slide');
  const sync = () => slide.classList.contains('current') ? video.play().catch(() => {}) : video.pause();
  new MutationObserver(sync).observe(slide, { attributes: true, attributeFilter: ['class'] });
})();
</script>
```

## With Claude Code

This repository is also a Claude Code plugin with a `deck` skill. The skill
writes a deck from a brief: an outline first, then the slides, speaker notes
and a self-check.

```
/plugin marketplace add roaldnefs/deckfile
/plugin install deckfile@deckfile
```

Or copy or symlink [`skills/deck`](skills/deck) into `~/.claude/skills/`.

## Limits

- The tests run in Chromium. Firefox and Safari are not tested yet.
- Keeping the screen awake uses the Screen Wake Lock API. A browser without
  it, or one that refuses (battery saver), lets the screen sleep as before. It
  does not stop a lock you start yourself or one your organisation enforces.
- Speaker notes and the timer are in the presenter view, which needs a second
  window: allow pop-ups for the page.
- The first save from the edit view rewrites some markup the way the browser
  read it: self-closed SVG tags, `<tbody>` in tables, entities. Comments and
  indentation stay, and later saves change only what you changed.
- Photos sit beside the file, so a deck with photos travels as a folder.
- A public copy has the engine without the code of the edit view, which
  makes the file a good deal smaller. `update` puts the whole engine back;
  the edit view then stays off until `data-public` is removed from the stage.

## Development

```sh
npm install
npx playwright install chromium
npm test
```

`npm test` runs the CLI tests and an end-to-end suite in Chromium against
`template.html`, opened from `file://` with the network blocked. Set `DECK` to
run the suite against another deck: `DECK=path/to/index.html npx playwright test`.

The engine sources are `src/deck.js`, `src/deck.css` and the default theme
`src/theme.css`. After changing them, run
`node bin/deckfile.mjs update template.html skills/deck/assets/template.html`;
the tests fail while a copy is out of date.

## License

[MIT](LICENSE)
