import { normalizeSkillName } from './jobMatchUtils.js';

const PROFILE_COMPLETION_FIELDS = [
  (profile) => typeof profile?.fullName === 'string' && Boolean(profile.fullName.trim()),
  (profile) => typeof profile?.email === 'string' && Boolean(profile.email.trim()),
  (profile) => typeof profile?.degree === 'string' && Boolean(profile.degree.trim()),
  (profile) => typeof profile?.branch === 'string' && Boolean(profile.branch.trim()),
  (profile) => typeof profile?.college === 'string' && Boolean(profile.college.trim()),
  (profile) => typeof profile?.graduationYear === 'string' && Boolean(profile.graduationYear.trim()),
  (profile) => Array.isArray(profile?.interests) && profile.interests.length > 0,
  (profile) => Boolean(profile?.experienceLevel),
];

function skillKey(skill) {
  return normalizeSkillName(skill).toLocaleLowerCase('en-US');
}

export function calculateProfileCompletion(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return null;
  const completedFields = PROFILE_COMPLETION_FIELDS.filter((hasValue) => hasValue(profile)).length;
  return {
    completedFields,
    totalFields: PROFILE_COMPLETION_FIELDS.length,
    percent: Math.round((completedFields / PROFILE_COMPLETION_FIELDS.length) * 100),
  };
}

export function getRemainingLearningSkills(steps, completedSkills) {
  if (!Array.isArray(steps)) return [];
  const completed = new Set(
    (Array.isArray(completedSkills) ? completedSkills : [])
      .filter((skill) => typeof skill === 'string')
      .map(skillKey),
  );
  const seen = new Set();
  return steps.filter((step) => {
    if (typeof step?.skill !== 'string' || !step.skill.trim()) return false;
    const key = skillKey(step.skill);
    if (seen.has(key) || completed.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function calculateLearningProgress(steps, completedSkills) {
  if (!Array.isArray(steps) || steps.length === 0) return null;
  const uniqueSteps = [];
  const seen = new Set();
  steps.forEach((step) => {
    if (typeof step?.skill !== 'string' || !step.skill.trim()) return;
    const key = skillKey(step.skill);
    if (seen.has(key)) return;
    seen.add(key);
    uniqueSteps.push(key);
  });
  if (uniqueSteps.length === 0) return null;

  const completed = new Set(
    (Array.isArray(completedSkills) ? completedSkills : [])
      .filter((skill) => typeof skill === 'string')
      .map(skillKey),
  );
  const completedCount = uniqueSteps.filter((skill) => completed.has(skill)).length;
  return {
    completed: completedCount,
    total: uniqueSteps.length,
    percent: Math.round((completedCount / uniqueSteps.length) * 100),
  };
}
