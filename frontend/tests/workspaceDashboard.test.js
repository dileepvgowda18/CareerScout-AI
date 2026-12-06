import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readSource = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('workspace sidebar exposes Skill Gap & Learning Resources near Career Recommendations', async () => {
  const [app, routes] = await Promise.all([
    readSource('src/App.jsx'),
    readSource('src/pageRoutes.js'),
  ]);
  const careerGroup = app.indexOf("id: 'career-job'");
  const careerGroupEnd = app.indexOf("id: 'account'", careerGroup);
  const recommendationsItem = app.indexOf("key: 'recommendations'", careerGroup);
  const learningItem = app.indexOf("key: 'learning', label: 'Skill Gap & Learning Resources'", careerGroup);
  const jobDiscoveryItem = app.indexOf("key: 'jobDiscovery'", careerGroup);

  assert.ok(careerGroup >= 0);
  assert.ok(careerGroupEnd > careerGroup);
  assert.ok(recommendationsItem < learningItem && learningItem < jobDiscoveryItem && learningItem < careerGroupEnd);
  assert.match(app, /key: 'dashboard', label: 'Career Dashboard'/);
  assert.doesNotMatch(app, /id: 'learning-tools'/);
  assert.match(routes, /'overview'[\s\S]*?'learningDashboard'/);
  assert.match(app, /protectedPages = new Set\(\[[^\]]*'learning', 'learningResources'/);
  assert.match(app, /appShellPages = new Set\(\[[^\]]*'learning', 'learningResources'/);
  assert.match(app, /temporarilyHiddenPageKeys\.includes\(page\) \? 'dashboard' : page/);
  assert.match(app, /currentPage === 'learning' \|\| currentPage === 'learningResources'/);
});

test('career dashboard keeps saved career data and hidden learning implementations are preserved', async () => {
  const [app, overview, career, learning, card] = await Promise.all([
    readSource('src/App.jsx'),
    readSource('src/OverviewDashboard.jsx'),
    readSource('src/StudentDashboard.jsx'),
    readSource('src/InterviewStudio.jsx'),
    readSource('src/WorkspaceFeatureCard.jsx'),
  ]);

  assert.match(app, /onOpenJobDiscovery=\{\(\) => navigate\('jobDiscovery'\)\}/);
  assert.doesNotMatch(app, /onOpenQuestionBank|onBrowseQuestions/);
  assert.doesNotMatch(career, /onContinueLearning|Continue Learning|dashboard-learning/);
  assert.match(overview, /getDocs\(collection\(firestore, 'users', uid, 'skillProgress'\)\)/);
  assert.match(career, /getDocs\(query\([\s\S]*'jobApplications'/);
  assert.match(learning, /getDocs\(collection\(firestore, 'users', uid, 'skillProgress'\)\)/);
  assert.match(learning, /title="Learning Dashboard"[^>]*current/);
  assert.match(learning, /Skill Gap &amp; Learning Resources/);
  assert.doesNotMatch(learning, /Learning Hub|Interview Question Bank|AI Mock Interview|Coding Practice|HR Practice|Interview History/);
  assert.match(card, /if \(comingSoon \|\| current\)/);
  assert.match(card, /Coming Soon/);
  assert.match(card, /comingSoon \? 'disabled' : 'current'/);
});

test('workspace dashboards adapt to mobile and reduced-motion preferences', async () => {
  const css = await readSource('src/WorkspaceDashboard.css');

  assert.match(css, /@media \(max-width: 620px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /workspace-feature-grid--career/);
  assert.match(css, /workspace-feature-grid--learning/);
});

test('workspace dashboard uses distinct readable light and dark palettes', async () => {
  const [css, sharedCss] = await Promise.all([
    readSource('src/WorkspaceDashboard.css'),
    readSource('src/style.css'),
  ]);

  assert.match(css, /:root\[data-theme="light"\] \.dashboard-page/);
  assert.match(css, /--workspace-hero-bg:[\s\S]*?#ffffff/);
  assert.match(css, /--workspace-feature-bg:[\s\S]*?#ffffff/);
  assert.match(css, /--workspace-feature-text:\s*#241e31/);
  assert.match(css, /--workspace-feature-muted:\s*#625c70/);
  assert.match(css, /:root\[data-theme="light"\] \.workspace-hero--learning/);
  assert.match(sharedCss, /--page-background:\s*#f8f7fb/);
  assert.match(sharedCss, /--page-background:\s*#050505/);
  assert.match(sharedCss, /--accent-primary:\s*#7c3aed/);
  assert.match(sharedCss, /--accent-primary:\s*#8b5cf6/);
});

test('route content transitions use shared page/card motion and globally respect reduced motion', async () => {
  const [pageContent, css] = await Promise.all([
    readSource('src/PageContent.js'),
    readSource('src/style.css'),
  ]);

  assert.match(pageContent, /className: 'page-transition'/);
  for (const pageClass of [
    '.profile-page',
    '.recommendations-page',
    '.skill-gap-page',
    '.job-discovery-page',
    '.job-tracker-page',
    '.resume-builder-page',
    '.settings-page',
    '.auth-page',
  ]) {
    assert.ok(css.includes(pageClass), `${pageClass} should receive shared page motion`);
  }
  assert.match(css, /@keyframes app-page-enter/);
  assert.match(css, /@keyframes app-card-enter/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?animation-duration:\s*0\.01ms !important/);
});
