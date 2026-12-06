import axe from 'axe-core';
import { expect, test } from '@playwright/test';
import { Timestamp, doc, setDoc } from 'firebase/firestore';
import {
  createVerifiedAccount,
  createRulesTestEnvironment,
  installNetworkBoundary,
  openWorkspacePage,
  signInThroughApp,
} from './support.js';

async function mockBackend(page, { onJobSearch } = {}) {
  await installNetworkBoundary(page);
  await page.route('http://127.0.0.1:8000/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/health') {
      await route.fulfill({ json: { status: 'ok' } });
      return;
    }
    if (url.pathname === '/api/job-discovery') {
      onJobSearch?.();
      await route.fulfill({
        json: {
          jobs: [],
          source: 'Remotive',
          sources: ['Remotive'],
          providerErrors: [],
          providerStatus: [],
          fetchedAt: '2026-01-15T12:00:00Z',
          cached: false,
        },
      });
      return;
    }
    if (url.pathname === '/api/learning-resources') {
      await route.fulfill({ json: { videos: [], nextPageToken: null } });
      return;
    }
    await route.fulfill({ status: 503, json: { detail: 'Not configured in accessibility tests.' } });
  });
}

async function getAxeViolations(page, label) {
  const motionStyles = await page.addStyleTag({
    content: `
      *,
      *::before,
      *::after {
        animation: none !important;
        transition: none !important;
        scroll-behavior: auto !important;
      }
    `,
  });
  let results;
  try {
    await page.addScriptTag({ content: axe.source });
    results = await page.evaluate(async () => window.axe.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    }));
  } finally {
    await motionStyles.evaluate((element) => element.remove());
  }
  const details = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    description: violation.description,
    nodes: violation.nodes.map((node) => ({
      target: node.target,
      summary: node.failureSummary,
      html: node.html,
    })),
  }));
  return details.map((violation) => ({ page: label, ...violation }));
}

function expectNoAxeViolations(violations) {
  expect(violations, 'axe accessibility violations').toEqual([]);
}

async function scrollPageAndCapture(page, testInfo, name) {
  const viewportHeight = await page.evaluate(() => window.innerHeight);
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let top = 0; top < pageHeight; top += Math.max(1, viewportHeight - 100)) {
    await page.evaluate((scrollTop) => window.scrollTo({ top: scrollTop, behavior: 'instant' }), top);
    await page.waitForTimeout(80);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(500);
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });
}

test('axe checks the public landing and sign-in pages', async ({ page }) => {
  await mockBackend(page);
  const violations = [];
  await page.goto('/');
  violations.push(...await getAxeViolations(page, 'landing page'));

  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  violations.push(...await getAxeViolations(page, 'sign-in page'));
  expectNoAxeViolations(violations);
});

test('keyboard navigation exposes focus and moves focus to the new SPA page heading', async ({ page }) => {
  await mockBackend(page);
  await page.goto('/');
  await page.keyboard.press('Tab');
  const homeLink = page.locator('header').getByRole('link', { name: 'CareerScout AI' });
  await expect(homeLink).toBeFocused();
  const outline = await homeLink.evaluate((element) => (
    getComputedStyle(element).outlineStyle
  ));
  expect(outline).not.toBe('none');

  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const signInHeading = page.getByRole('heading', { name: 'Welcome back.' });
  await expect(signInHeading).toBeFocused();

  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: 'Email address' })).toBeFocused();
  await expect(page.getByLabel('Password')).toHaveAccessibleName('Password');
});

test('screen-reader status and alert regions announce controlled loading and API errors', async ({ page }) => {
  let releaseResponse;
  let markSearchStarted;
  const waitingForSearch = new Promise((resolve) => { markSearchStarted = resolve; });
  const pendingResponse = new Promise((resolve) => { releaseResponse = resolve; });
  await mockBackend(page, {
    onJobSearch: markSearchStarted,
  });
  await page.route('http://127.0.0.1:8000/api/job-discovery', async (route) => {
    markSearchStarted();
    await pendingResponse;
    await route.fulfill({ status: 503, json: { detail: 'Synthetic service failure.' } });
  });
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);
  await openWorkspacePage(page, 'Job Discovery');
  await page.getByRole('button', { name: 'Discover Jobs' }).click();

  await waitingForSearch;
  await expect(page.getByRole('status').filter({ hasText: 'Loading job listings' })).toBeVisible();
  releaseResponse();
  await expect(page.getByRole('alert')).toContainText('Synthetic service failure.');
});

test('authenticated feature pages reveal nested content and pass axe checks', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await mockBackend(page);
  const violations = [];
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);

  for (const [pageName, revealSelector] of [
    ['Student Profile', '.profile-showcase'],
    ['Job Discovery', '.job-discovery-search'],
    ['Job Application Tracker', '.job-tracker-empty'],
    ['Resume Builder', '.resume-editor-section'],
    ['Skill Gap & Learning Resources', '.skill-gap-state'],
  ]) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await openWorkspacePage(page, pageName);
    if (pageName === 'Student Profile') {
      await expect(page.getByRole('region', { name: 'Profile overview' })).toBeVisible();
    } else {
      await expect(page.locator('.feature-page-intro h1').first()).toBeVisible();
    }
    const revealTarget = page.locator(revealSelector).first();
    await expect(revealTarget).toBeVisible();
    await revealTarget.scrollIntoViewIfNeeded();
    await expect(revealTarget).toHaveAttribute('data-scroll-reveal', 'visible');
    await scrollPageAndCapture(page, testInfo, pageName.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
    violations.push(...await getAxeViolations(page, pageName));
    if (pageName === 'Student Profile') {
      for (const [label, routeHeading] of [
        ['Create / Edit Profile', /Create your profile|Edit your profile/],
        ['Profile History', 'Profile history'],
      ]) {
        await page.getByRole('button', { name: label, exact: true }).click();
        await expect(page.getByRole('heading', { level: 1, name: routeHeading })).toBeVisible();
        violations.push(...await getAxeViolations(page, routeHeading));
      }
      await page.getByRole('button', { name: 'Profile Overview', exact: true }).click();
    }
  }
  expectNoAxeViolations(violations);
});

test('career recommendations, job match, and settings reveal and capture full pages', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await mockBackend(page);
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);

  for (const [pageName, revealSelector] of [
    ['Career Recommendations', '.recommendation-state'],
    ['AI Job Match Analyzer', '.job-match-form'],
    ['Settings', '.settings-section'],
  ]) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await openWorkspacePage(page, pageName);
    await expect(page.locator('.feature-page-intro h1').first()).toBeVisible();
    const revealTarget = page.locator(revealSelector).first();
    await expect(revealTarget).toBeVisible();
    await page.evaluate((selector) => {
      document.querySelector(selector)?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, revealSelector);
    await expect(revealTarget).toHaveAttribute('data-scroll-reveal', 'visible');
    await scrollPageAndCapture(page, testInfo, pageName.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  }
});

test('career dashboard lower sections reveal after the fallback timeout', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await mockBackend(page);
  await page.setViewportSize({ width: 1280, height: 480 });
  const account = await createVerifiedAccount();
  const testEnvironment = await createRulesTestEnvironment();

  try {
    await testEnvironment.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await Promise.all([
        setDoc(doc(db, 'users', account.uid, 'careerRecommendations', 'motion-check'), {
          generatedAt: Timestamp.fromDate(new Date('2026-03-01T10:00:00Z')),
          careerRecommendations: [{
            careerPath: 'Synthetic Product Engineer',
            compatibilityScore: 88,
            whyItSuits: 'This saved pathway matches the profile details in this emulator test.',
            relevantSkills: ['React', 'TypeScript'],
          }],
        }),
        setDoc(doc(db, 'users', account.uid, 'profileHistory', 'motion-check'), {
          savedAt: Timestamp.fromDate(new Date('2026-03-02T10:00:00Z')),
        }),
      ]);
    });

    await signInThroughApp(page, account);
    const recommendations = page.locator('.dashboard-recommendations');
    const activity = page.locator('.dashboard-activity').first();
    await expect(recommendations.getByRole('heading', { name: 'Career recommendations' })).toBeVisible();
    await expect(activity.getByRole('heading', { name: 'Recent activity' })).toBeVisible();
    await expect(recommendations).toHaveAttribute('data-scroll-reveal', 'pending');
    await page.waitForTimeout(1800);
    await expect(recommendations).toHaveAttribute('data-scroll-reveal', 'pending');

    await recommendations.scrollIntoViewIfNeeded();
    await expect(recommendations).toHaveAttribute('data-scroll-reveal', 'visible');
    const career = page.locator('.dashboard-career').first();
    await expect(career).toHaveAttribute('data-scroll-reveal', 'visible');
    await expect(career.locator('.dashboard-career-heading > span')).toHaveAttribute('data-scroll-reveal', 'visible');
    await expect(career.locator('.recommendation-tags > li').first()).toHaveAttribute('data-scroll-reveal', 'visible');

    await activity.scrollIntoViewIfNeeded();
    await expect(activity).toHaveAttribute('data-scroll-reveal', 'visible');
    const activityEntry = activity.locator('.dashboard-activity-list > li').first();
    await expect(activityEntry).toHaveAttribute('data-scroll-reveal', 'visible');
    await expect(activityEntry.locator('.dashboard-activity-mark')).toHaveAttribute('data-scroll-reveal', 'visible');
    await expect(activityEntry.locator('div > strong')).toHaveAttribute('data-scroll-reveal', 'visible');
    await page.screenshot({ path: testInfo.outputPath('career-dashboard-lower.png') });
    await scrollPageAndCapture(page, testInfo, 'career-dashboard');
  } finally {
    await testEnvironment.cleanup();
  }
});

test('mobile navigation is operable and reduced-motion preferences are respected', async ({ page }) => {
  await mockBackend(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');

  const menuButton = page.getByRole('button', { name: 'Open navigation menu' });
  await expect(menuButton).toBeVisible();
  await menuButton.focus();
  await expect(menuButton).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Close navigation menu' })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Features' })).toBeVisible();

  const motionValues = await page.locator('.hero-copy').evaluate((element) => ({
    animationDuration: getComputedStyle(element).animationDuration,
    scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
  }));
  expect(Number.parseFloat(motionValues.animationDuration)).toBeLessThanOrEqual(0.00001);
  expect(motionValues.scrollBehavior).toBe('auto');
});

test('workspace and feature ambient motion stops when reduced motion is preferred', async ({ page }) => {
  await mockBackend(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);

  for (const [pageName, selector] of [
    ['Career Dashboard', '.workspace-dashboard'],
    ['Job Discovery', '.feature-page'],
  ]) {
    await openWorkspacePage(page, pageName);
    await expect(page.locator(selector).first()).toHaveCSS('animation-name', 'none');
  }
});

test('native confirmation dialog can be dismissed without deleting an application', async ({ page }) => {
  await mockBackend(page);
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);
  await openWorkspacePage(page, 'Job Application Tracker');

  await page.getByRole('button', { name: 'Add application' }).click();
  await page.getByLabel('Company name').fill('Synthetic Dialog Company');
  await page.getByRole('textbox', { name: 'Job title' }).fill('Synthetic Dialog Role');
  await page.getByRole('button', { name: 'Add application', exact: true }).last().click();
  const application = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: 'Synthetic Dialog Role' }),
  });
  await application.scrollIntoViewIfNeeded();
  await expect(application).toHaveAttribute('data-scroll-reveal', 'visible');
  await expect(application.getByText('Saved', { exact: true })).toBeVisible();
  const dialogPromise = page.waitForEvent('dialog');
  const deletion = application.getByRole('button', { name: 'Delete' }).click();
  const dialog = await dialogPromise;
  expect(dialog.type()).toBe('confirm');
  expect(dialog.message()).toContain('Synthetic Dialog Role');
  await page.keyboard.press('Escape');
  await dialog.dismiss();
  await deletion;
  await expect(application.getByRole('heading', { name: 'Synthetic Dialog Role' })).toBeVisible();
});

test('unauthenticated protected-route redirection retains accessible sign-in controls', async ({ page }) => {
  await mockBackend(page);
  for (const hash of ['#student-profile', '#student-profile-edit', '#student-profile-history']) {
    await page.goto(`/${hash}`);
    await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Email address' })).toHaveAccessibleName('Email address');
    await expect(page.getByLabel('Password')).toHaveAccessibleName('Password');
    expectNoAxeViolations(await getAxeViolations(page, `protected route ${hash} sign-in page`));
  }
});
