export const pageHashes = {
  home: '',
  overview: '#overview',
  dashboard: '#student-dashboard',
  profile: '#student-profile',
  profileEdit: '#student-profile-edit',
  profileHistory: '#student-profile-history',
  recommendations: '#career-recommendations',
  careerRoadmap: '#career-roadmap',
  learning: '#skill-gap-learning',
  learningResources: '#learning-resources',
  learningHub: '#learning-hub',
  learningDashboard: '#learning-dashboard',
  interviewStudio: '#interview-studio',
  questionBank: '#interview-question-bank',
  jobMatch: '#job-match-analyzer',
  jobTracker: '#job-application-tracker',
  jobDiscovery: '#job-discovery',
  resume: '#resume-builder',
  jobPreparation: '#job-preparation',
  settings: '#settings',
  login: '#sign-in',
  register: '#get-started',
  username: '#choose-username',
};

export const temporarilyHiddenPageKeys = Object.freeze([
  'overview',
  'learningDashboard',
  'learningHub',
  'interviewStudio',
  'questionBank',
  'jobPreparation',
]);

export function isTemporarilyHiddenPageHash(hash) {
  const page = Object.entries(pageHashes).find(([, routeHash]) => routeHash && routeHash === hash)?.[0];
  return temporarilyHiddenPageKeys.includes(page);
}

export function getPageFromHash(hash) {
  if (hash === '#top') return 'home';
  const page = Object.entries(pageHashes).find(([, routeHash]) => routeHash && routeHash === hash)?.[0] || 'home';
  return temporarilyHiddenPageKeys.includes(page) ? 'dashboard' : page;
}
