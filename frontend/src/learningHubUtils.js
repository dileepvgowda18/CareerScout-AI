import { getResourcesForCareer } from './resourceCatalog.js';

const moduleDefinitions = [
  { level: 'Beginner', title: 'Foundations' },
  { level: 'Intermediate', title: 'Building skills' },
  { level: 'Advanced', title: 'Applied practice' },
];

export function buildLearningHubModules(plan, role) {
  if (!plan || !Array.isArray(plan.steps)) return [];

  return moduleDefinitions.flatMap(({ level, title }) => {
    const topics = plan.steps
      .filter((step) => (step.priority || 'Beginner') === level)
      .map((step) => {
        const resources = role
          ? getResourcesForCareer({
            domainId: role.domainId,
            roleTitle: role.title,
            topics: [step.skill],
            limit: 3,
          })
          : [];

        return {
          skill: step.skill,
          sequenceOrder: step.sequenceOrder,
          level,
          explanation: step.whyItMatters || `${step.skill} supports ${plan.pathwayFocus}.`,
          example: `In a ${role?.title || plan.careerPath} task, ${step.skill} can contribute to ${plan.pathwayFocus}.`,
          practiceExercise: step.exercise || plan.exercise || '',
          application: step.projectMilestone || plan.projectMilestone || '',
          interviewPrompt: `How would you apply ${step.skill} to the work of a ${role?.title || plan.careerPath}?`,
          resources,
          knowledgeCheck: {
            question: `Why is ${step.skill} included in the ${plan.pathwayName} pathway?`,
            options: [
              { id: 'pathway-focus', label: `It supports the pathway focus: ${plan.pathwayFocus}.` },
              { id: 'every-role', label: 'It is required in the same way for every career role.' },
              { id: 'proof-of-skill', label: 'Its appearance in a plan proves I already have the skill.' },
            ],
            correctOptionId: 'pathway-focus',
            explanation: `The career catalog connects ${step.skill} to ${plan.pathwayFocus}. A planned topic is a learning target, not proof of existing proficiency.`,
          },
        };
      });

    return topics.length ? [{ level, title, topics }] : [];
  });
}
