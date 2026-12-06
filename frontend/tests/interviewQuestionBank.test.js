import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INTERVIEW_QUESTION_CATEGORIES,
  INTERVIEW_QUESTION_DIFFICULTIES,
  interviewQuestions,
  validateInterviewQuestions,
} from '../src/interviewQuestionBank.js';
import {
  filterInterviewQuestions,
  getQuestionBookmarksStorageKey,
  getInterviewQuestionRoles,
  getInterviewQuestionTopics,
  QUESTION_BOOKMARKS_STORAGE_PREFIX,
  readQuestionBookmarks,
  toggleInterviewQuestionBookmark,
  writeQuestionBookmarks,
} from '../src/interviewQuestionBankUtils.js';
import { careerRoles } from '../src/careerCatalog.js';

class MemoryStorage {
  values = new Map();

  getItem(key) {
    return this.values.get(key) ?? null;
  }

  setItem(key, value) {
    this.values.set(key, value);
  }
}

test('curated question data is valid, unique, and covers every category and difficulty', () => {
  assert.deepEqual(validateInterviewQuestions(interviewQuestions), { valid: true, errors: [] });
  assert.equal(new Set(interviewQuestions.map((question) => question.id)).size, interviewQuestions.length);

  for (const category of INTERVIEW_QUESTION_CATEGORIES) {
    assert.ok(interviewQuestions.some((question) => question.category === category), `${category} should have questions`);
  }
  for (const difficulty of INTERVIEW_QUESTION_DIFFICULTIES) {
    assert.ok(interviewQuestions.some((question) => question.difficulty === difficulty), `${difficulty} should have questions`);
  }
  assert.ok(interviewQuestions.length >= 25, 'the starter bank should contain a meaningful collection');
});

test('question validation rejects duplicate IDs, unsupported labels, and unknown career roles', () => {
  const validQuestion = {
    ...interviewQuestions[0],
    id: 'test-question',
    roles: [],
  };
  const duplicate = { ...validQuestion };
  const invalid = {
    ...validQuestion,
    id: 'invalid-question',
    category: 'Filler',
    difficulty: 'Expert',
    roles: ['Invented Career'],
  };

  const result = validateInterviewQuestions([validQuestion, duplicate, invalid]);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('Duplicate question ID')));
  assert.ok(result.errors.some((error) => error.includes('unsupported category')));
  assert.ok(result.errors.some((error) => error.includes('unsupported difficulty')));
  assert.ok(result.errors.some((error) => error.includes('career-catalog roles')));
});

test('search matches prompt text and supporting answer content without regard to case', () => {
  assert.ok(filterInterviewQuestions(interviewQuestions, { search: 'hTtP' })
    .some((question) => question.id === 'http-request-response'));
  assert.ok(filterInterviewQuestions(interviewQuestions, { search: 'overfitting occurs' })
    .some((question) => question.id === 'overfitting-and-validation'));
  assert.ok(filterInterviewQuestions(interviewQuestions, { search: 'STAR' })
    .some((question) => question.id === 'team-disagreement-star'));
});

test('category, difficulty, topic, and role filters combine correctly', () => {
  const technical = filterInterviewQuestions(interviewQuestions, { category: 'Technical Concepts' });
  assert.ok(technical.length > 0);
  assert.ok(technical.every((question) => question.category === 'Technical Concepts'));

  const beginner = filterInterviewQuestions(interviewQuestions, { difficulty: 'Beginner' });
  assert.ok(beginner.length > 0);
  assert.ok(beginner.every((question) => question.difficulty === 'Beginner'));

  const topic = filterInterviewQuestions(interviewQuestions, { topic: 'SQL joins' });
  assert.deepEqual(topic.map((question) => question.id), ['sql-join-difference']);

  const frontend = filterInterviewQuestions(interviewQuestions, { role: 'Frontend Developer' });
  assert.ok(frontend.some((question) => question.id === 'introduce-yourself-entry-level'));
  assert.ok(frontend.some((question) => question.id === 'frontend-loading-error-state'));
  assert.ok(!frontend.some((question) => question.id === 'sql-join-difference'));

  const combined = filterInterviewQuestions(interviewQuestions, {
    category: 'Role-Specific',
    difficulty: 'Beginner',
    topic: 'Metric definition',
    role: 'Data Analyst',
  });
  assert.deepEqual(combined.map((question) => question.id), ['data-analyst-metric-definition']);
});

test('empty matches and filter options are handled consistently', () => {
  assert.deepEqual(filterInterviewQuestions(interviewQuestions, { search: 'no-such-interview-topic-123' }), []);
  const topics = getInterviewQuestionTopics(interviewQuestions);
  assert.ok(topics.includes('HTTP and APIs'));
  assert.deepEqual(topics, [...topics].sort((left, right) => left.localeCompare(right)));

  const roles = getInterviewQuestionRoles(interviewQuestions, careerRoles);
  assert.ok(roles.some((role) => role.title === 'Frontend Developer'));
  assert.ok(roles.every((role) => careerRoles.some((catalogRole) => catalogRole.id === role.id)));
});

test('bookmark toggle adds and removes an ID without duplicating it', () => {
  const bookmarked = toggleInterviewQuestionBookmark([], 'http-request-response');
  assert.deepEqual(bookmarked, ['http-request-response']);
  assert.deepEqual(
    toggleInterviewQuestionBookmark(bookmarked, 'http-request-response'),
    [],
  );
  assert.deepEqual(
    toggleInterviewQuestionBookmark(['first'], 'second'),
    ['first', 'second'],
  );
});

test('bookmarks persist only valid known question IDs and report storage failures', () => {
  const storage = new MemoryStorage();
  const validIds = new Set(interviewQuestions.map((question) => question.id));
  const userId = 'student-1';
  const ids = ['http-request-response', 'http-request-response', 'unknown-id'];

  assert.deepEqual(writeQuestionBookmarks(storage, ids, userId), { saved: true, error: '' });
  const storageKey = getQuestionBookmarksStorageKey(userId);
  assert.equal(storageKey, `${QUESTION_BOOKMARKS_STORAGE_PREFIX}:student-1`);
  assert.equal(storage.getItem(storageKey), JSON.stringify(ids));
  assert.deepEqual(readQuestionBookmarks(storage, validIds, userId), {
    ids: ['http-request-response'],
    error: '',
  });

  storage.setItem(storageKey, '{invalid');
  assert.match(readQuestionBookmarks(storage, validIds, userId).error, /could not be read/);
  assert.equal(writeQuestionBookmarks(null, ids, userId).saved, false);
  assert.match(readQuestionBookmarks(null, validIds, userId).error, /unavailable/);
  assert.equal(getQuestionBookmarksStorageKey(''), null);
  assert.deepEqual(readQuestionBookmarks(storage, validIds, 'other-student'), { ids: [], error: '' });
});
