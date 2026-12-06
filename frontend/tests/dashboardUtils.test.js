import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateLearningProgress,
  calculateProfileCompletion,
  getRemainingLearningSkills,
} from '../src/dashboardUtils.js';

test('profile completion is unavailable without saved profile data and uses saved required fields', () => {
  assert.equal(calculateProfileCompletion(null), null);
  assert.deepEqual(calculateProfileCompletion({}), {
    completedFields: 0,
    totalFields: 8,
    percent: 0,
  });
  assert.deepEqual(calculateProfileCompletion({
    fullName: '  Sam  ',
    email: 'sam@example.test',
    interests: ['design'],
  }), {
    completedFields: 3,
    totalFields: 8,
    percent: 38,
  });
});

test('learning progress counts only unique pathway skills with saved completion records', () => {
  const steps = [
    { skill: 'JavaScript' },
    { skill: 'HTML' },
    { skill: 'JavaScript' },
  ];
  assert.deepEqual(calculateLearningProgress(steps, ['javascript']), {
    completed: 1,
    total: 2,
    percent: 50,
  });
  assert.equal(calculateLearningProgress([], []), null);
  assert.deepEqual(getRemainingLearningSkills(steps, ['javascript']), [{ skill: 'HTML' }]);
});

test('missing and malformed progress never marks planned skills as completed', () => {
  const steps = [{ skill: 'SQL' }, { skill: 'Python' }];
  assert.deepEqual(calculateLearningProgress(steps, []), {
    completed: 0,
    total: 2,
    percent: 0,
  });
  assert.deepEqual(getRemainingLearningSkills(steps, null), steps);
});
