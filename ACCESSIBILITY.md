# Accessibility

Achievement World should work for everyone who plays on Xbox, including people who use a
screen reader, a keyboard instead of a mouse or touchscreen, zoom or larger text, or who
find movement on screen uncomfortable. Accessibility is part of every change, not a later
clean-up.

## Our aim

We aim to meet the [Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/)
at level AA. That's an aim, not a promise: the app hasn't been independently audited.

What that means in practice:

- **Everything works from a keyboard.** That includes reordering your hall of fame (the
  arrow keys, or Move left and Move right in a card's ⋯ menu), reordering your hunt (the up
  and down arrow keys, or Move up, Move down and Hunt this now in a goal's ⋯ menu), and
  reading the progress chart's totals (focus the chart, then use the left and right arrow
  keys). You can always see where you are on the page: there's a green outline around
  whatever has focus.
- **Screen readers get the same information.** Buttons and fields are named, icon-only
  buttons have a spoken label, and changes such as a new hall of fame or hunt order are
  announced. Game art and achievement pictures are skipped, because the text next to them
  already says what they are.
- **Text is easy to read.** Text and buttons meet the 4.5:1 contrast standard in light and
  dark mode. The app follows your device's light or dark setting.
- **Colour is never the only clue.** Rarity, Mythic and tags also have words or icons.
- **Less movement if you ask for it.** With your device's "reduce motion" setting on,
  scrolling jumps rather than glides, and cards don't slide around.
- **It works on phones as well as computers,** and you can zoom in.

## How we check

- **Automatic checks on every change.** Before anything goes live, the tests scan every
  page with [axe](https://github.com/dequelabs/axe-core) against the WCAG 2.2 AA rules,
  in light and dark mode, in Chrome and Safari, on computer and phone sizes. A change
  that fails can't be merged. The tests also use the app the way assistive technology
  does, finding things by their spoken names and using the keyboard.
- **Checks by hand.** Each change is looked at on phone and computer sizes, in light and
  dark mode. If it adds or changes a control, someone also uses it with only the keyboard.

Automatic checks only find some accessibility problems, such as missing labels and faint
text. They can't tell whether a page makes sense when it's read aloud, which is
why the checks by hand matter.

## Supported browsers

The app is tested automatically in Chrome and Safari (on computers, Android phones and
iPhones). It should also work in Edge and Firefox, and when it's added to your home screen.
It's built to work with the screen readers that come with your device, such as VoiceOver
(iPhone, iPad and Mac), TalkBack (Android) and Narrator (Windows), and with NVDA.

## Known limitations

- **Signing in happens on Microsoft's own pages,** which we don't control.
- **Screen readers haven't yet been tested end to end on every page.** Automatic checks
  and keyboard testing cover a lot, but not everything. If something doesn't make sense
  with your screen reader, please tell us.
- **The progress chart has no table version.** You can read its totals with the arrow keys
  (see above), but you can't see all of them in a list at once.
- **The automatic checks only scan each page as it first loads.** Menus and dropdowns are
  tested with the keyboard and by their spoken names, but not scanned by axe once open.

## Reporting a problem

If something in the app is hard or impossible to use, please
[report an accessibility problem](https://github.com/chapmanj-2810/achievement-world/issues/new?template=accessibility.yml).
You don't need to say anything about yourself or any disability: just what you were trying
to do and what got in the way. It helps to say which device, browser and assistive
technology (for example VoiceOver or a screen magnifier) you use.

Issues are public, so please don't include your gamertag, Xbox ID or email.

## What happens next

Achievement World is a personal project with one maintainer, so we can't promise fixed
timescales, but we will:

- reply within about a week, and thank you for the report;
- deal first with problems that stop you using the app at all;
- suggest another way to do what you need in the meantime, if there is one;
- keep the issue updated, and say what changed when it's fixed.

## Feedback

Ideas for making the app easier to use, or this statement clearer, are welcome:
[suggest an idea](https://github.com/chapmanj-2810/achievement-world/issues/new?template=idea.yml).
