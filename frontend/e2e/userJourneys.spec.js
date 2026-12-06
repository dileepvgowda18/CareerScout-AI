import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { collection, doc, getDocs, setDoc } from 'firebase/firestore';
import {
  createRulesTestEnvironment,
  createVerifiedAccount,
  installNetworkBoundary,
  openWorkspacePage,
  signInThroughApp,
} from './support.js';

async function mockBackend(page, { jobs = [] } = {}) {
  await installNetworkBoundary(page);
  await page.route('http://127.0.0.1:8000/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/health') {
      await route.fulfill({ json: { status: 'ok', message: 'E2E mock backend' } });
      return;
    }
    if (url.pathname === '/api/job-discovery') {
      await route.fulfill({
        json: {
          jobs,
          source: 'Remotive',
          sources: ['Remotive'],
          providerStatus: [{ name: 'Remotive', status: 'ok', listingCount: jobs.length, matchedCount: jobs.length }],
          providerErrors: [],
          fetchedAt: '2026-01-15T12:00:00Z',
          cached: false,
        },
      });
      return;
    }
    if (url.pathname === '/api/learning-resources') {
      expect(route.request().headers().authorization).toMatch(/^Bearer .+/);
      await route.fulfill({
        json: {
          videos: [{
            videoId: 'synthetic-e2e-video',
            title: 'Synthetic learning resource',
            channelName: 'E2E Learning Channel',
            videoUrl: 'https://www.youtube.com/watch?v=synthetic-e2e-video',
            thumbnailUrl: '',
          }],
          nextPageToken: null,
        },
      });
      return;
    }
    await route.fulfill({ status: 503, json: { detail: 'Not configured in E2E tests.' } });
  });
}

async function revealVisiblePendingTargets(page, pageSelector) {
  const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
  const viewportHeight = await page.evaluate(() => window.innerHeight);
  for (let top = 0; top <= pageHeight; top += Math.max(1, viewportHeight - 120)) {
    await page.evaluate((scrollTop) => window.scrollTo({ top: scrollTop, behavior: 'instant' }), top);
    await page.waitForTimeout(120);
  }
  await page.locator(pageSelector).first().evaluate(async (root) => {
    const scrollableContainers = [...root.querySelectorAll('*')].filter((element) => {
      const style = window.getComputedStyle(element);
      return element.scrollHeight > element.clientHeight
        && (style.overflowY === 'auto' || style.overflowY === 'scroll');
    });

    for (const container of scrollableContainers) {
      const maxScroll = container.scrollHeight - container.clientHeight;
      const step = Math.max(1, container.clientHeight - 40);
      for (let top = 0; top <= maxScroll; top += step) {
        container.scrollTop = top;
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      container.scrollTop = maxScroll;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      container.scrollTop = 0;
    }
  });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForTimeout(200);
}

test('Auth emulator account can sign in to protected pages and sign out', async ({ page }) => {
  await mockBackend(page);
  const account = await createVerifiedAccount();

  await signInThroughApp(page, account);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByText(account.email)).toBeVisible();
  await page.getByRole('button', { name: 'Sign Out' }).click();

  await expect(page.getByRole('heading', { level: 1, name: /Your future is/i })).toBeVisible();
  await page.goto('/#student-profile');
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
});

test('student profile routes create, cancel, update, view, restore, and delete snapshots', async ({ page }) => {
  test.setTimeout(120_000);
  await mockBackend(page);
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);
  await openWorkspacePage(page, 'Student Profile');
  await expect(page.getByRole('region', { name: 'Profile overview' })).toBeVisible();
  await expect(page).toHaveURL(/#student-profile$/);
  const profileSidebarButton = page.getByRole('navigation', { name: 'Career & Job pages' })
    .getByRole('button', { name: 'Student Profile', exact: true });
  await expect(profileSidebarButton).toHaveAttribute('aria-current', 'page');

  await page.getByRole('button', { name: 'Create / Edit Profile', exact: true }).click();
  await expect(page).toHaveURL(/#student-profile-edit$/);
  await expect(profileSidebarButton).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 1, name: /Create your profile|Edit your profile/ })).toBeVisible();

  await page.getByLabel('Full name').fill('Synthetic E2E Student');
  await page.getByLabel('Email address').fill(account.email);
  await page.getByLabel('Degree').fill('Bachelor of Technology');
  await page.getByLabel('Branch or specialization').fill('Computer Science');
  await page.getByLabel('College name').fill('Synthetic Test College');
  await page.getByLabel('Graduation year').fill('2027');
  await page.getByLabel('Current level').selectOption('Beginner');
  await page.getByLabel('Software and application development').check();
  await page.getByRole('button', { name: 'Save Profile' }).click();
  await expect(page).toHaveURL(/#student-profile$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Synthetic E2E Student' })).toBeVisible();
  await expect(page.getByText('100%', { exact: true })).toBeVisible();

  await page.locator('.profile-overview-actions').getByRole('button', { name: 'Profile History', exact: true }).click();
  await expect(page).toHaveURL(/#student-profile-history$/);
  await expect(profileSidebarButton).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('listitem').filter({ hasText: 'Before profile update' })).toHaveCount(1);

  await page.getByRole('button', { name: 'Create / Edit Profile', exact: true }).click();
  await page.getByLabel('Full name').fill('Unsaved E2E Edit');
  const cancelDialog = page.waitForEvent('dialog');
  const cancelClick = page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await (await cancelDialog).accept();
  await cancelClick;
  await expect(page.getByRole('heading', { level: 2, name: 'Synthetic E2E Student' })).toBeVisible();
  await expect(page.getByText('Unsaved E2E Edit')).toHaveCount(0);

  await page.getByRole('button', { name: 'Edit Profile', exact: true }).click();
  await page.getByLabel('Full name').fill('Updated E2E Student');
  await page.getByRole('button', { name: 'Save Profile' }).click();
  await expect(page).toHaveURL(/#student-profile$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Updated E2E Student' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'Updated E2E Student' })).toBeVisible();
  await page.locator('.profile-overview-actions').getByRole('button', { name: 'Profile History', exact: true }).click();
  const oldVersion = page.getByRole('listitem').filter({ hasText: 'Before profile update' }).first();
  await expect(oldVersion).toBeVisible();
  await oldVersion.getByRole('button', { name: 'View version' }).click();
  await expect(page.getByRole('heading', { name: 'Previous profile' })).toBeVisible();
  await expect(page.locator('.history-details')).toContainText('Synthetic E2E Student');
  const restoreDialog = page.waitForEvent('dialog');
  const restoreClick = page.getByRole('button', { name: 'Restore this version' }).click();
  await (await restoreDialog).accept();
  await restoreClick;
  await expect(page.getByText(/The selected version was restored/)).toBeVisible();
  await page.getByRole('button', { name: 'Profile Overview', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Synthetic E2E Student' })).toBeVisible();

  await page.locator('.profile-overview-actions').getByRole('button', { name: 'Profile History', exact: true }).click();
  const beforeUpdateVersions = page.getByRole('listitem').filter({ hasText: 'Before profile update' });
  await expect(beforeUpdateVersions.first()).toBeVisible();
  const beforeUpdateCount = await beforeUpdateVersions.count();
  const versionToDelete = beforeUpdateVersions.first();
  const deleteDialog = page.waitForEvent('dialog');
  const deleteClick = versionToDelete.getByRole('button', { name: 'Delete', exact: true }).click();
  const deletePrompt = await deleteDialog;
  expect(deletePrompt.type()).toBe('confirm');
  await deletePrompt.accept();
  await deleteClick;
  await expect(beforeUpdateVersions).toHaveCount(beforeUpdateCount - 1);

  await page.getByRole('button', { name: 'Profile Overview', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'Synthetic E2E Student' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Profile', exact: true }).click();
  await expect(page.getByLabel('Full name')).toHaveValue('Synthetic E2E Student');
  await expect(page.getByLabel('College name')).toHaveValue('Synthetic Test College');
});

test('job discovery applies the selected region and retains India-eligible remote results', async ({ page }) => {
  test.setTimeout(120_000);
  const submittedSearches = [];
  const jobs = [
    {
      id: 'synthetic-remote-india',
      title: 'Synthetic India-Eligible Remote QA Engineer',
      company: 'Synthetic India Remote Co',
      url: 'https://remotive.com/remote-jobs/software-dev/synthetic-india-remote-qa-engineer',
      source: 'Remotive',
      isRemote: true,
      location: 'India',
      description: 'Synthetic E2E listing for a remote quality engineer eligible in India.',
    },
    {
      id: 'synthetic-remote-worldwide',
      title: 'Synthetic Worldwide Remote QA Engineer',
      company: 'Synthetic Worldwide Remote Co',
      url: 'https://remotive.com/remote-jobs/software-dev/synthetic-worldwide-remote-qa-engineer',
      source: 'Remotive',
      isRemote: true,
      location: 'Worldwide',
      description: 'Synthetic E2E listing for a remote quality engineer.',
    },
    {
      id: 'synthetic-remote-unspecified',
      title: 'Synthetic Unspecified Remote QA Engineer',
      company: 'Synthetic Unspecified Remote Co',
      url: 'https://remotive.com/remote-jobs/software-dev/synthetic-unspecified-remote-qa-engineer',
      source: 'Remotive',
      isRemote: true,
      location: '',
      description: 'Synthetic E2E listing with no candidate location eligibility.',
    },
    {
      id: 'synthetic-remote-foreign',
      title: 'Synthetic Foreign Remote QA Engineer',
      company: 'Synthetic Foreign Remote Co',
      url: 'https://remotive.com/remote-jobs/software-dev/synthetic-foreign-remote-qa-engineer',
      source: 'Remotive',
      isRemote: true,
      location: 'USA',
      description: 'Synthetic E2E listing restricted to the United States.',
    },
    {
      id: 'synthetic-office',
      title: 'Synthetic Bengaluru Office QA Engineer',
      company: 'Synthetic Bengaluru Office Co',
      url: 'https://remotive.com/remote-jobs/software-dev/synthetic-bengaluru-office-qa-engineer',
      source: 'Remotive',
      isRemote: false,
      location: 'Bengaluru, India',
      description: 'Synthetic E2E listing for an office quality engineer.',
    },
  ];
  await mockBackend(page, { jobs });
  await page.route('http://127.0.0.1:8000/api/job-discovery', async (route) => {
    const requestBody = JSON.parse(route.request().postData() || '{}');
    submittedSearches.push(requestBody);
    const regionFilteredJobs = requestBody.region === 'India'
      ? jobs.filter((job) => job.location.includes('India'))
      : jobs;
    const responseJobs = regionFilteredJobs.map((job) => (
      requestBody.location && job.id === 'synthetic-remote-india'
        ? { ...job, locationMatch: 'remote-india' }
        : job
    ));
    await route.fulfill({
      json: {
        jobs: responseJobs,
        source: 'Remotive',
        sources: ['Remotive'],
        providerStatus: [{ name: 'Remotive', status: 'ok', listingCount: responseJobs.length, matchedCount: responseJobs.length }],
        providerErrors: [],
        providerPagination: requestBody.region === 'India'
          ? {
            'JobsForce India': {
              hasMore: requestBody.jobsForcePage === 1,
              nextPage: requestBody.jobsForcePage === 1 ? 2 : null,
            },
          }
          : {},
        fetchedAt: '2026-01-15T12:00:00Z',
        cached: false,
      },
    });
  });
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);
  await openWorkspacePage(page, 'Job Discovery');

  await expect(page.getByLabel('Search Region')).toHaveValue('India');
  await page.getByRole('searchbox', { name: 'Custom title or keyword' }).fill('Synthetic');
  await page.getByLabel('Work mode').selectOption({ label: 'Remote' });
  await page.getByRole('button', { name: 'Discover Jobs' }).click();

  await expect(page.getByRole('heading', { name: '1 listing shown' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Synthetic India-Eligible Remote QA Engineer' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Synthetic Worldwide Remote QA Engineer' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Synthetic Unspecified Remote QA Engineer' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Synthetic Foreign Remote QA Engineer' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Synthetic Bengaluru Office QA Engineer' })).toHaveCount(0);
  expect(submittedSearches).toHaveLength(1);
  expect(submittedSearches[0]).toMatchObject({
    query: 'Synthetic',
    workMode: 'Remote',
    region: 'India',
    jobsForcePage: 1,
  });
  await page.getByRole('button', { name: 'Load more India listings' }).click();
  await expect.poll(() => submittedSearches).toHaveLength(2);
  expect(submittedSearches[1]).toMatchObject({
    query: 'Synthetic',
    workMode: 'Remote',
    region: 'India',
    jobsForcePage: 2,
  });
  expect(submittedSearches[1]).not.toHaveProperty('roleTerms');
  await page.getByLabel('Search Region').selectOption('Worldwide');
  await page.getByRole('button', { name: 'Discover Jobs' }).click();
  await expect.poll(() => submittedSearches).toHaveLength(3);
  expect(submittedSearches[2]).toMatchObject({ region: 'Worldwide' });
  expect(submittedSearches[2]).not.toHaveProperty('jobsForcePage');
  await expect(page.getByRole('heading', { name: 'Synthetic Worldwide Remote QA Engineer' })).toBeVisible();
  await page.getByLabel('Search Region').selectOption('India');
  await page.getByRole('searchbox', { name: /City or location/ }).fill('Bengaluru');
  await page.getByRole('button', { name: 'Discover Jobs' }).click();
  await expect.poll(() => submittedSearches).toHaveLength(4);
  expect(submittedSearches[3]).toMatchObject({
    region: 'India',
    location: 'Bengaluru',
    jobsForcePage: 1,
  });
  await expect(page.getByRole('heading', { name: 'Synthetic Worldwide Remote QA Engineer' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Synthetic India-Eligible Remote QA Engineer' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Remote listings explicitly eligible in India/ })).toBeVisible();
});

test('job discovery renders and appends complete India provider pages without duplicates', async ({ page }) => {
  const submittedSearches = [];
  const createIndiaPage = (pageNumber) => Array.from({ length: 20 }, (_, index) => ({
    id: `synthetic-india-page-${pageNumber}-${index + 1}`,
    title: pageNumber === 1 && index === 0
      ? 'Software Engineer'
      : pageNumber === 1 && index === 1
        ? 'Healthcare Coordinator'
        : pageNumber === 1 && index === 2
          ? 'Application Analyst'
          : `Synthetic India Page ${pageNumber} Job ${String(index + 1).padStart(2, '0')}`,
    company: `Synthetic India Company ${pageNumber}-${index + 1}`,
    url: `https://jobsforceindia.com/jobs/synthetic-page-${pageNumber}-${index + 1}`,
    category: index === 2 ? 'Application Developer' : index % 2 === 0 ? 'Software Development' : 'Healthcare',
    source: 'JobsForce India',
    region: 'India',
    country: 'India',
    location: 'Bengaluru, Karnataka, India',
    description: index === 1
      ? 'Synthetic E2E listing confirmed for India. Work with the Software Developer team.'
      : 'Synthetic E2E listing confirmed for India.',
  }));
  const pageOneJobs = createIndiaPage(1);
  const pageTwoJobs = createIndiaPage(2);
  const foreignJob = {
    id: 'synthetic-foreign-remote',
    title: 'Synthetic Foreign Remote Job',
    company: 'Synthetic Foreign Company',
    url: 'https://remotive.com/remote-jobs/software-dev/synthetic-foreign-remote-job',
    source: 'Remotive',
    region: 'United States',
    country: 'United States',
    location: 'United States',
    isRemote: true,
    description: 'Synthetic E2E listing not eligible in India.',
  };
  await mockBackend(page);
  await page.route('http://127.0.0.1:8000/api/job-discovery', async (route) => {
    const requestBody = JSON.parse(route.request().postData() || '{}');
    submittedSearches.push(requestBody);
    const requestedPage = requestBody.jobsForcePage;
    const pageJobs = requestedPage === 1 ? pageOneJobs : pageTwoJobs;
    const roleTerms = Array.isArray(requestBody.roleTerms) ? requestBody.roleTerms : [];
    const responseJobs = [...pageJobs, foreignJob]
      .filter((job) => requestBody.region !== 'India' || job.country === 'India')
      .filter((job) => {
        if (!roleTerms.length) return true;
        const searchableText = [job.title, job.description, job.category, ...(job.skills || [])]
          .join(' ')
          .toLocaleLowerCase();
        return roleTerms.some((term) => searchableText.includes(term.toLocaleLowerCase()));
      });
    await route.fulfill({
      json: {
        jobs: responseJobs,
        source: 'JobsForce India',
        sources: ['JobsForce India'],
        providerStatus: [{
          name: 'JobsForce India',
          status: 'ok',
          listingCount: responseJobs.length,
          matchedCount: responseJobs.length,
        }],
        providerErrors: [],
        providerPagination: {
          'JobsForce India': {
            hasMore: requestedPage === 1,
            nextPage: requestedPage === 1 ? 2 : null,
          },
        },
        fetchedAt: '2026-01-15T12:00:00Z',
        cached: false,
      },
    });
  });
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);
  await openWorkspacePage(page, 'Job Discovery');

  await expect(page.getByLabel('Search Region')).toHaveValue('India');
  await page.getByRole('button', { name: 'Discover Jobs' }).click();

  const jobCards = page.locator('.job-discovery-card');
  await expect(jobCards).toHaveCount(20);
  const pageOneTitles = await jobCards.locator('h3').allTextContents();
  expect(new Set(pageOneTitles).size).toBe(20);
  expect(pageOneTitles).toEqual(expect.arrayContaining(pageOneJobs.map((job) => job.title)));
  const pageOneCategories = await jobCards.locator('.job-discovery-category-tag').allTextContents();
  expect(new Set(pageOneCategories)).toEqual(new Set([
    'Software Development',
    'Healthcare',
    'Application Developer',
  ]));
  await expect(page.getByRole('heading', { name: foreignJob.title })).toHaveCount(0);
  expect(submittedSearches).toHaveLength(1);
  expect(submittedSearches[0]).toMatchObject({ region: 'India', jobsForcePage: 1 });
  expect(submittedSearches[0]).not.toHaveProperty('roleTerms');

  const roleInput = page.locator('#job-discovery-role');
  await roleInput.fill('Software Engineer');
  await page.getByRole('button', { name: 'Discover Jobs' }).click();
  await expect(jobCards).toHaveCount(3);
  expect(submittedSearches[1].roleTerms).toEqual([
    'Software Engineer',
    'Software Developer',
    'Application Developer',
  ]);
  expect(await jobCards.locator('h3').allTextContents()).toEqual(expect.arrayContaining([
    'Software Engineer',
    'Healthcare Coordinator',
    'Application Analyst',
  ]));

  await roleInput.fill('');
  await page.getByRole('button', { name: 'Discover Jobs' }).click();
  await expect(jobCards).toHaveCount(20);
  expect(submittedSearches[2]).not.toHaveProperty('roleTerms');

  await page.getByRole('button', { name: 'Load more India listings' }).click();

  await expect(jobCards).toHaveCount(40);
  const allTitles = await jobCards.locator('h3').allTextContents();
  expect(new Set(allTitles).size).toBe(40);
  expect(allTitles).toEqual(expect.arrayContaining([
    ...pageOneJobs.map((job) => job.title),
    ...pageTwoJobs.map((job) => job.title),
  ]));
  await expect(page.getByRole('heading', { name: foreignJob.title })).toHaveCount(0);
  expect(submittedSearches).toHaveLength(4);
  expect(submittedSearches[3]).toMatchObject({ region: 'India', jobsForcePage: 2 });
  expect(submittedSearches[3]).not.toHaveProperty('roleTerms');
  expect(submittedSearches.filter((search) => search.jobsForcePage === 2)).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Load more India listings' })).toHaveCount(0);
});

test('job discovery cards present complete and sparse source data accessibly across themes and actions', async ({ page }) => {
  test.setTimeout(120_000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const description = `Required skills: React and Python. TypeScript is preferred. ${'Build useful tools with a collaborative team. '.repeat(12)} END_OF_SYNTHETIC_DESCRIPTION`;
  const jobs = [
    {
      id: 'synthetic-complete',
      title: 'Synthetic Product Engineer',
      company: 'Synthetic Labs',
      url: 'https://remotive.com/remote-jobs/software-dev/synthetic-product-engineer',
      source: 'Remotive',
      sourceLabel: 'Remotive job aggregator',
      category: 'Product Engineering',
      location: 'Bengaluru',
      workMode: 'Hybrid',
      employmentType: 'Full-time',
      experienceLevel: 'Entry level',
      experienceMetadata: [{ label: 'Experience Level', value: 'Entry level' }],
      salary: 'INR 900,000–1,200,000 yearly',
      publicationDate: '2026-01-15T12:00:00Z',
      skills: ['React', 'Python', 'TypeScript'],
      description,
    },
    {
      id: 'synthetic-sparse',
      title: 'Synthetic Junior Designer',
      company: 'Sparse Listings Co',
      url: 'https://remotive.com/remote-jobs/design/synthetic-junior-designer',
      source: 'Remotive',
    },
    {
      id: 'jobsforce-agency',
      title: 'Synthetic India Product Engineer',
      company: 'JobsForce India (recruiting for a confidential client)',
      url: 'https://jobsforceindia.com/jobs/synthetic-product-engineer',
      applyUrl: 'https://jobsforceindia.com/apply/synthetic-product-engineer',
      source: 'JobsForce India',
      sourceLabel: 'JobsForce India job listings',
      region: 'India',
      location: 'Bengaluru, Karnataka, India',
      workMode: 'Hybrid',
      isRemote: false,
    },
  ];
  await mockBackend(page, { jobs });
  const account = await createVerifiedAccount();
  const testEnvironment = await createRulesTestEnvironment();
  try {
    const seedDb = testEnvironment.authenticatedContext(account.uid, {
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
    }).firestore();
    await setDoc(doc(seedDb, 'users', account.uid, 'profile', 'profile'), {
      fullName: 'Synthetic Profile',
      skills: ['React'],
      interests: ['Product Engineering'],
      experienceLevel: 'Beginner',
      preferredLocations: ['Bengaluru'],
      preferredWorkModes: ['Hybrid'],
      preferredEmploymentTypes: ['Full-time'],
    });

    await signInThroughApp(page, account);
    await openWorkspacePage(page, 'Job Discovery');
    await page.getByRole('button', { name: 'Discover Jobs' }).click();

    const completeCard = page.locator('.job-discovery-card').filter({
      has: page.getByRole('heading', { name: 'Synthetic Product Engineer' }),
    });
    const sparseCard = page.locator('.job-discovery-card').filter({
      has: page.getByRole('heading', { name: 'Synthetic Junior Designer' }),
    });
    const jobsForceCard = page.locator('.job-discovery-card').filter({
      has: page.getByRole('heading', { name: 'Synthetic India Product Engineer' }),
    });
    await expect(completeCard).toBeVisible();
    await expect(sparseCard).toBeVisible();
    await expect(jobsForceCard).toBeVisible();
    await expect(jobsForceCard.getByText('JobsForce India (recruiting for a confidential client)', { exact: true })).toBeVisible();
    await expect(jobsForceCard.getByText('India location confirmed')).toBeVisible();
    await expect(jobsForceCard.getByRole('link', { name: /View original posting/ }))
      .toHaveAttribute('href', jobs[2].url);
    await expect(jobsForceCard.getByRole('link', { name: /Apply on JobsForce India/ }))
      .toHaveAttribute('href', jobs[2].applyUrl);
    await expect(jobsForceCard.getByRole('button', { name: 'Save job in tracker' })).toBeVisible();
    await expect(jobsForceCard.getByRole('button', { name: 'Open AI job analyzer' })).toBeVisible();
    await expect(jobsForceCard.getByRole('button', { name: 'Compare with profile' })).toBeEnabled();
    await expect(jobsForceCard.getByRole('button', { name: 'Prepare for this job' })).toBeEnabled();
    await expect(completeCard.locator('.job-discovery-category-tag')).toHaveText('Product Engineering');
    const infoGrid = completeCard.locator('.job-discovery-info-grid');
    await expect(infoGrid.getByText('Full-time', { exact: true })).toBeVisible();
    await expect(infoGrid.getByText('Hybrid', { exact: true })).toBeVisible();
    await expect(infoGrid.getByText('Bengaluru', { exact: true })).toBeVisible();
    await expect(infoGrid.getByText('INR 900,000–1,200,000 yearly')).toBeVisible();
    await expect(completeCard.getByRole('heading', { name: 'Explicitly required in the posting' })).toBeVisible();
    await expect(completeCard.getByRole('heading', { name: 'Preferred', exact: true })).toBeVisible();
    await expect(sparseCard.getByText('No role description provided by the source.')).toBeVisible();
    await expect(sparseCard.getByText('No skills were provided by the source.')).toBeVisible();
    await expect(sparseCard.getByText('Not specified', { exact: true })).toHaveCount(5);
    await expect(sparseCard.locator('.job-discovery-info-item p')).toContainText('Inferred from job title');

    const readMore = completeCard.getByRole('button', { name: 'Read more' });
    await expect(readMore).toHaveAttribute('aria-expanded', 'false');
    await expect(completeCard.getByText('END_OF_SYNTHETIC_DESCRIPTION')).toHaveCount(0);
    await readMore.click();
    await expect(completeCard.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    await expect(completeCard.getByText('END_OF_SYNTHETIC_DESCRIPTION')).toBeVisible();
    await completeCard.getByRole('button', { name: 'Show less' }).click();
    await expect(completeCard.getByText('END_OF_SYNTHETIC_DESCRIPTION')).toHaveCount(0);

    const profileComparison = completeCard.getByRole('button', { name: 'Compare with profile' });
    const preparation = completeCard.getByRole('button', { name: 'Prepare for this job' });
    await expect(profileComparison).toBeEnabled();
    await expect(preparation).toBeEnabled();
    await expect(completeCard.getByText('React', { exact: true }).first()).toBeVisible();
    await expect(completeCard.getByText('Python', { exact: true }).first()).toBeVisible();
    await profileComparison.click();
    await expect(completeCard.getByRole('region', { name: 'Profile comparison for Synthetic Product Engineer' })).toBeVisible();
    await preparation.click();
    await expect(completeCard.getByRole('heading', { name: '4-week preparation roadmap' })).toBeVisible();

    await expect(completeCard.getByRole('link', { name: /View original posting/ }))
      .toHaveAttribute('href', jobs[0].url);
    await expect(completeCard.getByRole('button', { name: 'Save Synthetic Product Engineer to the job tracker' })).toBeVisible();

    const darkCardBackground = await completeCard.evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.locator('html').evaluate((element) => { element.dataset.theme = 'light'; });
    await expect.poll(() => completeCard.evaluate((element) => getComputedStyle(element).backgroundColor))
      .not.toBe(darkCardBackground);
    const lightCardBackground = await completeCard.evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.locator('html').evaluate((element) => { element.dataset.theme = 'dark'; });
    await expect.poll(() => completeCard.evaluate((element) => getComputedStyle(element).backgroundColor))
      .not.toBe(lightCardBackground);
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileDimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      page: document.documentElement.scrollWidth,
    }));
    expect(mobileDimensions.page).toBeLessThanOrEqual(mobileDimensions.viewport);
    await page.setViewportSize({ width: 1280, height: 900 });

    await completeCard.getByRole('button', { name: 'Save job in tracker' }).click();
    await expect(page.getByRole('heading', { name: 'Job Application Tracker' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Job title' })).toHaveValue('Synthetic Product Engineer');
    await page.getByRole('button', { name: 'Back to Student Dashboard' }).click();
    await expect(page.getByRole('heading', { name: 'Discover Your Next Opportunity' })).toBeVisible();
    await page.getByRole('button', { name: 'Discover Jobs' }).click();
    const refreshedCard = page.locator('.job-discovery-card').filter({
      has: page.getByRole('heading', { name: 'Synthetic Product Engineer' }),
    });
    await refreshedCard.getByRole('button', { name: 'Open AI job analyzer' }).click();
    await expect(page.getByRole('heading', { name: /AI Job Match/ })).toBeVisible();
    await expect(page.getByLabel('Job description')).toHaveValue(description);
    await page.getByRole('button', { name: 'Back to Dashboard', exact: true }).click();
    await page.getByRole('button', { name: 'Discover Jobs' }).click();
    const refreshedJobsForceCard = page.locator('.job-discovery-card').filter({
      has: page.getByRole('heading', { name: 'Synthetic India Product Engineer' }),
    });
    await refreshedJobsForceCard.getByRole('button', { name: 'Save job in tracker' }).click();
    await expect(page.getByRole('textbox', { name: 'Job posting URL' })).toHaveValue(jobs[2].url);
    expect(pageErrors).toEqual([]);
  } finally {
    await testEnvironment.cleanup();
  }
});

test('application tracker saves and updates application status across reloads', async ({ page }) => {
  test.setTimeout(120_000);
  await mockBackend(page);
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);
  await openWorkspacePage(page, 'Job Application Tracker');

  await page.getByRole('button', { name: 'Add application' }).click();
  await page.getByLabel('Company name').fill('Synthetic E2E Company');
  await page.getByRole('textbox', { name: 'Job title' }).fill('Synthetic E2E Developer');
  await page.getByLabel('Job posting URL').fill('https://example.test/jobs/synthetic-e2e');
  await page.getByRole('button', { name: 'Add application', exact: true }).last().click();

  const application = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: 'Synthetic E2E Developer' }),
  });
  await expect(application.getByText('Saved', { exact: true })).toBeVisible();
  await application.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Application status').selectOption('Applied');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(application.getByText('Applied', { exact: true })).toBeVisible();

  await page.reload();
  const persistedApplication = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: 'Synthetic E2E Developer' }),
  });
  await expect(persistedApplication.getByText('Applied', { exact: true })).toBeVisible();
});

test('learning progress is saved to Firestore and restored after reload', async ({ page }) => {
  test.setTimeout(120_000);
  await mockBackend(page);
  const account = await createVerifiedAccount();
  const recommendationId = `e2e-${randomUUID()}`;
  const testEnvironment = await createRulesTestEnvironment();
  try {
    const seedDb = testEnvironment.authenticatedContext(account.uid, {
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
    }).firestore();
    await setDoc(doc(seedDb, 'users', account.uid, 'careerRecommendations', recommendationId), {
      careerRecommendations: [{
        careerPath: 'Software Engineer',
        careerId: 'software-engineer',
        pathwayId: 'javascript-node',
        pathwayName: 'JavaScript + Node.js',
        compatibilityScore: 75,
        whyItSuits: 'Synthetic recommendation for browser testing.',
        missingSkills: ['Python'],
        relevantSkills: [],
        transferableSkills: [],
      }],
      generationMethod: 'rule-based',
      generatedAt: new Date(),
    });
    await signInThroughApp(page, account);
    await openWorkspacePage(page, 'Skill Gap & Learning Resources');
    await expect(page.getByRole('heading', { name: 'Which language would you like to learn in?' })).toBeVisible();
    await page.getByLabel('English').check();
    await page.getByRole('button', { name: 'Search Learning Videos' }).click();

    await expect(page.getByRole('heading', { name: 'Software Engineer' })).toBeVisible();
    await expect(page.getByText('Synthetic learning resource').first()).toBeVisible();
    const skill = page.getByRole('article').filter({
      has: page.getByRole('heading', { name: 'Python', exact: true }),
    });
    await skill.getByRole('button', { name: 'Mark as completed' }).click();
    await expect(skill.getByRole('status')).toContainText('Completed');

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Which language would you like to learn in?' })).toBeVisible();
    await page.getByLabel('English').check();
    await page.getByRole('button', { name: 'Search Learning Videos' }).click();
    const persistedSkill = page.getByRole('article').filter({
      has: page.getByRole('heading', { name: 'Python', exact: true }),
    });
    await expect(persistedSkill.getByRole('button', { name: 'Mark as not completed' })).toBeVisible();
    await expect(persistedSkill.getByRole('status')).toContainText('Completed');

    const progressDb = testEnvironment.authenticatedContext(account.uid, {
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
    }).firestore();
    const progress = await getDocs(collection(progressDb, 'users', account.uid, 'skillProgress'));
    expect(progress.docs.map((entry) => entry.data())).toEqual(expect.arrayContaining([
      expect.objectContaining({
        careerPath: 'Software Engineer',
        skill: 'Python',
        completed: true,
      }),
    ]));
  } finally {
    await testEnvironment.cleanup();
  }
});

test('career roadmap progress is saved to Firestore and restored after reload', async ({ page }) => {
  test.setTimeout(120_000);
  await mockBackend(page);
  const account = await createVerifiedAccount();
  const testEnvironment = await createRulesTestEnvironment();
  try {
    const seedDb = testEnvironment.authenticatedContext(account.uid, {
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
    }).firestore();
    await setDoc(doc(seedDb, 'users', account.uid, 'profile', 'profile'), {
      username: `roadmap_${randomUUID().slice(0, 8)}`,
      selectedCareerPathway: {
        careerId: 'software-engineer',
        careerPath: 'Software Engineer',
        pathwayId: 'javascript-node',
        pathwayName: 'JavaScript + Node.js',
      },
      degree: 'Bachelor of Technology',
      branch: 'Computer Science',
      experienceLevel: 'Beginner',
      skills: ['JavaScript'],
      interests: ['Software development'],
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('textbox', { name: 'Email address' }).fill(account.email);
    await page.getByLabel('Password').fill(account.password);
    await page.locator('.auth-page').getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Career & Job pages' })
      .getByRole('button', { name: 'Career Roadmap', exact: true })).toBeVisible();
    await openWorkspacePage(page, 'Career Roadmap');
    await expect(page).toHaveURL(/#career-roadmap$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Your Career Roadmap' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Software Engineer' })).toBeVisible();

    const firstTask = page.locator('.career-roadmap-task input[type="checkbox"]').first();
    await expect(firstTask).toBeEnabled();
    await firstTask.click();
    await expect(firstTask).toBeChecked();
    const completedTaskId = await firstTask.getAttribute('data-task-id');
    expect(completedTaskId).toBeTruthy();

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Your Career Roadmap' })).toBeVisible();
    await expect(page.locator('.career-roadmap-task input[type="checkbox"]').first()).toBeChecked();

    const progressDb = testEnvironment.authenticatedContext(account.uid, {
      email_verified: true,
      firebase: { sign_in_provider: 'password' },
    }).firestore();
    const savedProgress = await getDocs(collection(progressDb, 'users', account.uid, 'careerRoadmapProgress'));
    expect(savedProgress.docs.map((entry) => entry.data().completedTaskIds)).toEqual([
      [completedTaskId],
    ]);
  } finally {
    await testEnvironment.cleanup();
  }
});

test('direct access to temporarily hidden features redirects to the Career Dashboard', async ({ page }) => {
  await mockBackend(page);
  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);

  for (const hiddenHash of [
    '#overview',
    '#learning-dashboard',
    '#learning-hub',
    '#interview-studio',
    '#interview-question-bank',
    '#job-preparation',
  ]) {
    await page.evaluate((hash) => { window.location.hash = hash; }, hiddenHash);
    await expect(page.locator('.career-dashboard')).toBeVisible();
    await expect(page).toHaveURL(/#student-dashboard$/);
  }
});

test('dark and light themes render every workspace page without responsive overflow', async ({ page }) => {
  test.setTimeout(180_000);
  const browserErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('ERR_BLOCKED_BY_CLIENT')) {
      browserErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => browserErrors.push(error.message));
  await mockBackend(page);
  await page.addInitScript(() => localStorage.setItem('careerscout-theme-preference', 'dark'));

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /Your future is/i })).toBeVisible();
  await expect.poll(() => page.locator('html').getAttribute('data-theme')).toBe('dark');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(5, 5, 5)');
  await expect(page.locator('.workflow-steps li > span').first()).toHaveCSS('color', 'rgb(167, 139, 250)');
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/#sign-in');
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome back.' })).toBeVisible();
  await expect.poll(() => page.locator('html').getAttribute('data-theme')).toBe('dark');
  await page.goto('/#get-started');
  await expect(page.getByRole('heading', { level: 1, name: 'Create your account.' })).toBeVisible();
  await expect.poll(() => page.locator('html').getAttribute('data-theme')).toBe('dark');

  const account = await createVerifiedAccount();
  await signInThroughApp(page, account);

  const hiddenFeatures = [
    'Overview',
    'Learning Dashboard',
    'Learning Hub',
    'Interview Question Bank',
    'AI Mock Interview',
    'Coding Practice',
    'HR Practice',
    'Interview History',
    'Job Preparation',
  ];
  for (const feature of hiddenFeatures) {
    await expect(page.getByRole('button', { name: feature, exact: true })).toHaveCount(0);
  }
  await expect(page.getByText('Job Preparation', { exact: true })).toHaveCount(0);
  const careerRoadmapButton = page.getByRole('navigation', { name: 'Career & Job pages' })
    .getByRole('button', { name: 'Career Roadmap', exact: true });
  await expect(careerRoadmapButton).toBeVisible();
  await expect(careerRoadmapButton).not.toHaveAttribute('aria-disabled', 'true');
  await careerRoadmapButton.click();
  await expect(page).toHaveURL(/#career-roadmap$/);
  await expect(page.locator('.career-roadmap-page')).toBeVisible();
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Career Dashboard', exact: true }).click();

  await page.getByRole('navigation', { name: 'Account' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('.settings-page')).toBeVisible();
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect.poll(() => page.locator('html').getAttribute('data-theme')).toBe('dark');
  await page.reload();
  await expect(page.locator('.settings-page')).toBeVisible();
  await expect.poll(() => page.locator('html').getAttribute('data-theme')).toBe('dark');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--page-background').trim())).toBe('#050505');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(5, 5, 5)');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(5, 5, 5)');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect.poll(() => page.locator('html').getAttribute('data-theme')).toBe('light');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--page-background').trim())).toBe('#f8f7fb');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe('rgb(248, 247, 251)');
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await expect.poll(() => page.locator('html').getAttribute('data-theme')).toBe('dark');

  const routes = [
    { name: 'Career Dashboard', selector: '.career-dashboard', section: 'Workspace' },
    { name: 'Student Profile', selector: '.profile-page', section: 'Career & Job pages' },
    { name: 'Career Recommendations', selector: '.recommendations-page', section: 'Career & Job pages' },
    { name: 'Career Roadmap', selector: '.career-roadmap-page', section: 'Career & Job pages' },
    { name: 'Skill Gap & Learning Resources', selector: '.skill-gap-page', section: 'Career & Job pages' },
    { name: 'Job Discovery', selector: '.job-discovery-page', section: 'Career & Job pages' },
    { name: 'AI Job Match Analyzer', selector: '.job-match-page', section: 'Career & Job pages' },
    { name: 'Job Application Tracker', selector: '.job-tracker-page', section: 'Career & Job pages' },
    { name: 'Resume Builder', selector: '.resume-builder-page', section: 'Career & Job pages' },
    { name: 'Settings', selector: '.settings-page', section: 'Account' },
  ];

  for (const route of routes) {
    await page.getByRole('navigation', { name: route.section }).getByRole('button', { name: route.name, exact: true }).click();

    const pageContent = page.locator(route.selector).first();
    await expect(page.locator(`${route.selector}, .page-load-error, .dashboard-state[role="alert"]`).first()).toBeVisible();
    const errorDetails = browserErrors.length ? `; browser errors: ${browserErrors.join(' | ')}` : '';
    await expect(pageContent, `${route.name} page${errorDetails}`).toBeVisible();
    await revealVisiblePendingTargets(page, route.selector);
    if (route.name === 'Job Discovery') {
      await expect(page.getByRole('button', { name: 'Discover Jobs' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Start with any job type' })).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'How job matching works' })).toBeVisible();
    }
    if (route.name === 'Job Application Tracker') {
      await expect(page.getByRole('button', { name: 'Add your first application' })).toBeVisible();
    }
    if (route.name === 'Resume Builder') {
      await expect(page.getByRole('heading', { name: 'Contact and summary' })).toBeVisible();
      await expect(page.getByLabel('Full name')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Start your live resume preview' })).toBeVisible();
      const resumeDocument = page.getByRole('article', { name: 'Resume document' });
      await expect(resumeDocument).toBeHidden();
      await expect(pageContent).toHaveCSS('opacity', '1');
      await page.getByRole('button', { name: 'Start with your name' }).click();
      await expect(page.getByLabel('Full name')).toBeFocused();
      await page.getByLabel('Full name').fill('Test Candidate');
      await expect(resumeDocument).toBeVisible();
      await expect(resumeDocument.getByRole('heading', { name: 'Test Candidate' })).toBeVisible();
    }
    await expect(pageContent).toHaveCSS('opacity', '1');
    await expect(page.locator('.cursor-effect')).toBeVisible();
    await expect(page.locator('.cursor-effect')).toHaveCSS('pointer-events', 'none');

    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), {
        message: `${route.name} should not overflow at ${width}px`,
      }).toBe(true);
      expect(await page.locator('html').getAttribute('data-theme')).toBe('dark');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    if (route.name === 'Student Profile') {
      for (const [label, heading] of [
        ['Create / Edit Profile', /Create your profile|Edit your profile/],
        ['Profile History', 'Profile history'],
      ]) {
        await page.getByRole('button', { name: label, exact: true }).click();
        await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
        for (const width of [1440, 768, 390]) {
          await page.setViewportSize({ width, height: 900 });
          await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
          expect(await page.locator('html').getAttribute('data-theme')).toBe('dark');
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      await page.getByRole('button', { name: 'Profile Overview', exact: true }).click();
    }
  }

  for (const hiddenHash of [
    '#overview',
    '#learning-dashboard',
    '#learning-hub',
    '#interview-studio',
    '#interview-question-bank',
  ]) {
    await page.evaluate((hash) => { window.location.hash = hash; }, hiddenHash);
    await expect(page.locator('.career-dashboard')).toBeVisible();
    await expect(page).toHaveURL(/#student-dashboard$/);
  }

  expect(browserErrors, 'workspace routes should not log browser or JavaScript errors').toEqual([]);

  await page.getByRole('navigation', { name: 'Account' }).getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('.settings-page')).toBeVisible();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect.poll(() => page.locator('html').getAttribute('data-theme')).toBe('light');
  for (const route of routes) {
    await page.getByRole('navigation', { name: route.section }).getByRole('button', { name: route.name, exact: true }).click();

    const pageContent = page.locator(route.selector).first();
    await expect(pageContent, `${route.name} page in light theme`).toBeVisible();
    await revealVisiblePendingTargets(page, route.selector);
    await expect.poll(
      () => page.locator(`${route.selector} [data-scroll-reveal="pending"]`).count(),
      { message: `${route.name} should reveal its content in light theme` },
    ).toBe(0);
    if (route.name === 'Job Discovery') {
      await expect(page.getByRole('button', { name: 'Discover Jobs' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Start with any job type' })).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'How job matching works' })).toBeVisible();
    }
    if (route.name === 'Job Application Tracker') {
      await expect(page.getByRole('button', { name: 'Add your first application' })).toBeVisible();
    }
    if (route.name === 'Resume Builder') {
      await expect(page.getByRole('heading', { name: 'Contact and summary' })).toBeVisible();
      await expect(page.getByLabel('Full name')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Start your live resume preview' })).toBeVisible();
    }
    await expect(pageContent).toHaveCSS('opacity', '1');

    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), {
        message: `${route.name} in light theme should not overflow at ${width}px`,
      }).toBe(true);
      expect(await page.locator('html').getAttribute('data-theme')).toBe('light');
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  expect(browserErrors, 'workspace routes should not log browser or JavaScript errors in light theme').toEqual([]);
});
