import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { auditContrast, formatContrastFailures } from './contrast';
import { auditControlNames, formatControlNameFailures } from './control-names';
import { auditNonText } from './nontext';
import { NONTEXT_BASELINE } from './nontext-baseline';
import { assertThisLab } from './identity';

declare const process: { env: Record<string, string | undefined> };

/**
 * Order Leak's shared accessibility gate. The four encryption modes and both
 * population/row selectors rerender #app, so the drive intentionally performs
 * every action and post-action assertion through a newly acquired locator.
 */

export const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** A phone-width viewport, for the WCAG 1.4.10 reflow half of the gate. */
export const NARROW = { width: 380, height: 800 };

/**
 * Shared machinery for the WCAG gate.
 *
 * Nothing is injected before scans. Reduced motion is emulated before
 * navigation and asserted in the page, while the lab's dark theme is asserted
 * rather than toggled. The method disclosure is opened through its summary.
 *
 * `render()` replaces #app after every mode, query, recovery, reveal, and
 * selector change. The drive therefore reacquires locators, asserts a concrete
 * completion signal, and scans before the next action can retire that state.
 *
 * Axe violations are only one oracle. The gate separately asserts axe's
 * incomplete bucket, arithmetic text and aria-hidden contrast, non-text
 * boundaries/generated content, keyboard-reachable scrollers, visible focus
 * targets, reduced-motion visibility, and WCAG 1.4.10 reflow.
 */

/**
 * Wait for every running animation and transition to drain.
 *
 * Two rAFs are not enough. A transition sampled mid-flight has a colour that
 * exists in no state of the page, and axe will happily report it: elsewhere in
 * this fleet that produced a phantom 2.00:1 failure on a button whose settled
 * ratio is 9:1. Transitions also drain in waves rather than in one batch, so a
 * poll for "nothing running right now" can exit through a gap between waves —
 * hence six consecutive quiet frames rather than one.
 *
 * Bounded three ways, because a gate that can hang is a gate nobody runs:
 * animations that never finish (`iterations: Infinity`) are excluded from the
 * quiescence test rather than waited on, a wall-clock budget inside the page
 * gives up and proceeds, and Playwright's own timeout is the backstop.
 *
 * Order Leak currently declares no animations or transitions, so this usually
 * returns on the sixth frame. Keeping the measured wait prevents a future
 * transition from being sampled at an intermediate color.
 */
export async function settle(page: Page, budgetMs = 4000): Promise<void> {
  await page.waitForFunction(
    (budget: number) => {
      const w = window as unknown as { __quietFrames?: number; __settleStart?: number };
      if (w.__settleStart === undefined) w.__settleStart = performance.now();
      const done = (): boolean => {
        w.__quietFrames = 0;
        w.__settleStart = undefined;
        return true;
      };
      const running = document.getAnimations().filter((a) => {
        if (a.playState !== 'running') return false;
        const timing = a.effect?.getComputedTiming?.();
        // An infinite decorative animation never drains; waiting on it hangs.
        return timing?.iterations !== Infinity;
      });
      w.__quietFrames = running.length === 0 ? (w.__quietFrames ?? 0) + 1 : 0;
      if (w.__quietFrames >= 6) return done();
      if (performance.now() - (w.__settleStart ?? 0) > budget) return done();
      return false;
    },
    budgetMs,
    { timeout: 20_000, polling: 'raf' }
  );
}

/**
 * Assert that reduced motion left the page visible, not merely un-animated.
 *
 * The failure mode this guards against is an element whose only route to its
 * visible state is an animation, in a stylesheet whose reduced-motion block
 * cancels that animation without restoring its end state — the element then
 * renders at `opacity: 0` for every reader with the preference set. This lab
 * has EXACTLY that shape in miniature: `@keyframes fade` and `@keyframes
 * reveal` both start `from { opacity: 0 }`, and every tab panel and every
 * stepper line rides one of them. The reduced-motion block cancels both with
 * `animation: none`, which restores the static `opacity: 1` — correct today,
 * and this assertion is what makes that a measurement rather than a reading.
 *
 * `aria-hidden` subtrees are excluded; what this lab hides is decorative
 * verdict/pill glyphs beside their own words — see `contrast.ts`.
 */
async function expectNotBlank(page: Page, label: string): Promise<void> {
  const invisible = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      if (!own) continue;
      // Deliberately hidden subtrees are not "blank", they are closed.
      if (!(el as HTMLElement).checkVisibility?.({ checkVisibilityCSS: true })) continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      let effective = 1;
      let node: Element | null = el;
      while (node) {
        effective *= parseFloat(getComputedStyle(node).opacity);
        node = node.parentElement;
      }
      if (effective === 0) {
        out.push(`${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').trim()}`);
      }
    }
    return Array.from(new Set(out));
  });
  expect(invisible, `no visible text may render at opacity 0 in state: ${label}`).toEqual([]);
}

/**
 * Uncaught page errors and console errors, collected from the moment the page
 * is created. Every panel here renders synchronously at first activation, so a
 * renderer that throws leaves that tabpanel EMPTY — and an empty region is
 * exactly what a scan reports as perfectly accessible. Attach before `boot`,
 * assert after the drive.
 */
export function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
  });
  return errors;
}

/**
 * Exactly one banner landmark.
 *
 * The shared `.cl-topbar` carries an explicit `role="banner"`. This lab's own
 * hero is a `<div class="cl-hero">`, not a `<header>`, so nothing here implies
 * a second banner today — but the shared bar's `dedupeBanner()` exists because
 * other labs in this fleet DID ship one, and the hero markup is the part of
 * this page most likely to be re-templated from a lab that uses `<header>`.
 * Asserting the OUTCOME rather than the markup is what catches that edit.
 */
export async function assertSingleBanner(page: Page): Promise<void> {
  const banners = await page.evaluate(() => {
    const scoped = new Set(['MAIN', 'ARTICLE', 'ASIDE', 'NAV', 'SECTION']);
    const isBanner = (el: Element): boolean => {
      if (el.getAttribute('role') === 'banner') return true;
      if (el.tagName !== 'HEADER') return false;
      if (el.getAttribute('role')) return false; // explicit non-banner role wins
      for (let p = el.parentElement; p; p = p.parentElement) if (scoped.has(p.tagName)) return false;
      return true;
    };
    return [...document.querySelectorAll('header,[role="banner"]')].filter(isBanner).length;
  });
  expect(banners, 'exactly one banner landmark').toBe(1);
}

/**
 * List semantics survive their styling.
 *
 * Order Leak's exhibit strip (`ol`), Further reading and Related demos (`ul`)
 * are styled lists with `role="list"`. The gate keeps them, and any later
 * styled list, from deleting their semantics with an invalid explicit role or
 * an empty `role="list"` container.
 * Roles may be assigned by rendering code, so the live DOM is the authority.
 */
export async function assertListSemantics(page: Page): Promise<void> {
  const broken = await page.$$eval('ul[role], ol[role]', (els) =>
    els
      .filter((e) => e.getAttribute('role') !== 'list' || e.children.length === 0)
      .map(
        (e) =>
          `${e.tagName.toLowerCase()}[role=${e.getAttribute('role')}] with ${e.children.length} children`
      )
  );
  expect(
    broken,
    'an explicit non-list role on a list deletes its semantics; an empty role="list" fails aria-required-children'
  ).toEqual([]);
}

/**
 * Assert the page does not require horizontal scrolling.
 *
 * WCAG 1.4.10 (Reflow, AA). axe has no rule for this at all. This lab's long
 * values are 64-byte hex runs — every `.field-value` and `.eq-derivation`
 * relies on `overflow-wrap: anywhere` instead of a scroll region, and the
 * `.sig-pair` grid collapses to one column at 640px — so the shapes at risk
 * are a new unwrapped `<code>` run or a grid item whose automatic minimum size
 * is the min-content of a 128-char line. At 380px that is precisely what this
 * check exists to catch.
 */
export async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    if (doc.scrollWidth <= doc.clientWidth) return null;

    // Only elements that actually push the DOCUMENT sideways are culprits. A
    // wide box inside an `overflow: auto` wrapper has a huge bounding rect but
    // is clipped by its scroller and contributes nothing to the document's
    // scroll width — naming it sends you off fixing the wrong element.
    const clipped = (el: Element): boolean => {
      // An absolutely positioned box is clipped by its CONTAINING BLOCK, not by
      // the nearest scroller, so skip ancestors that do not establish one.
      const pos = getComputedStyle(el).position;
      if (pos === 'fixed') return false;
      let needPositioned = pos === 'absolute';
      let n = el.parentElement;
      while (n && n !== doc) {
        const style = getComputedStyle(n);
        if (needPositioned) {
          if (
            style.position === 'static' &&
            style.transform === 'none' &&
            style.filter === 'none' &&
            style.perspective === 'none' &&
            !style.contain.includes('paint') &&
            !style.contain.includes('layout')
          ) {
            n = n.parentElement;
            continue;
          }
          needPositioned = false;
        }
        const ox = style.overflowX;
        if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') return true;
        n = n.parentElement;
      }
      return false;
    };

    const over = Array.from(document.querySelectorAll('body *'))
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter((x) => x.r.width > 0 && x.r.right > doc.clientWidth + 1)
      .sort((a, b) => b.r.right - a.r.right);
    const widest = over.filter((x) => !clipped(x.el))[0] ?? over[0];
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      widest: widest
        ? `${clipped(widest.el) ? '[clipped] ' : ''}${widest.el.tagName.toLowerCase()}${widest.el.id ? '#' + widest.el.id : ''}` +
          `${widest.el.getAttribute('class') ? '.' + widest.el.getAttribute('class')!.trim().split(/\s+/).join('.') : ''}` +
          ` @${Math.round(widest.r.width)}px right=${Math.round(widest.r.right)}`
        : '(none identified)',
    };
  });
  expect(overflow, `page must not scroll horizontally in state: ${label}`).toBeNull();
}

/**
 * Every scrolling container must be operable from the keyboard (WCAG 2.1.1).
 * If it holds no focusable content it needs `tabindex="0"`, so it becomes a
 * focus target arrow keys can then scroll.
 *
 * Order Leak deliberately has two horizontally scrolling `.table-wrap`
 * regions. Each carries `tabindex="0"`; the drive focuses both and this oracle
 * verifies that any future scrolling region also has a keyboard route.
 */
export async function expectScrollersReachable(page: Page, label: string): Promise<void> {
  const unreachable = await page.evaluate(() => {
    const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex="-1"])';
    return Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      .filter((el) => {
        const cs = getComputedStyle(el);
        return ['auto', 'scroll'].includes(cs.overflowX) || ['auto', 'scroll'].includes(cs.overflowY);
      })
      .filter((el) => el.tabIndex < 0 && !el.querySelector(FOCUSABLE))
      .map(
        (el) =>
          `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').trim()}` +
          ` (${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight})`
      );
  });
  expect(
    Array.from(new Set(unreachable)),
    `scrolling regions with no keyboard route in state: ${label}`
  ).toEqual([]);
}

/**
 * Nothing may be focusable while it paints nothing (WCAG 2.4.3 / 2.4.7).
 *
 * `opacity: 0` with `pointer-events: none` is NOT hiding: the element keeps
 * `tabIndex: 0`, so a keyboard reader tabs to a control that is not on screen
 * and the focus ring lands nowhere. `display: none` and `visibility: hidden`
 * DO remove an element from the tab order, so those are skipped rather than
 * flagged — the failure is specifically the invisible-but-tabbable pair. The
 * `hidden` tabpanels here take the `display: none` route, which is why five
 * panels' worth of buttons are legitimately absent from the tab order.
 *
 * Off-screen-but-focusable is the WCAG-sanctioned skip-link idiom and is
 * deliberately not flagged: `.skip-link` parks at `top:-5rem` and the drive
 * scans it after keyboard focus moves it on screen.
 */
export async function expectNoInvisibleFocusTargets(page: Page, label: string): Promise<void> {
  const bad = await page.evaluate(() => {
    const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex="-1"])';
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE))) {
      if (el.tabIndex < 0) continue;
      // display:none / visibility:hidden already remove it from the tab order.
      if (!el.checkVisibility?.({ checkVisibilityCSS: true })) continue;
      let effective = 1;
      for (let n: Element | null = el; n; n = n.parentElement) {
        effective *= parseFloat(getComputedStyle(n).opacity);
      }
      const r = el.getBoundingClientRect();
      if (effective !== 0 && r.width > 0 && r.height > 0) continue;
      // Confirm it really is reachable rather than inferring it.
      const before = document.activeElement;
      el.focus();
      const took = document.activeElement === el;
      (before as HTMLElement | null)?.focus?.();
      if (took) {
        out.push(
          `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${(el.getAttribute('class') ?? '').trim()}` +
            ` (opacity ${effective}, ${Math.round(r.width)}x${Math.round(r.height)})`
        );
      }
    }
    return Array.from(new Set(out));
  });
  expect(bad, `focusable elements that paint nothing in state: ${label}`).toEqual([]);
}

/**
 * When `A11Y_COLLECT` is set, `scan` records failures instead of throwing.
 *
 * A strict gate reports the first failing assertion in the first failing state
 * and stops, so a page with defects in several states needs one full run per
 * defect to enumerate them. The collection pass turns that into a single run.
 * It is a debugging aid only: `A11Y_COLLECT` is never set in CI, and a run
 * with it set prints every finding as it happens and then fails at the end, so
 * a green collection run cannot be mistaken for a green gate.
 */
const COLLECTING = !!process.env.A11Y_COLLECT;
const collected: string[] = [];

function record(entry: string): void {
  collected.push(entry);
  // Printed as it happens, not only at the end: a hard assertion later in the
  // drive would otherwise abort the test before anything collected so far was
  // ever shown.
  console.log(`\n[A11Y_COLLECT #${collected.length}] ${entry}`);
}

export function softExpect(actual: unknown, message: string, expected: unknown): void {
  if (!COLLECTING) {
    expect(actual, message).toEqual(expected);
    return;
  }
  try {
    expect(actual, message).toEqual(expected);
  } catch {
    record(`${message}\n  ${JSON.stringify(actual, null, 2)}`);
  }
}

/**
 * Fail the test if the collection pass recorded anything. Without this a
 * collection run would end green, and a green collection run is
 * indistinguishable from a green gate — which is the exact confusion the whole
 * exercise exists to remove.
 */
export function reportCollected(): void {
  if (!COLLECTING) return;
  expect(collected, `A11Y_COLLECT recorded ${collected.length} failure(s)`).toEqual([]);
}

async function soft(fn: () => Promise<void>): Promise<void> {
  if (!COLLECTING) return fn();
  try {
    await fn();
  } catch (e) {
    // Generous, not 900: a truncated oracle dump is how a second and third
    // finding in the same state get missed on a collection pass.
    record(String(e).slice(0, 6000));
  }
}

/**
 * WCAG 1.4.11 and generated content, ratcheted against a per-repo baseline.
 *
 * Neither class has ANY other oracle: axe has no rule for non-text contrast,
 * and the arithmetic text walk cannot reach a control's boundary or a
 * `::before` glyph, because a pseudo-element is not an element and owns no
 * text node.
 *
 * IT IS CALLED FROM `scan()`, deliberately and not by accident. Fleet-wide
 * this oracle had been called from inside a soft wrapper AFTER its
 * `if (!COLLECTING) return` guard — so in a strict run, which is every run in
 * CI and every run anyone reads as a pass, the guard returned first and
 * `nontext.ts` never executed at all. Thirteen repos certified themselves
 * clean on an oracle that had never looked. Calling it here means it runs at
 * every driven state, including `:hover`, and this repo's baseline was
 * captured by that live path.
 *
 * A check that merely logs is not a gate, so it ratchets: anything NOT in the
 * baseline fails, anything in the baseline that got WORSE fails, and anything
 * in the baseline that has been FIXED fails until its entry is deleted. That
 * last rule is what stops the allowlist becoming a permanent exemption.
 */
const nonTextSeen = new Set<string>();

export async function expectNoNewNonTextFailures(page: Page, label: string): Promise<void> {
  const found = await auditNonText(page);
  // Capture mode: emit every finding and assert nothing, so a baseline can be
  // generated by the SAME path that checks it.
  if (process.env.NT_BASELINE_CAPTURE) {
    for (const f of found) {
      console.log(`NTCAP|${f.kind}|${f.selector}|${f.ratio}|${f.required}|${/POSITIONED/.test(f.detail)}`);
    }
    return;
  }
  const problems: string[] = [];
  for (const f of found) {
    const key = `${f.kind}|${f.selector}`;
    nonTextSeen.add(key);
    const base = NONTEXT_BASELINE[key];
    if (!base) {
      problems.push(`NEW ${f.ratio}:1 (needs ${f.required}:1) [${f.kind}] ${f.selector} — ${f.detail}`);
    } else if (f.ratio < base.ratio - 0.01) {
      problems.push(`WORSE ${f.selector}: ${f.ratio}:1, baseline recorded ${base.ratio}:1`);
    }
  }
  expect(problems, `new or worsened non-text contrast in state: ${label}`).toEqual([]);
}

/**
 * Fail if a baselined finding never appeared during the whole drive.
 *
 * It has either been fixed — in which case delete the entry, which is the
 * point — or the drive stopped reaching the state that shows it, which is a
 * coverage regression worth knowing about. Call once, after `driveAllStates`.
 */
export function expectBaselineNotStale(): void {
  const unseen = Object.keys(NONTEXT_BASELINE).filter((k) => !nonTextSeen.has(k));
  expect(
    unseen,
    'baselined non-text findings that no longer appear — delete them from nontext-baseline.ts (or restore the drive state that showed them)'
  ).toEqual([]);
}

/**
 * Scan the page as it currently stands.
 *
 * Nine assertions, because axe's `violations` array alone is not a complete
 * oracle:
 *
 *  - reduced-motion end state — see `expectNotBlank`.
 *  - `violations` — the usual WCAG A/AA rule failures, plus four landmark
 *    best-practice rules `withTags` does not run on its own.
 *  - `incomplete` — axe's "could not decide" bucket, which never reaches the
 *    violations array. The one rule id allowed to remain incomplete is
 *    `color-contrast`, and only because the next assertion computes those
 *    ratios arithmetically — which matters here because the surfaces carrying
 *    this lab's meaning are `color-mix()` fills axe cannot resolve: every
 *    verdict tone, both pill states, the danger/caveat callouts, the
 *    learner-check tint, the hero aside and the shared bar's ink. Everything
 *    else in that bucket is a real result axe simply could not finish —
 *    including `aria-prohibited-attr`, which is where an `aria-label` on a
 *    role-less element hides. This page leans on getting that right: the
 *    `.seg`, `.radio-row`, `.preset-row` and learner-check option groups all
 *    pair their labels with `role="group"`. Drop any of those roles and the
 *    label is silently discarded.
 *  - arithmetic contrast — composite-aware WCAG 1.4.3 over every text node.
 *  - the same walk over `aria-hidden` content with the exemption lifted —
 *    SC 1.4.3 is about what a reader SEES; see `contrast.ts` for what this
 *    lab hides and why it is measured anyway.
 *  - non-text contrast and generated content — SC 1.4.11, ratcheted; see
 *    `expectNoNewNonTextFailures`. This is the only oracle that judges a
 *    control's boundary against the surface OUTSIDE it.
 *  - keyboard reachability of scrolling regions — WCAG 2.1.1.
 *  - no focusable element that paints nothing — WCAG 2.4.3/2.4.7.
 *  - reflow — WCAG 1.4.10, which axe has no rule for at all.
 */
export async function scan(page: Page, label: string): Promise<void> {
  await settle(page);
  await expectNotBlank(page, label);
  // TWO axe runs, deliberately, and this is not a style choice.
  //
  // `AxeBuilder.withTags()` and `AxeBuilder.withRules()` both write the same
  // `options.runOnly` field, so the second call SILENTLY REPLACES the first —
  // the axe-core/playwright source says so in as many words on `withRules`
  // ("Cannot be used with AxeBuilder#withTags"). Chained as
  // `.withTags(TAGS).withRules([...4 landmark rules])`, axe runs those FOUR
  // best-practice rules and NOT ONE WCAG RULE, while a green result reads
  // exactly like a full A/AA pass. For scale, `withTags(TAGS)` selects 69 of
  // axe-core 4.12's 105 rule definitions; the chained form executes 4.
  //
  // The landmark four are still wanted because they are best-practice rather
  // than WCAG-tagged, so `withTags` alone does not reach them — and this page
  // has the shape they catch: a sticky `<header role="banner">` above a
  // `<div id="app">` holding an `<aside class="cl-hero-why">`, two `<nav>`s
  // (the shared actions and the tablist wrapper), one `<main>` and a footer.
  const wcag = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const landmarks = await new AxeBuilder({ page })
    .withRules([
      'landmark-no-duplicate-banner',
      'landmark-unique',
      'landmark-one-main',
      'landmark-complementary-is-top-level',
    ])
    .analyze();
  const results = {
    violations: [...wcag.violations, ...landmarks.violations],
    incomplete: [...wcag.incomplete, ...landmarks.incomplete],
  };

  const violations = results.violations.map((v) => ({
    state: label,
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 8),
  }));
  softExpect(violations, `axe violations in state: ${label}`, []);

  // The `incomplete` bucket is asserted, not skimmed. `aria-prohibited-attr`
  // and `aria-required-children` appear ONLY here — never in `violations` — so
  // a gate that ignores this bucket cannot see either. Only `color-contrast`
  // is allowed to remain, and only because the arithmetic walk below judges
  // those ratios for real; no other rule is filtered out.
  const unexplainedIncomplete = results.incomplete
    .filter((v) => v.id !== 'color-contrast')
    .map((v) => ({
      state: label,
      id: v.id,
      nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 8),
    }));
  softExpect(unexplainedIncomplete, `axe incomplete results in state: ${label}`, []);

  const contrast = Array.from(new Set(formatContrastFailures(await auditContrast(page))));
  softExpect(contrast, `measured contrast failures in state: ${label}`, []);

  // axe's `label` rule accepts a bare `placeholder` as an accessible name, so a
  // deleted label can leave this gate green. See `control-names.ts`.
  const unnamed = formatControlNameFailures(await auditControlNames(page));
  softExpect(unnamed, `form controls named only by placeholder/title in state: ${label}`, []);

  // The aria-hidden walk, exemption lifted — axe skips this text entirely and
  // the default walk honours the same boundary, so this second call is the
  // ONLY thing that ever measures it. See `contrast.ts` for the inventory.
  const hiddenContrast = Array.from(
    new Set(
      formatContrastFailures(
        await auditContrast(page, '[aria-hidden="true"], [aria-hidden="true"] *', true)
      )
    )
  );
  softExpect(hiddenContrast, `measured aria-hidden contrast failures in state: ${label}`, []);

  await soft(() => expectNoNewNonTextFailures(page, label));
  await soft(() => expectScrollersReachable(page, label));
  await soft(() => expectNoInvisibleFocusTargets(page, label));
  await soft(() => expectNoHorizontalOverflow(page, label));
}

/** Load Order Leak in its only theme and prove its complete arrival state rendered. */
export async function boot(page: Page, theme: 'dark'): Promise<void> {
  page.setDefaultTimeout(20_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  /* Not page.goto: a suite that navigates and starts asserting cannot
   * tell this lab's server from anyone else's. See e2e/identity.ts. */
  await assertThisLab(page, '.');

  expect(
    await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches),
    'reduced-motion emulation must actually be in effect'
  ).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await assertSingleBanner(page);
  await assertListSemantics(page);

  await expect(page.locator('main#app')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: 'Order Leak' })).toBeVisible();
  await expect(page.locator('a.skip-link')).toHaveAttribute('href', '#app');
  await expect(page.locator('#app')).not.toBeEmpty();
  await expect(
    page.locator('#theme-toggle, #themeToggle, .theme-toggle, .theme-toggle-btn, [data-theme-toggle]')
  ).toHaveCount(0);

  await expect(page.getByRole('button', { name: 'Department', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page.getByRole('button', { name: 'Deterministic (DTE)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#row-count')).toHaveValue('240');
  await expect(page.locator('#population')).toHaveValue('matching');
  await expect(page.getByRole('button', { name: 'Reveal sealed truth' })).toBeDisabled();
  await expect(page.locator('.table-wrap')).toHaveCount(2);
  await expect(page.locator('details[open]')).toHaveCount(0);
  await expect(page.getByText('Choose a column and scheme', { exact: false })).toBeVisible();

  await settle(page);
  await expectNotBlank(page, `${theme} first paint`);
}

/**
 * Exercise every Order Leak rendering through reader-reachable controls.
 * Every action and every assertion starts from a fresh locator because render()
 * replaces all descendants of #app after column, scheme, query, recovery,
 * reveal, and select changes.
 */
export async function driveAllStates(page: Page, theme: string): Promise<void> {
  const scanAt = (state: string): Promise<void> => scan(page, `${theme} / ${state}`);

  await scanAt('arrival: department selected, 240 rows, recovery empty, details shut');

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('Tab');
  await expect(page.locator('a.skip-link')).toBeFocused();
  await scanAt('skip link focused and visible');

  await page.getByRole('button', { name: 'Run query on ciphertexts' }).click();
  await expect(page.getByText('Equality query for Finance matched', { exact: false })).toBeVisible();
  await scanAt('department equality query complete');
  await page.getByRole('button', { name: 'Run recovery' }).click();
  await expect(page.getByText('Frequency matching aligned', { exact: false })).toBeVisible();
  await scanAt('department frequency recovery complete');
  await page.getByRole('button', { name: 'Reveal sealed truth' }).click();
  await expect(page.locator('[data-verdict="recovery-score"]')).toBeVisible();
  await scanAt('department truth revealed and scored');

  await page.locator('#population').selectOption('shifted');
  await expect(page.locator('#population')).toHaveValue('shifted');
  await expect(page.getByText('Auxiliary population changed to shifted. Previous recovery retired.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reveal sealed truth' })).toBeDisabled();
  await scanAt('shifted public population retires the department recovery');
  await page.locator('#population').selectOption('mismatch');
  await page.getByRole('button', { name: 'Run recovery' }).click();
  await expect(page.locator('#app').getByRole('status')).toContainText('RECOVERY REJECTED: Auxiliary support mismatch');
  await expect(page.getByRole('button', { name: 'Reveal sealed truth' })).toBeDisabled();
  await scanAt('mismatched public support rejects department recovery');
  await page.locator('#population').selectOption('matching');
  await expect(page.locator('#population')).toHaveValue('matching');

  await page.getByRole('button', { name: 'Age', exact: true }).click();
  await page.getByRole('button', { name: 'Order-preserving (OPE)', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Age', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Order-preserving (OPE)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Run query on ciphertexts' }).click();
  await expect(page.getByText('Range query 30-40 matched', { exact: false })).toBeVisible();
  await scanAt('age range query complete');
  await page.getByRole('button', { name: 'Run recovery' }).click();
  await expect(page.getByText('Sorting attack aligned the dense', { exact: false })).toBeVisible();
  await scanAt('age sorting recovery complete');
  await page.getByRole('button', { name: 'Reveal sealed truth' }).click();
  await expect(page.locator('[data-verdict="recovery-score"]')).toBeVisible();
  await scanAt('age truth revealed and scored');

  await page.getByRole('button', { name: 'Salary', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Salary', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Run recovery' }).click();
  await expect(page.locator('#app').getByRole('status')).toContainText('Sorting attack incomplete: sparse support');
  await expect(page.getByRole('button', { name: 'Reveal sealed truth' })).toBeDisabled();
  await scanAt('salary OPE sorting attack explicitly incomplete');

  await page.getByRole('button', { name: 'Order-revealing (ORE)', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Order-revealing (ORE)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Run query on ciphertexts' }).click();
  await expect(page.getByText('Range query 73-149 matched', { exact: false })).toBeVisible();
  await scanAt('salary ORE query complete');
  await page.getByRole('button', { name: 'Run recovery' }).click();
  await expect(page.getByText('A simplified NKW-inspired CDF-boundary heuristic aligned', { exact: false })).toBeVisible();
  await scanAt('salary MSDB recovery complete');
  await page.getByRole('button', { name: 'Reveal sealed truth' }).click();
  await expect(page.locator('[data-verdict="recovery-score"]')).toBeVisible();
  await scanAt('salary truth revealed and scored');

  await page.getByRole('button', { name: 'Randomized control' }).click();
  await expect(page.getByRole('button', { name: 'Randomized control' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Try a query' }).click();
  // The control is measured, not exempted: the query really runs against it.
  await expect(page.getByText('matched 0 of 240 sealed rows', { exact: false })).toBeVisible();
  await scanAt('randomized control query returns no rows');
  await page.getByRole('button', { name: 'Run recovery' }).click();
  await expect(page.getByText('240 ciphertext buckets, largest 1', { exact: false })).toBeVisible();
  await scanAt('randomized control recovery finds no reusable bucket');
  await page.getByRole('button', { name: 'Reveal sealed truth' }).click();
  await expect(page.locator('[data-verdict="recovery-score"]')).toHaveText('NOTHING RECOVERED · 240 of 240 AMBIGUOUS');
  await scanAt('randomized control truth revealed');

  await page.locator('#row-count').selectOption('24');
  await expect(page.locator('#row-count')).toHaveValue('24');
  await expect(page.locator('[data-verdict="run-status"]')).toContainText('Synthetic dataset resized and resealed to 24 rows');
  await expect(page.getByRole('status').filter({ hasText: 'SAMPLE WARNING' })).toBeVisible();
  await scanAt('24-row sample warning visible and previous recovery retired');
  await page.locator('#row-count').selectOption('240');
  await expect(page.locator('#row-count')).toHaveValue('240');
  await expect(page.locator('[data-verdict="run-status"]')).toContainText('Synthetic dataset resized and resealed to 240 rows');
  await expect(page.getByRole('status').filter({ hasText: 'SAMPLE WARNING' })).toHaveCount(0);
  await scanAt('240-row dataset restored');

  await page.locator('details > summary', { hasText: 'Method notes and limits' }).click();
  await expect(page.locator('details[open]')).toHaveCount(1);
  await scanAt('method notes and limits open');

  await page.getByRole('button', { name: 'Department', exact: true }).hover();
  await scanAt('segmented column button hovered');
  await page.getByRole('button', { name: 'Try a query' }).hover();
  await scanAt('command button hovered');
  await page.locator('.cl-topbar a').first().hover();
  await scanAt('topbar brand link hovered');
  await page.locator('.cl-topbar a').last().hover();
  await scanAt('topbar source link hovered');

  await page.getByRole('button', { name: 'Run recovery' }).focus();
  await expect(page.getByRole('button', { name: 'Run recovery' })).toBeFocused();
  await scanAt('command button focused');
  await page.locator('#row-count').focus();
  await expect(page.locator('#row-count')).toBeFocused();
  await scanAt('row-count select focused');
  await page.locator('details > summary', { hasText: 'Method notes and limits' }).focus();
  await expect(page.locator('details > summary', { hasText: 'Method notes and limits' })).toBeFocused();
  await scanAt('details summary focused');
  await page.locator('.table-wrap').nth(0).focus();
  await expect(page.locator('.table-wrap').nth(0)).toBeFocused();
  await scanAt('sealed database scroller focused');
  await page.locator('.table-wrap').nth(1).focus();
  await expect(page.locator('.table-wrap').nth(1)).toBeFocused();
  await scanAt('recovered attacker scroller focused');

  // The Challenge: every folded part open, once with a finished batch for each exercise and once
  // with a run that stopped on an error.
  for (const summary of await page.locator('#challenge summary:visible').all()) await summary.click();
  for (const exercise of ['order-leak-departments', 'order-leak-salaries']) {
    await page.locator('#student-exercise').selectOption(exercise);
    await page.locator('#student-load-worked').click();
    await page.locator('#student-run').click();
    await expect(page.locator('#student-state')).toHaveAttribute('data-state', 'complete', { timeout: 120_000 });
    await expect(page.locator('#student-wins')).toHaveText('10');
    await scanAt(`Challenge result: ${exercise}`);
  }
  await page.locator('#student-code').fill('def recover(oracle) -> list:\n    raise RuntimeError("stopped on purpose")\n');
  await page.locator('#student-run').click();
  await expect(page.locator('#student-state')).toHaveAttribute('data-state', 'error', { timeout: 120_000 });
  await scanAt('Challenge error');
}
