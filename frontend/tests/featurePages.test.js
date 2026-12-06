import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readSource = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('career and learning detail pages use the shared feature header and accent identity', async () => {
  const pages = [
    ['src/StudentProfile.jsx', 'cyan'],
    ['src/CareerRecommendations.jsx', 'violet'],
    ['src/SkillGapLearning.jsx', 'cyan'],
    ['src/JobDiscovery.jsx', 'teal'],
    ['src/JobMatchAnalyzer.jsx', 'indigo'],
    ['src/JobApplicationTracker.jsx', 'amber'],
    ['src/ResumeBuilder.jsx', 'blue'],
    ['src/LearningHub.jsx', 'violet'],
    ['src/InterviewQuestionBank.jsx', 'pink'],
    ['src/SettingsPage.jsx', 'indigo'],
  ];

  await Promise.all(pages.map(async ([file, tone]) => {
    const source = await readSource(file);
    assert.match(source, /FeaturePageIntro/, `${file} should use the shared feature header`);
    assert.match(source, new RegExp(`feature-page--${tone}`), `${file} should have its feature accent`);
  }));
});

test('feature pages have separate light and dark palettes plus reduced-motion support', async () => {
  const [component, styles, authStyles, authPage, motion] = await Promise.all([
    readSource('src/FeaturePageIntro.jsx'),
    readSource('src/FeaturePage.css'),
    readSource('src/style.css'),
    readSource('src/AuthPanel.jsx'),
    readSource('src/usePageReveal.js'),
  ]);

  assert.match(styles, /--feature-hero-bg:[^;]*#fff/);
  assert.match(styles, /:root\[data-theme="dark"\] \.feature-page \{[\s\S]*?#15172b/);
  assert.match(styles, /:root\[data-theme="dark"\] \.feature-page--cyan/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(component, /usePageReveal\('\.feature-page'\)/);
  assert.match(motion, /IntersectionObserver/);
  assert.match(motion, /MutationObserver/);
  assert.match(motion, /prefers-reduced-motion: reduce/);
  assert.match(motion, /1600/);
  assert.match(styles, /data-scroll-reveal="ready"/);
  assert.match(authPage, /className="auth-page auth-feature-page"/);
  assert.match(authStyles, /:root\[data-theme="dark"\] \.auth-feature-page \.auth-panel/);
});

test('all dashboard families reveal their content and dynamic feature pages have nested targets', async () => {
  const [overview, career, learning, motion] = await Promise.all([
    readSource('src/OverviewDashboard.jsx'),
    readSource('src/StudentDashboard.jsx'),
    readSource('src/InterviewStudio.jsx'),
    readSource('src/usePageReveal.js'),
  ]);

  for (const [file, source] of [
    ['overview dashboard', overview],
    ['career dashboard', career],
    ['learning dashboard', learning],
  ]) {
    assert.match(source, /usePageReveal\('\.dashboard-page'\)/, `${file} should observe its page root`);
    assert.match(source, /ref=\{motionRootRef\}/, `${file} should attach the observed root`);
  }

  for (const target of [
    '.career-card-heading > *',
    '.career-fit > *',
    '.recommendation-tags > li',
    '.job-discovery-search',
    '.job-discovery-roadmap li',
    '.job-discovery-info-item > *',
    '.job-tracker-summary > article',
    '.job-tracker-card-actions > *',
    '.job-match-score',
    '.job-match-skill-list > li',
    '.resume-editor-section',
    '.resume-document-section',
    '.resume-document-entry',
    '.skill-language-result',
    '.skill-resource > *',
    '.learning-hub-topic',
    '.question-bank-result',
    '.settings-section',
    '.settings-form > *',
    '.profile-history-item',
    '.profile-project-cards > article > *',
    '.dashboard-recommendations',
    '.dashboard-career-heading > *',
    '.dashboard-activity-list > li > *',
    '.dashboard-activity-list > li',
  ]) {
    assert.ok(motion.includes(target), `shared reveal coverage should include ${target}`);
  }
});

test('off-screen reveal targets remain pending until they enter the viewport', async () => {
  const motion = await readSource('src/usePageReveal.js');

  assert.match(motion, /revealPendingInViewport/);
  assert.match(motion, /document\.addEventListener\('scroll', revealPendingInViewport/);
  assert.match(motion, /fallbackTimer = window\.setTimeout\(\(\) => \{\s*fallbackTimer = undefined;\s*revealPendingInViewport\(\);/);
  assert.doesNotMatch(motion, /targets\.forEach\(\(element\) => markVisible\(element, isInViewport\(element\)\)\)/);
});

test('entrance animations release transforms for hover and tracker counts respect reduced motion', async () => {
  const [featureStyles, dashboardStyles, sharedStyles, tracker] = await Promise.all([
    readSource('src/FeaturePage.css'),
    readSource('src/WorkspaceDashboard.css'),
    readSource('src/style.css'),
    readSource('src/JobApplicationTracker.jsx'),
  ]);

  assert.match(featureStyles, /\.feature-page \[data-scroll-reveal="visible"\] \{\s*animation:[^;]+backwards;/);
  assert.match(dashboardStyles, /\.dashboard-page \[data-scroll-reveal="visible"\] \{\s*animation:[^;]+backwards;/);
  assert.match(sharedStyles, /animation: app-card-enter[^;]+backwards;/);
  assert.doesNotMatch(featureStyles, /feature-ambient-drift[^;]*infinite/);
  assert.doesNotMatch(dashboardStyles, /workspace-ambient-drift[^;]*infinite/);
  assert.match(tracker, /function useAnimatedCount\(value\)/);
  assert.match(tracker, /prefers-reduced-motion: reduce/);
  assert.match(tracker, /requestAnimationFrame\(animate\)/);
  assert.match(tracker, /<strong aria-label=\{String\(summary\.total\)\}>\{animatedTotal\}<\/strong>/);
});

test('dark theme uses shared navy and violet design tokens across app and feature cards', async () => {
  const [shared, feature, dashboard] = await Promise.all([
    readSource('src/style.css'),
    readSource('src/FeaturePage.css'),
    readSource('src/WorkspaceDashboard.css'),
  ]);
  const designTokens = `${shared}\n${dashboard}`;

  for (const token of [
    '--surface-card:',
    '--surface-card-elevated:',
    '--gradient-primary:',
    '--gradient-heading:',
    '--glow-primary:',
    '--glow-secondary:',
  ]) {
    assert.ok(designTokens.includes(token), `shared design tokens should include ${token}`);
  }
  assert.match(shared, /--page-background:\s*#050505/);
  assert.match(shared, /button\.text-action\s*\{[^}]*background:\s*transparent/);
  assert.match(`${feature}\n${dashboard}`, /careerscout-ambient-shift 36s/);
  assert.match(`${shared}\n${feature}\n${dashboard}`, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation: none !important/);
  assert.match(feature, /:root\[data-theme="dark"\] \.feature-page \{[\s\S]*?--feature-accent:\s*#a78bfa;[\s\S]*?--feature-panel-bg:[\s\S]*?linear-gradient/);
  assert.match(feature, /:root\[data-theme="dark"\] \.feature-page :is\([\s\S]*?\.profile-section[\s\S]*?\.settings-section/);
  assert.match(feature, /feature-page \.resume-print-document \{[\s\S]*?background: #fff/);
  assert.match(dashboard, /:root\[data-theme="dark"\] \.dashboard-section[\s\S]*?background: var\(--surface-card\)/);
  assert.match(dashboard, /:root\[data-theme="dark"\] \.workspace-feature-icon--green\s*\{[^}]*linear-gradient/);
  assert.match(dashboard, /:root\[data-theme="dark"\] \.workspace-recommended-card\s*\{[\s\S]*?background: linear-gradient/);
});
