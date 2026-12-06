import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { getPageFromHash, pageHashes, temporarilyHiddenPageKeys } from '../src/pageRoutes.js';

test('all supported page hashes resolve to their existing route', () => {
  for (const [page, hash] of Object.entries(pageHashes)) {
    if (hash && !temporarilyHiddenPageKeys.includes(page)) assert.equal(getPageFromHash(hash), page);
  }
});

test('student profile keeps its overview hash and exposes dedicated edit and history routes', () => {
  assert.equal(pageHashes.profile, '#student-profile');
  assert.equal(getPageFromHash('#student-profile'), 'profile');
  assert.equal(getPageFromHash('#student-profile-edit'), 'profileEdit');
  assert.equal(getPageFromHash('#student-profile-history'), 'profileHistory');
});

test('all temporarily hidden routes resolve to the Career Dashboard', () => {
  const hiddenPages = [
    'overview',
    'learningDashboard',
    'learningHub',
    'interviewStudio',
    'questionBank',
    'jobPreparation',
  ];

  assert.deepEqual(temporarilyHiddenPageKeys, hiddenPages);
  for (const page of hiddenPages) {
    assert.ok(pageHashes[page]);
    assert.equal(getPageFromHash(pageHashes[page]), 'dashboard');
  }
});

test('Skill Gap & Learning Resources remains available on its existing routes', () => {
  assert.equal(pageHashes.learning, '#skill-gap-learning');
  assert.equal(getPageFromHash('#skill-gap-learning'), 'learning');
  assert.equal(pageHashes.learningResources, '#learning-resources');
  assert.equal(getPageFromHash('#learning-resources'), 'learningResources');
  assert.ok(!temporarilyHiddenPageKeys.includes('learning'));
  assert.ok(!temporarilyHiddenPageKeys.includes('learningResources'));
});

test('hidden route hashes remain identifiable for future restoration', () => {
  assert.equal(pageHashes.learningDashboard, '#learning-dashboard');
  assert.equal(getPageFromHash('#learning-dashboard'), 'dashboard');
  assert.equal(pageHashes.interviewStudio, '#interview-studio');
  assert.equal(pageHashes.overview, '#overview');
});

test('Learning Hub route remains identifiable for temporary hide and restore', () => {
  assert.equal(pageHashes.learningHub, '#learning-hub');
  assert.equal(getPageFromHash('#learning-hub'), 'dashboard');
});

test('Interview Question Bank route remains identifiable for temporary hide and restore', () => {
  assert.equal(pageHashes.questionBank, '#interview-question-bank');
  assert.equal(getPageFromHash('#interview-question-bank'), 'dashboard');
});

test('Job Preparation remains hidden while Career Roadmap has a protected active route', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const sidebarStart = app.indexOf('const sidebarSections = [');
  const sidebarEnd = app.indexOf('function renderSidebarItems', sidebarStart);
  const sidebar = app.slice(sidebarStart, sidebarEnd);

  assert.equal(pageHashes.jobPreparation, '#job-preparation');
  assert.equal(getPageFromHash('#job-preparation'), 'dashboard');
  assert.equal(pageHashes.careerRoadmap, '#career-roadmap');
  assert.equal(getPageFromHash('#career-roadmap'), 'careerRoadmap');
  assert.ok(!temporarilyHiddenPageKeys.includes('careerRoadmap'));
  assert.doesNotMatch(sidebar, /Job Preparation/);
  assert.match(sidebar, /Career Roadmap/);
  assert.doesNotMatch(sidebar, /label: 'Career Roadmap'[^}]*comingSoon/);
  assert.match(app, /careerRoadmap', 'learning'/);
});

test('home and unknown hashes resolve to the home page', () => {
  assert.equal(getPageFromHash(''), 'home');
  assert.equal(getPageFromHash('#top'), 'home');
  assert.equal(getPageFromHash('#unknown-page'), 'home');
});
