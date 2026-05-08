# Instructions for Making Tweaks

Use these instructions when the user asks for "tweaks" to a UI, visual design, prototype, or interaction surface.

## Before You Design: Load the frontend-design Skill

Before producing a tweaks panel, invoke the **`frontend-design`** skill from
Anthropic. It contains design principles, references, and craft guidance
that should inform every tweak you propose.

- If `frontend-design` appears in your available skills list, call it via
  the Skill tool (no args needed) and read its output before continuing.
- If it is **not** installed, pause designing and ask the user to install
  it. The standard install command is:
    `/plugin install frontend-design@anthropics/claude-plugins`
  (If you know a different correct marketplace for the skill, prefer that.
  If unsure, surface what you tried and ask the user to confirm.)
- Do not skip this step "to save time". The rubric below assumes you've
  internalized the skill's framing — without it your tweaks will skew
  generic.
- Only proceed past this section once the skill has actually loaded.

## Goal

Tweaks should expose a small set of meaningful design choices so the user can compare directions quickly. They are not a generic settings panel.

Prefer 4-6 high-impact choices that change the character of the design over many low-impact knobs.

## Default Workflow

1. Inspect the actual UI or file before choosing tweak options.
2. Identify the job of the surface: data tool, editorial content, transactional flow, marketing page, feed, game, or another specific context.
3. Find the 2-4 load-bearing design decisions that make this design feel like itself.
4. Turn those decisions into clear controls in a small panel titled `Tweaks`.
5. Hide or collapse the controls when Tweaks is off so the design still looks final.
6. Keep the default state polished. Every alternate state should be defensible, not merely different.

## When the User Gives No Prompt

If the request arrives with an empty prompt, treat it as a creative
invitation, not a request for "neutral" controls. This is an experiment —
the user wants to be shown something they wouldn't have asked for.

Make your own taste decisions. Be opinionated.

1. **Read the screenshot first.** What's the dominant feel right now —
   utilitarian, soft, dense, sterile, retro, playful, corporate? Name it.
2. **Pick a directional pull, not "balanced sliders".** Decide on a theme
   and bend ALL controls in that direction. Examples:
   - "What if this were more *editorial*?" — narrower measure, generous
     leading, serif headings, asymmetric layout, restrained color.
   - "What if this were more *brutalist*?" — heavier weights, harsher
     contrast, tighter grids, monospaced labels, blunt borders.
   - "What if this were *playful*?" — chunky radii, vivid accents,
     bouncier motion, larger emoji/iconography, warmer palette.
   - "What if this were *vaporwave / Y2K / liquid glass / newspaper /
     terminal / Memphis*?" — pick a strong cultural reference and lean
     in.
3. **Surprise the user with at least one unexpected control.** A
   "vibe" stop set (Calm / Vivid / Glitch). A motion-curve toggle. An
   accent that ranges from a serious blue to a clownish orange. A
   density slider that goes from Spartan to Maximalist. The point isn't
   randomness — it's a deliberate creative bet the user wouldn't have
   asked for.
4. **Pick the contrast you'd most enjoy seeing.** If the page is
   currently sober, offer a path toward exuberance (or vice-versa).
   The fun is in the side-by-side; safe defaults defeat the experiment.
5. **Still respect the quality bar.** Every state must be defensible
   design — committed, intentional, internally coherent. "Fun" is not
   "broken". Don't ship obvious downgrades dressed up as alternatives.
6. **Tell the user what you chose.** Use the panel's `rationale` field
   to name the directional theme in one sentence ("I picked an
   editorial-vs-brutalist pull because the page reads neutrally
   technical right now and I wanted to see it pushed both ways"). The
   user should be able to read the rationale and immediately see what
   experiment is on offer.

When in doubt: pick the direction you'd be most curious to see, and own
it. A confident, unusual panel is better than a careful, generic one.

## What Makes a Good Tweak

A good tweak is a decision, not a measurement knob.

Add a tweak when all of these are true:

- A real reviewer could reasonably argue for the opposite choice.
- Flipping the option changes the design's character, not just its measurements.
- The difference is easier to evaluate visually or interactively than to describe.
- The choice is specific to this app, screen, component, or workflow.

Avoid tweaks whose only effect is a tiny spacing, radius, shadow, or font-size change unless that exact dimension is unusually important to the design.

## Choose App-Specific Tweaks

Match tweak choices to the type of product or surface.

For data-dense tools such as tables, dashboards, admin screens, and operational apps, consider:

- Density: compact, standard, roomy.
- Row treatment: zebra striping, dividers, grouped bands.
- Alignment rules: numeric alignment, label alignment, action placement.
- Information overflow: truncate, wrap, reveal on hover, expand inline.
- Active or selected state: fill, border, accent rail, shadow, pinned row.

For content or editorial surfaces, consider:

- Type hierarchy strength.
- Measure and reading width.
- Image treatment.
- Section rhythm.
- Headline and summary length.

For transactional flows such as checkout, onboarding, forms, and setup flows, consider:

- Step indicator style.
- CTA prominence.
- Validation tone.
- Error placement.
- Progress visibility.

For marketing pages, consider:

- Headline length.
- Social proof density.
- Accent saturation.
- Motion intensity.
- Product media prominence.

For chat, feeds, timelines, and activity surfaces, consider:

- Message or item density.
- Avatar prominence.
- Timestamp visibility.
- Bubble or row style.
- Grouping rules.

For games and interactive tools, consider:

- Control style.
- Feedback intensity.
- Camera or layout mode.
- Difficulty/readability aids.
- Animation and motion feel.

## Generic Fallback Categories

If there is not enough context to tailor the choices, start from these categories, but still keep the set small and meaningful:

- Visual feel: accent color, background tone, light/dark mode.
- Typography: hierarchy, weight, reading density.
- Layout: grid/list, width, alignment, section order.
- Component variants: filled/outline buttons, card treatments, input styles.
- Interaction: hover behavior, transition speed, animation intensity.
- Content and state: concise/expanded copy, empty/populated/loading/error states.

These are fallback prompts for judgment, not a checklist to implement every time.

## Control Design

- Use segmented controls for mutually exclusive modes.
- Use toggles or checkboxes for binary choices.
- Use sliders or steppers only for meaningful numeric ranges.
- Use menus for larger option sets.
- Use icons for familiar tool actions when available.
- Add labels that describe the design decision, not the underlying CSS property.

Examples:

- Good: `Density: Compact / Balanced / Roomy`
- Good: `Active row: Fill / Accent rail / Lifted`
- Bad: `Padding: 8 / 10 / 12`
- Bad: `Border radius: 4 / 6 / 8`

## Anti-Patterns

Do not add:

- Generic visual sliders bolted onto every design.
- More than about 6 tweak controls.
- Tweaks that create one good default and several obvious downgrades.
- Brand token controls when the brand is already established.
- Controls for things everyone would clearly agree on.
- Low-level implementation controls such as raw CSS values.
- A bulky settings experience when a small comparison panel is enough.

## Quality Bar

Before finishing, check that:

- The Tweaks panel is small and unobtrusive.
- The UI looks complete when the panel is hidden.
- Each option has a visible, intentional effect.
- The selected defaults are polished.
- The set of tweaks reflects the app's actual purpose and constraints.
- Keyboard and pointer interactions still work cleanly.
