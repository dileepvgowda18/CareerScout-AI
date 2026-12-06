import assert from 'node:assert/strict';
import test from 'node:test';
import { careerRoles, getCareerPathways } from '../src/careerCatalog.js';
import {
  buildCareerRoadmap,
  getCareerRoadmapProgress,
  getCareerRoadmapProgressDocumentId,
} from '../src/careerRoadmapUtils.js';

const softwareEngineer = careerRoles.find((role) => role.title === 'Software Engineer');
const softwarePathway = getCareerPathways(softwareEngineer.id)[0];

test('roadmap uses the saved profile pathway and creates four catalog-based stages', () => {
  const roadmap = buildCareerRoadmap({
    selectedCareerPathway: {
      careerId: softwareEngineer.id,
      careerPath: softwareEngineer.title,
      pathwayId: softwarePathway.id,
    },
    degree: 'Bachelor of Technology',
    branch: 'Computer Science',
    college: 'Synthetic University',
    graduationYear: '2027',
    experienceLevel: 'Intermediate',
    skills: ['Python'],
    interests: ['Software development'],
  });

  assert.equal(roadmap.careerPath, 'Software Engineer');
  assert.equal(roadmap.pathwayId, softwarePathway.id);
  assert.deepEqual(roadmap.stages.map((stage) => stage.id), [
    'beginner',
    'intermediate',
    'advanced',
    'job-ready',
  ]);
  assert.equal(roadmap.personalization.experienceLevel, 'Intermediate');
  assert.equal(roadmap.personalization.startStage, 'intermediate');
  assert.match(roadmap.personalization.education, /Computer Science/);
  assert.ok(roadmap.personalization.skills.includes('Python'));
  assert.ok(roadmap.stages.every((stage) => stage.tasks.length > 0));
  assert.ok(roadmap.stages.some((stage) => stage.isSuggestedStart));
  assert.ok(roadmap.stages.flatMap((stage) => stage.resources).every((resource) => resource.url.startsWith('https://')));
});

test('roadmap uses a saved recommendation when no profile pathway has been selected', () => {
  const roadmap = buildCareerRoadmap(
    { experienceLevel: 'Beginner' },
    [{
      careerRecommendations: [{
        careerId: softwareEngineer.id,
        careerPath: softwareEngineer.title,
        pathwayId: softwarePathway.id,
      }],
    }],
  );

  assert.equal(roadmap.careerPath, softwareEngineer.title);
  assert.equal(roadmap.source, 'From your saved Career Recommendations');
});

test('roadmap stays empty until the student has a saved career direction', () => {
  assert.equal(buildCareerRoadmap({ skills: ['Python'] }), null);
});

test('progress counts completed tasks once and ignores ids outside the roadmap', () => {
  const stages = [
    { id: 'beginner', tasks: [{ id: 'a' }, { id: 'b' }] },
    { id: 'advanced', tasks: [{ id: 'c' }] },
  ];
  const progress = getCareerRoadmapProgress(stages, ['a', 'c', 'unknown', 'a']);

  assert.equal(progress.completed, 2);
  assert.equal(progress.total, 3);
  assert.equal(progress.remaining, 1);
  assert.equal(progress.percent, 67);
  assert.deepEqual(progress.stages.map(({ id, status, percent }) => ({ id, status, percent })), [
    { id: 'beginner', status: 'In progress', percent: 50 },
    { id: 'advanced', status: 'Completed', percent: 100 },
  ]);
});

test('progress document id is deterministic for a career and pathway pair', () => {
  assert.equal(
    getCareerRoadmapProgressDocumentId('software-engineer', 'backend'),
    'software-engineer%3A%3Abackend',
  );
});
