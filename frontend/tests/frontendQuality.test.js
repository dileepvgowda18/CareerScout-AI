import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readSource = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('feature pages remain lazy-loaded while the authentication shell stays eager', async () => {
  const app = await readSource('src/App.jsx');
  const pageFiles = [
    'SettingsPage.jsx',
    'StudentProfile.jsx',
    'CareerRecommendations.jsx',
    'SkillGapLearning.jsx',
    'JobMatchAnalyzer.jsx',
    'JobApplicationTracker.jsx',
    'JobDiscovery.jsx',
    'StudentDashboard.jsx',
    'LearningHub.jsx',
    'InterviewStudio.jsx',
    'InterviewQuestionBank.jsx',
    'OverviewDashboard.jsx',
    'ResumeBuilder.jsx',
    'UsernameSetup.jsx',
  ];

  for (const file of pageFiles) {
    assert.match(app, new RegExp(`lazy\\(\\(\\) => import\\(['"]\\./${file}['"]\\)\\)`), `${file} should be lazy-loaded`);
  }
  assert.match(app, /import AuthPanel from ['"]\.\/AuthPanel\.jsx['"]/);
  assert.doesNotMatch(app, /lazy\(\(\) => import\(['"]\.\/AuthPanel\.jsx['"]\)/);
});

test('hidden feature pages retain their implementations without visible navigation entries', async () => {
  const [app, routes, overview, studio, learningHub, questionBank] = await Promise.all([
    readSource('src/App.jsx'),
    readSource('src/pageRoutes.js'),
    readSource('src/OverviewDashboard.jsx'),
    readSource('src/InterviewStudio.jsx'),
    readSource('src/LearningHub.jsx'),
    readSource('src/InterviewQuestionBank.jsx'),
  ]);
  const sidebarStart = app.indexOf('const sidebarSections = [');
  const sidebarEnd = app.indexOf('function renderSidebarItems', sidebarStart);
  assert.ok(sidebarStart >= 0 && sidebarEnd > sidebarStart);
  const learningSidebar = app.slice(sidebarStart, sidebarEnd);

  assert.match(routes, /temporarilyHiddenPageKeys = Object\.freeze\(\[[\s\S]*?'learningHub'[\s\S]*?'interviewStudio'[\s\S]*?'questionBank'/);
  assert.match(routes, /temporarilyHiddenPageKeys\.includes\(page\) \? 'dashboard' : page/);
  assert.match(app, /temporarilyHiddenPageKeys\.includes\(page\) \? 'dashboard' : page/);
  for (const feature of ['Learning Hub', 'Interview Question Bank', 'AI Mock Interview', 'Coding Practice', 'HR Practice', 'Interview History']) {
    assert.doesNotMatch(learningSidebar, new RegExp(feature));
    assert.doesNotMatch(overview, new RegExp(feature));
    assert.doesNotMatch(studio, new RegExp(feature));
  }
  assert.match(app, /lazy\(\(\) => import\(['"]\.\/LearningHub\.jsx['"]\)\)/);
  assert.match(app, /lazy\(\(\) => import\(['"]\.\/InterviewQuestionBank\.jsx['"]\)\)/);
  assert.match(learningHub, /learning-hub-title/);
  assert.match(questionBank, /question-bank-title/);
});

test('hidden routes redirect while dashboard implementations and saved career data remain intact', async () => {
  const [app, learningDashboard, careerDashboard, overview] = await Promise.all([
    readSource('src/App.jsx'),
    readSource('src/InterviewStudio.jsx'),
    readSource('src/StudentDashboard.jsx'),
    readSource('src/OverviewDashboard.jsx'),
  ]);

  assert.match(app, /protectedPages = new Set\(\['dashboard'/);
  assert.match(app, /appShellPages = new Set\(\['dashboard'/);
  assert.match(app, /temporarilyHiddenPageKeys\.includes\(page\) \? 'dashboard' : page/);
  assert.match(app, /isTemporarilyHiddenPageHash\(currentHash\)/);
  const protectedPageKeys = app.match(/const protectedPages = new Set\(\[([^\]]*)\]\);/);
  const appShellPageKeys = app.match(/const appShellPages = new Set\(\[([^\]]*)\]\);/);
  assert.ok(protectedPageKeys);
  assert.ok(appShellPageKeys);
  assert.doesNotMatch(protectedPageKeys[1], /'overview'|'learningDashboard'/);
  assert.doesNotMatch(appShellPageKeys[1], /'overview'|'learningDashboard'/);
  assert.match(protectedPageKeys[1], /'learning', 'learningResources'/);
  assert.match(appShellPageKeys[1], /'learning', 'learningResources'/);
  assert.match(app, /currentPage === 'overview' && hasVerifiedAccess\(authUser\)/);
  assert.match(app, /currentPage === 'learningDashboard' && hasVerifiedAccess\(authUser\)/);
  assert.match(app, /onOpenLearningDashboard=\{\(\) => navigate\('learningDashboard'\)\}/);
  assert.match(app, /onOpenCareerDashboard=\{\(\) => navigate\('dashboard'\)\}/);
  assert.match(learningDashboard, /collection\(firestore, 'users', uid, 'skillProgress'\)/);
  assert.match(learningDashboard, /getRemainingLearningSkills/);
  assert.match(learningDashboard, /Skill Gap &amp; Learning Resources/);
  assert.doesNotMatch(learningDashboard, /Learning Hub|Interview Question Bank|AI Mock Interview|Coding Practice|HR Practice|Interview History/);
  assert.match(careerDashboard, /collection\(firestore, 'users', uid, 'jobApplications'\)/);
  assert.match(careerDashboard, /title="Resume Builder"/);
  assert.match(careerDashboard, /title="Job Application Tracker"/);
  assert.match(careerDashboard, /Recent job applications/);
  assert.match(careerDashboard, /Resume status/);
  assert.match(careerDashboard, /not saved as a persistent resume/);
  assert.match(careerDashboard, /Recommended next career actions/);
  assert.doesNotMatch(careerDashboard, /Continue learning|Continue Learning|Learning Pathway|onContinueLearning/);
  assert.doesNotMatch(careerDashboard, /dashboard-learning|dashboard-skill-list/);
  assert.match(overview, /collection\(firestore, 'users', uid, 'skillProgress'\)/);
  assert.match(overview, /WorkspaceProgressRing/);
  assert.doesNotMatch(overview, /Learning Hub|Interview Question Bank|AI Mock Interview|Coding Practice|HR Practice|Interview History/);
});

test('sidebar Coming Soon handling remains available while Career Roadmap is active', async () => {
  const app = await readSource('src/App.jsx');
  const routes = await readSource('src/pageRoutes.js');
  const sidebarStart = app.indexOf('const sidebarSections = [');
  const sidebarEnd = app.indexOf('function renderSidebarItems', sidebarStart);
  const sidebar = app.slice(sidebarStart, sidebarEnd);

  assert.match(app, /if \(item\.comingSoon\)/);
  assert.match(app, /className="sidebar-link sidebar-link--coming-soon"/);
  assert.match(app, /aria-disabled="true"/);
  assert.match(app, /sidebar-coming-soon">Coming Soon/);
  assert.match(sidebar, /Career Roadmap/);
  assert.doesNotMatch(sidebar, /comingSoon:\s*true/);
  assert.match(sidebar, /\{ key: 'careerRoadmap', label: 'Career Roadmap', icon: 'map' \}/);
  assert.doesNotMatch(sidebar, /Job Preparation/);
  assert.match(routes, /temporarilyHiddenPageKeys = Object\.freeze\(\[[\s\S]*?'jobPreparation'/);
});

test('document and page loading/error states expose core accessible semantics', async () => {
  const [html, outlet, app] = await Promise.all([
    readSource('index.html'),
    readSource('src/PageContent.js'),
    readSource('src/App.jsx'),
  ]);

  assert.match(html, /<html lang="en"(?:\s|>)/);
  assert.match(html, /name="viewport"/);
  assert.match(outlet, /role:\s*'status'/);
  assert.match(outlet, /'aria-live':\s*'polite'/);
  assert.match(outlet, /'aria-busy':\s*'true'/);
  assert.match(outlet, /role:\s*'alert'/);
  assert.match(outlet, /'Retry'/);
  assert.match(app, /<main\b/);
});

test('saved dark theme is bootstrapped before the React module loads', async () => {
  const html = await readSource('index.html');
  const themeBootstrap = html.indexOf("localStorage.getItem('careerscout-theme-preference')");
  const reactModule = html.indexOf('<script type="module"');

  assert.match(html, /<html\b[^>]*data-theme="dark"/);
  assert.match(html, /localStorage\.getItem\('careerscout-theme-preference'\) === 'light'/);
  assert.notEqual(themeBootstrap, -1);
  assert.ok(themeBootstrap < reactModule);
});

test('theme changes update the document, persist the preference, and match the browser chrome', async () => {
  const [app, settings] = await Promise.all([
    readSource('src/App.jsx'),
    readSource('src/SettingsPage.jsx'),
  ]);

  assert.match(app, /document\.documentElement\.dataset\.theme = theme/);
  assert.match(app, /writeThemePreference\(theme\)/);
  assert.match(app, /theme === 'dark' \? '#050505' : '#f8f7fb'/);
  assert.match(settings, /onClick=\{\(\) => onThemeChange\(option\)\}/);
});

test('OTP password reset panel has a readable light-theme surface and inputs', async () => {
  const otpCss = await readSource('src/OtpCodeInput.css');

  assert.match(otpCss, /:root\[data-theme="light"\] \.auth-panel\.auth-panel--otp/);
  assert.match(otpCss, /:root\[data-theme="light"\] \.otp-digit-input \{[^}]*background:\s*#ffffff/);
  assert.match(otpCss, /:root\[data-theme="light"\] \.otp-code-field legend \{[^}]*color:\s*#433b52/);
  assert.match(otpCss, /:root\[data-theme="light"\] \.otp-feedback--error \{[^}]*background:\s*#fff3f4/);
});

test('navigation focus only runs for explicit route or browser history navigation', async () => {
  const [app, navigation] = await Promise.all([
    readSource('src/App.jsx'),
    readSource('src/navigationAccessibility.js'),
  ]);

  assert.match(app, /setNavigationRevision\(\(revision\) => revision \+ 1\)/);
  assert.match(app, /window\.addEventListener\('hashchange', syncPageFromLocation\)/);
  assert.match(app, /window\.addEventListener\('popstate', syncPageFromLocation\)/);
  assert.match(app, /if \(navigationRevision === 0\) return/);
  assert.match(app, /focusNavigationContent\(pageFocusRootRef\.current/);
  assert.match(app, /\}, \[navigationRevision\]\)/);
  assert.match(navigation, /target\.focus\(\{ preventScroll: true \}\)/);
});

test('live regions are scoped to concise status updates rather than whole page results', async () => {
  const [app, jobs, matching, pageContent] = await Promise.all([
    readSource('src/App.jsx'),
    readSource('src/JobDiscovery.jsx'),
    readSource('src/JobMatchAnalyzer.jsx'),
    readSource('src/PageContent.js'),
  ]);

  assert.doesNotMatch(app, /className="app-main" aria-live=/);
  assert.doesNotMatch(jobs, /className="job-discovery-results"[^>]*aria-live=/);
  assert.match(jobs, /className="job-discovery-coverage"[^>]*>\s*<p role="status" aria-live="polite">/);
  assert.doesNotMatch(matching, /className="job-match-results"[^>]*aria-live=/);
  assert.match(matching, /className="job-match-results-header" role="status" aria-live="polite"/);
  assert.match(pageContent, /role:\s*'status'/);
  assert.match(pageContent, /role:\s*'alert'/);
});

test('global keyboard focus, reduced motion, and mobile breakpoints remain configured', async () => {
  const css = await readSource('src/style.css');

  assert.match(css, /:focus-visible\s*\{\s*outline:/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /@media\s*\(max-width:\s*360px\)/);
  assert.match(css, /@media\s*\(max-width:\s*560px\)/);
});
