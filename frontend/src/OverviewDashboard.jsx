import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
} from 'firebase/firestore';
import { auth } from './firebase.js';
import { firestore } from './firebaseData.js';
import { buildCareerLearningPlan, getCareerPathway, getCareerRole } from './careerCatalog.js';
import { calculateLearningProgress, calculateProfileCompletion, getRemainingLearningSkills } from './dashboardUtils.js';
import { normalizeSkillName } from './jobMatchUtils.js';
import AppIcon from './AppIcon.jsx';
import WorkspaceHero from './WorkspaceHero.jsx';
import WorkspaceProgressRing from './WorkspaceProgressRing.jsx';
import WorkspaceFeatureCard from './WorkspaceFeatureCard.jsx';
import usePageReveal from './usePageReveal.js';
import './WorkspaceDashboard.css';

function canUseProfile(user) {
  return Boolean(user?.uid && (
    user.emailVerified
    || user.providerData?.some((provider) => provider.providerId === 'google.com')
  ));
}

function skillKey(skill) {
  return normalizeSkillName(skill).toLocaleLowerCase('en-US');
}

function deriveOverview(profile, recommendationSnapshots, progressSnapshots) {
  const recommendationRows = recommendationSnapshots.docs.flatMap((snapshot) => {
    const saved = snapshot.data();
    return (Array.isArray(saved.careerRecommendations) ? saved.careerRecommendations : [])
      .filter((career) => typeof career?.careerPath === 'string' && career.careerPath.trim())
      .map((career) => ({ career, recommendationId: snapshot.id }));
  });
  const selection = profile?.selectedCareerPathway;
  const selectedCareer = selection?.recommendationId
    ? recommendationRows.find((row) => row.recommendationId === selection.recommendationId
      && row.career.careerPath === selection.careerPath
      && row.career.pathwayId === selection.pathwayId)?.career
    : null;
  const career = selectedCareer || selection || recommendationRows[0]?.career || null;
  if (!career) {
    return {
      profileCompletion: calculateProfileCompletion(profile),
      career: null,
      learningProgress: null,
      nextSkills: [],
      source: '',
    };
  }

  const role = getCareerRole(career.careerId || career.careerPath);
  const pathway = role ? getCareerPathway(role.id, career.pathwayId) : null;
  const catalogPlan = role && pathway
    ? buildCareerLearningPlan(role.id, pathway.id, profile || {})
    : null;
  const savedSteps = Array.isArray(career.skillLearningPlan)
    ? [...career.skillLearningPlan].sort((first, second) => first.sequenceOrder - second.sequenceOrder)
    : [];
  const skills = savedSteps.length
    ? savedSteps
    : (catalogPlan?.steps || (Array.isArray(career.missingSkills)
      ? career.missingSkills.map((skill, index) => ({ skill, sequenceOrder: index + 1 }))
      : []));
  const careerPath = typeof career.careerPath === 'string' ? career.careerPath.trim() : role?.title || '';
  const completedSkills = new Set(progressSnapshots.docs
    .map((snapshot) => snapshot.data())
    .filter((entry) => entry.completed === true
      && typeof entry.skill === 'string'
      && typeof entry.careerPath === 'string'
      && entry.careerPath.trim().toLocaleLowerCase('en-US') === careerPath.toLocaleLowerCase('en-US'))
    .map((entry) => skillKey(entry.skill)));
  const uniqueSkills = [];
  const seen = new Set();
  skills.forEach((step) => {
    if (typeof step?.skill !== 'string' || !step.skill.trim()) return;
    const key = skillKey(step.skill);
    if (seen.has(key)) return;
    seen.add(key);
    uniqueSkills.push(step);
  });
  const completed = uniqueSkills.filter((step) => completedSkills.has(skillKey(step.skill))).map((step) => step.skill);

  return {
    profileCompletion: calculateProfileCompletion(profile),
    career,
    learningProgress: calculateLearningProgress(uniqueSkills, completed),
    nextSkills: getRemainingLearningSkills(uniqueSkills, completed).slice(0, 3),
    source: selection ? 'Selected from your profile' : 'From saved recommendations',
  };
}

function OverviewDashboard({
  user,
  username,
  onOpenLearningDashboard,
  onOpenCareerDashboard,
  onOpenProfile,
  onOpenRecommendations,
  onOpenJobDiscovery,
  onOpenJobMatch,
  onOpenJobTracker,
  onOpenResume,
  onOpenSkillGapLearning,
}) {
  const motionRootRef = usePageReveal('.dashboard-page');
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const uid = user?.uid;

    async function loadOverview() {
      setLoading(true);
      setError('');
      setSnapshot(null);
      if (!canUseProfile(user) || auth?.currentUser?.uid !== uid) {
        setLoading(false);
        setError('Sign in with a verified account to load your saved career and learning overview.');
        return;
      }
      if (!firestore) {
        setLoading(false);
        setError('Firebase is not configured, so saved overview data is unavailable.');
        return;
      }

      try {
        const [profileSnapshot, recommendationSnapshots, progressSnapshots] = await Promise.all([
          getDoc(doc(firestore, 'users', uid, 'profile', 'profile')),
          getDocs(query(
            collection(firestore, 'users', uid, 'careerRecommendations'),
            orderBy('generatedAt', 'desc'),
            limit(20),
          )),
          getDocs(collection(firestore, 'users', uid, 'skillProgress')),
        ]);
        if (cancelled || auth?.currentUser?.uid !== uid) return;
        const profile = profileSnapshot.exists() ? profileSnapshot.data() : null;
        setSnapshot(deriveOverview(profile, recommendationSnapshots, progressSnapshots));
      } catch {
        if (!cancelled) setError('Saved overview data could not be loaded. Check your connection and try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadOverview();
    return () => { cancelled = true; };
  }, [user?.uid, loadAttempt]);

  const studentName = typeof username === 'string' ? username.trim() : '';
  const career = snapshot?.career;
  const careerPercent = snapshot?.profileCompletion?.percent;
  const learningPercent = snapshot?.learningProgress?.percent;
  const nextSkills = snapshot?.nextSkills || [];

  const careerFeatures = [
    { icon: 'user', title: 'Student Profile', description: 'Manage your profile and skills.', actionLabel: 'Complete Profile', tone: 'cyan', onClick: onOpenProfile },
    { icon: 'target', title: 'Career Recommendations', description: 'Discover career paths from your profile.', actionLabel: 'Explore Careers', tone: 'pink', onClick: onOpenRecommendations },
    { icon: 'search', title: 'Job Discovery', description: 'Find suitable opportunities.', actionLabel: 'Find Jobs', tone: 'green', onClick: onOpenJobDiscovery },
    { icon: 'chart', title: 'AI Job Match Analyzer', description: 'Check how a role matches your skills.', actionLabel: 'Analyze a Role', tone: 'amber', onClick: onOpenJobMatch },
    { icon: 'file', title: 'Resume Builder', description: 'Create a profile-based resume draft.', actionLabel: 'Build Resume', tone: 'lime', onClick: onOpenResume },
    { icon: 'checklist', title: 'Application Tracker', description: 'Manage your saved applications.', actionLabel: 'View Applications', tone: 'blue', onClick: onOpenJobTracker },
  ];
  const learningFeatures = [
    { icon: 'dashboard', title: 'Learning Dashboard', description: 'Review your saved pathway and learning progress.', actionLabel: 'Open Dashboard', tone: 'violet', onClick: onOpenLearningDashboard },
    { icon: 'chartBars', title: 'Skill Gap & Learning Resources', description: 'Find skills to develop and resources.', actionLabel: 'View Skills', tone: 'pink', onClick: onOpenSkillGapLearning },
  ];

  return (
    <section ref={motionRootRef} className="dashboard-page workspace-dashboard overview-dashboard" aria-labelledby="overview-dashboard-title">
      <header className="workspace-page-heading">
        <div>
          <p className="eyebrow"><span className="eyebrow-dot" /> Workspace</p>
          <h1 id="overview-dashboard-title">{studentName ? `Welcome back, ${studentName}` : 'Your CareerScout workspace'}</h1>
          <p>Start with your career direction, then build the skills to move forward.</p>
        </div>
      </header>

      {error && (
        <div className="workspace-data-notice" role="alert">
          <span>{error}</span>
          {canUseProfile(user) && firestore && <button className="text-action" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Retry <AppIcon name="arrow" size={14} /></button>}
        </div>
      )}

      <WorkspaceHero
        kind="career"
        label="Career & Job Dashboard"
        title="Build Your Career, Reach"
        highlight="Your Goals"
        description="Complete your profile, explore career opportunities, and get personalized recommendations."
        art="rocket"
      >
        <div className="workspace-overview-strip">
          <article className="workspace-profile-progress">
            <WorkspaceProgressRing value={loading ? null : careerPercent} label="Profile completion" emptyLabel={loading ? 'loading' : 'not started'} />
            <div className="workspace-profile-progress-copy">
              <strong>Profile Completion</strong>
              <small>{loading ? 'Loading your saved profile...' : snapshot?.profileCompletion ? 'Add details to improve your career recommendations.' : 'Create your profile to get started.'}</small>
              <button className="workspace-pill-action" type="button" onClick={onOpenProfile}>{snapshot?.profileCompletion ? 'Complete Profile' : 'Create Profile'} <AppIcon name="arrow" size={14} /></button>
            </div>
          </article>
          <article className="workspace-journey-card">
            <strong>Your Career Journey</strong>
            <ol>
              <li className={careerPercent === 100 ? 'is-complete' : ''}><span>1</span><small>Profile</small></li>
              <li className={career ? 'is-complete' : ''}><span>2</span><small>Explore Careers</small></li>
              <li><span>3</span><small>Find Jobs</small></li>
              <li><span>4</span><small>Grow</small></li>
            </ol>
          </article>
          <article className="workspace-recommended-card">
            <span className="workspace-recommended-kicker"><AppIcon name="sparkles" size={14} /> Recommended Career</span>
            {career ? (
              <>
                <strong>{career.careerPath}</strong>
                <small>{career.careerDomain || career.domainLabel || 'From your saved career pathway'}</small>
              </>
            ) : (
              <>
                <strong>No pathway selected</strong>
                <small>Your saved career recommendation will appear here.</small>
              </>
            )}
            <button className="workspace-pill-action" type="button" onClick={onOpenRecommendations}>Explore Details <AppIcon name="arrow" size={14} /></button>
          </article>
        </div>
        <div className="workspace-feature-heading">
          <div><span className="workspace-heading-marker" /><h3>Career &amp; Job Features</h3></div>
          <button className="workspace-view-all" type="button" onClick={onOpenCareerDashboard}>View All Features <AppIcon name="arrow" size={14} /></button>
        </div>
        <div className="workspace-feature-grid workspace-feature-grid--career">
          {careerFeatures.map((feature) => <WorkspaceFeatureCard key={feature.title} {...feature} />)}
        </div>
      </WorkspaceHero>

      <WorkspaceHero
        kind="learning"
        label="Learning Dashboard"
        title="Build Skills, Track Progress"
        highlight="Grow Your Career"
        description="Identify skill gaps, follow your saved career pathway, and explore relevant learning resources."
        art="graduation"
      >
        <div className="workspace-learning-strip">
          <article className="workspace-learning-progress">
            <WorkspaceProgressRing value={loading ? null : learningPercent} label="Learning progress" emptyLabel={loading ? 'loading' : 'no pathway selected'} />
            <div><strong>Learning Progress</strong><small>{loading ? 'Loading saved progress...' : career ? 'Continue your learning journey.' : 'Choose a saved career pathway to begin.'}</small></div>
          </article>
          <div className="workspace-learning-focus">
            <strong>Your Learning Focus</strong>
            <div className="workspace-focus-tags">
              {nextSkills.length
                ? nextSkills.slice(0, 3).map((step) => <span key={step.skill}>{step.skill}</span>)
                : <span>{career ? 'Pathway skills are complete' : 'Select a career pathway'}</span>}
            </div>
          </div>
          <button className="workspace-pill-action workspace-learning-action" type="button" onClick={onOpenLearningDashboard}>Open Learning Dashboard <AppIcon name="arrow" size={14} /></button>
        </div>
        <div className="workspace-feature-heading">
          <div><span className="workspace-heading-marker" /><h3>Learning Features</h3></div>
          <button className="workspace-view-all" type="button" onClick={onOpenLearningDashboard}>View All Features <AppIcon name="arrow" size={14} /></button>
        </div>
        <div className="workspace-feature-grid workspace-feature-grid--learning">
          {learningFeatures.map((feature) => <WorkspaceFeatureCard key={feature.title} {...feature} />)}
        </div>
      </WorkspaceHero>
    </section>
  );
}

export default OverviewDashboard;
