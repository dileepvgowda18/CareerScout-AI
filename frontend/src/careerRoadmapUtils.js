import { getCareerPathway, getCareerPathways, getCareerRole, buildCareerLearningPlan } from './careerCatalog.js';
import { getResourcesForCareer } from './resourceCatalog.js';

const STAGE_DEFINITIONS = [
  {
    id: 'beginner',
    title: 'Beginner',
    priority: 'Beginner',
    description: 'Build the foundations for your selected pathway.',
  },
  {
    id: 'intermediate',
    title: 'Intermediate',
    priority: 'Intermediate',
    description: 'Apply core concepts in focused, reviewable practice.',
  },
  {
    id: 'advanced',
    title: 'Advanced',
    priority: 'Advanced',
    description: 'Combine your skills in increasingly complete project work.',
  },
];

function getStringList(value) {
  return Array.isArray(value)
    ? [...new Set(value.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean))]
    : [];
}

function getCareerTarget(profile, recommendations) {
  const savedSelection = profile?.selectedCareerPathway;
  const selectedRole = getCareerRole(savedSelection?.careerId)
    || getCareerRole(savedSelection?.careerPath);
  if (selectedRole) {
    const pathway = getCareerPathway(selectedRole.id, savedSelection?.pathwayId);
    return { role: selectedRole, pathway, source: 'Selected in your Student Profile' };
  }

  const savedRecommendations = (Array.isArray(recommendations) ? recommendations : [])
    .flatMap((record) => Array.isArray(record?.careerRecommendations)
      ? record.careerRecommendations
      : [record]);
  for (const recommendation of savedRecommendations) {
    const role = getCareerRole(recommendation?.careerId)
      || getCareerRole(recommendation?.careerPath);
    if (!role) continue;
    const pathway = getCareerPathway(role.id, recommendation?.pathwayId)
      || getCareerPathways(role.id)[0];
    if (pathway) return { role, pathway, source: 'From your saved Career Recommendations' };
  }

  return null;
}

function slug(value) {
  return String(value || '')
    .toLocaleLowerCase('en-US')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'topic';
}

function buildSkillTasks(stageId, steps) {
  return steps.flatMap((step) => {
    const known = step.reusedSkills.length > 0;
    const skillSlug = slug(step.skill);
    return [
      {
        id: `${stageId}:study:${step.sequenceOrder}:${skillSlug}`,
        title: `${known ? 'Deepen' : 'Study'} ${step.skill}`,
        description: step.whyItMatters,
      },
      {
        id: `${stageId}:practice:${step.sequenceOrder}:${skillSlug}`,
        title: `Practice ${step.skill}`,
        description: step.exercise,
      },
    ];
  });
}

function buildLearningStage(definition, steps, plan, role) {
  const stageProjects = [...new Set(
    steps.map((step) => step.projectMilestone).filter(Boolean),
  )].slice(0, 2);
  if (!stageProjects.length) stageProjects.push(plan.projectMilestone);

  const tasks = buildSkillTasks(definition.id, steps);
  if (!steps.length) {
    tasks.push({
      id: `${definition.id}:review-prerequisites`,
      title: 'Review the pathway foundations',
      description: plan.prerequisites.length
        ? `Refresh these prerequisites: ${plan.prerequisites.join(', ')}.`
        : `Review the core ideas in ${plan.pathwayName}.`,
    });
  }
  stageProjects.forEach((project, index) => {
    tasks.push({
      id: `${definition.id}:project:${index + 1}`,
      title: index === 0 ? 'Build a pathway project milestone' : 'Extend your project milestone',
      description: project,
    });
  });

  const resources = getResourcesForCareer({
    domainId: role.domainId,
    roleTitle: role.title,
    topics: steps.length ? steps.map((step) => step.skill) : [plan.pathwayFocus, plan.pathwayName],
    limit: 3,
  });

  return {
    ...definition,
    skills: steps.map((step) => ({
      name: step.skill,
      hasProfileEvidence: step.reusedSkills.length > 0,
      evidence: step.reusedSkills,
    })),
    topics: steps.map((step) => ({
      name: step.skill,
      description: step.whyItMatters,
      prerequisites: step.prerequisites,
    })),
    projects: stageProjects,
    resources,
    tasks,
  };
}

function buildJobReadyStage(plan, role) {
  const projects = [plan.projectMilestone].filter(Boolean);
  const resources = getResourcesForCareer({
    domainId: role.domainId,
    roleTitle: role.title,
    topics: [...plan.steps.map((step) => step.skill), plan.pathwayFocus],
    limit: 4,
  });

  return {
    id: 'job-ready',
    title: 'Job Ready',
    priority: 'Job Ready',
    description: 'Turn your learning and project evidence into practical next steps.',
    skills: plan.steps.map((step) => ({
      name: step.skill,
      hasProfileEvidence: step.reusedSkills.length > 0,
      evidence: step.reusedSkills,
    })),
    topics: [
      { name: 'Portfolio evidence', description: `Document the work you completed for ${plan.pathwayName}.`, prerequisites: [] },
      { name: 'Role preparation', description: `Connect your experience to the work of a ${role.title}.`, prerequisites: [] },
    ],
    projects,
    resources,
    tasks: [
      {
        id: 'job-ready:capstone',
        title: 'Complete and document your pathway project',
        description: plan.projectMilestone,
      },
      {
        id: 'job-ready:profile',
        title: 'Review your profile evidence',
        description: 'Check that your education, skills, projects, and interests reflect your current experience.',
      },
      {
        id: 'job-ready:resume',
        title: 'Prepare a role-focused resume draft',
        description: `Use real evidence that relates to ${role.title}; do not claim skills or experience you have not demonstrated.`,
      },
      {
        id: 'job-ready:search',
        title: 'Explore roles and track applications',
        description: 'Review relevant openings and keep follow-ups organized in your application tracker.',
      },
    ],
  };
}

export function buildCareerRoadmap(profile, recommendations = []) {
  const target = getCareerTarget(profile, recommendations);
  if (!target?.role || !target.pathway) return null;

  const plan = buildCareerLearningPlan(target.role.id, target.pathway.id, profile || {});
  const experienceLevel = typeof profile?.experienceLevel === 'string'
    ? profile.experienceLevel.trim()
    : '';
  const startStage = ['Beginner', 'Intermediate', 'Advanced'].includes(experienceLevel)
    ? experienceLevel.toLocaleLowerCase('en-US')
    : 'beginner';
  if (!plan) return null;

  const stages = STAGE_DEFINITIONS.map((definition) => {
    const steps = plan.steps.filter((step) => step.priority === definition.priority);
    return {
      ...buildLearningStage(definition, steps, plan, target.role),
      isSuggestedStart: definition.id === startStage,
    };
  });
  stages.push({ ...buildJobReadyStage(plan, target.role), isSuggestedStart: false });

  const interests = getStringList([
    ...getStringList(profile?.careerInterests),
    ...getStringList(profile?.interests),
    ...getStringList(profile?.preferredWorkAreas),
  ]);
  const skills = getStringList(profile?.skills);
  const education = [
    profile?.degree,
    profile?.branch,
    profile?.college,
    profile?.graduationYear,
  ].filter((item) => typeof item === 'string' && item.trim()).join(' · ');
  return {
    id: `${target.role.id}::${target.pathway.id}`,
    careerId: target.role.id,
    careerPath: target.role.title,
    careerDomain: target.role.domainLabel,
    pathwayId: target.pathway.id,
    pathwayName: target.pathway.label,
    pathwayFocus: target.pathway.focus,
    source: target.source,
    personalization: {
      education: education || 'Not added to your profile yet',
      experienceLevel: experienceLevel || 'Not specified',
      interests,
      skills,
      startStage,
    },
    stages,
  };
}

export function getCareerRoadmapProgress(stages, completedTaskIds = []) {
  const completed = completedTaskIds instanceof Set
    ? completedTaskIds
    : new Set(Array.isArray(completedTaskIds) ? completedTaskIds : []);
  const stageProgress = (Array.isArray(stages) ? stages : []).map((stage) => {
    const taskIds = [...new Set((stage.tasks || []).map((task) => task.id))];
    const completedCount = taskIds.filter((taskId) => completed.has(taskId)).length;
    const total = taskIds.length;
    return {
      id: stage.id,
      completed: completedCount,
      total,
      remaining: total - completedCount,
      percent: total ? Math.round((completedCount / total) * 100) : 0,
      status: completedCount === total && total > 0
        ? 'Completed'
        : completedCount > 0
          ? 'In progress'
          : 'Not started',
    };
  });
  const total = stageProgress.reduce((sum, stage) => sum + stage.total, 0);
  const completedCount = stageProgress.reduce((sum, stage) => sum + stage.completed, 0);

  return {
    completed: completedCount,
    total,
    remaining: total - completedCount,
    percent: total ? Math.round((completedCount / total) * 100) : 0,
    stages: stageProgress,
  };
}

export function getCareerRoadmapProgressDocumentId(careerId, pathwayId) {
  return encodeURIComponent(`${careerId}::${pathwayId}`);
}
