import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCareerLearningPlan, getCareerRole } from '../src/careerCatalog.js';
import { buildLearningHubModules } from '../src/learningHubUtils.js';

test('Learning Hub modules preserve pathway topics, exercises, interview relevance, and curated resources', () => {
  const role = getCareerRole('SOC Analyst');
  const plan = buildCareerLearningPlan(role.id, 'soc-defensive', { skills: ['Networking'] });
  const modules = buildLearningHubModules(plan, role);
  const topics = modules.flatMap((module) => module.topics);
  const networking = topics.find((topic) => topic.skill === 'Networking');

  assert(modules.some((module) => module.level === 'Beginner'));
  assert.equal(topics.length, plan.steps.length);
  assert.match(networking.explanation, /supports Alert triage/i);
  assert.match(networking.example, /can contribute to Alert triage/i);
  assert.match(networking.practiceExercise, /sample logs|training environment/i);
  assert.match(networking.application, /defensive incident timeline/i);
  assert.match(networking.interviewPrompt, /SOC Analyst/);
  assert(networking.resources.some((resource) => resource.id === 'tryhackme-pre-security'));
  assert.equal(networking.knowledgeCheck.options.find((option) => option.id === networking.knowledgeCheck.correctOptionId).label.includes('pathway focus'), true);
  assert.match(networking.knowledgeCheck.explanation, /not proof of existing proficiency/i);
});

test('Learning Hub returns no modules for missing or empty plans', () => {
  assert.deepEqual(buildLearningHubModules(null), []);
  assert.deepEqual(buildLearningHubModules({ steps: [] }), []);
});
