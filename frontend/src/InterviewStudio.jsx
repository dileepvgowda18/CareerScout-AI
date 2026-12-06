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
import { normalizeSkillName } from './jobMatchUtils.js';
import { calculateLearningProgress, getRemainingLearningSkills } from './dashboardUtils.js';
import AppIcon from './AppIcon.jsx';
import WorkspaceHero from './WorkspaceHero.jsx';
import WorkspaceProgressRing from './WorkspaceProgressRing.jsx';
import WorkspaceFeatureCard from './WorkspaceFeatureCard.jsx';
import usePageReveal from './usePageReveal.js';
import './WorkspaceDashboard.css';
import './InterviewStudio.css';

function canUseProfile(user) {
  return Boolean(user?.uid && (
    user.emailVerified
    || user.providerData?.some((provider) => provider.providerId === 'google.com')
  ));
}

function skillKey(skill) {
  return normalizeSkillName(skill).toLocaleLowerCase('en-US');
}

function getPathwayData(profile, recommendationSnapshots, progressSnapshots) {
  const savedSelection = profile?.selectedCareerPathway;
  const recommendations = recommendationSnapshots.docs.flatMap((snapshot) => {
    const saved = snapshot.data();
    return (Array.isArray(saved.careerRecommendations) ? saved.careerRecommendations : [])
      .filter((career) => typeof career?.careerPath === 'string' && career.careerPath.trim())
      .map((career) => ({ career, recommendationId: snapshot.id }));
  });
  const selectedRecord = savedSelection?.recommendationId
    ? recommendations.find(({ recommendationId }) => recommendationId === savedSelection.recommendationId)?.career
    : null;
  const primaryCareer = selectedRecord || savedSelection || recommendations[0]?.career || null;
  if (!primaryCareer) {
    return { career: null, skills: [], completedSkills: [], source: '' };
  }

  const role = getCareerRole(primaryCareer.careerId || primaryCareer.careerPath);
  const pathway = role ? getCareerPathway(role.id, primaryCareer.pathwayId) : null;
  const catalogPlan = role && pathway
    ? buildCareerLearningPlan(role.id, pathway.id, profile || {})
    : null;
  const savedPlan = Array.isArray(primaryCareer.skillLearningPlan)
    ? [...primaryCareer.skillLearningPlan].sort((first, second) => first.sequenceOrder - second.sequenceOrder)
    : [];
  const plan = savedPlan.length
    ? savedPlan
    : (catalogPlan?.steps || (Array.isArray(primaryCareer.missingSkills)
      ? primaryCareer.missingSkills.map((skill, index) => ({ skill, sequenceOrder: index + 1 }))
      : []));
  const seen = new Set();
  const skills = plan.filter((step) => {
    if (typeof step?.skill !== 'string' || !step.skill.trim()) return false;
    const key = skillKey(step.skill);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const careerPath = typeof primaryCareer.careerPath === 'string'
    ? primaryCareer.careerPath.trim()
    : role?.title || '';
  const completed = new Set(progressSnapshots.docs
    .map((snapshot) => snapshot.data())
    .filter((record) => (
      record.completed === true
      && typeof record.skill === 'string'
      && typeof record.careerPath === 'string'
      && record.careerPath.trim().toLocaleLowerCase('en-US') === careerPath.toLocaleLowerCase('en-US')
    ))
    .map((record) => skillKey(record.skill)));

  return {
    career: { ...primaryCareer, careerPath: careerPath || role?.title || '' },
    skills,
    completedSkills: skills.filter((step) => completed.has(skillKey(step.skill))),
    source: savedSelection ? 'Selected from your profile' : 'From saved career recommendations',
  };
}

function LearningDashboard({
  user,
  username,
  onSkillGapAnalysis,
  onOpenCareerDashboard,
  onOpenProfile,
}) {
  const motionRootRef = usePageReveal('.dashboard-page');
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const uid = user?.uid;

    async function loadDashboard() {
      setLoading(true);
      setError('');
      setDashboardData(null);
      if (!canUseProfile(user) || auth?.currentUser?.uid !== uid) {
        setLoading(false);
        setError('Sign in with a verified account to load your learning dashboard.');
        return;
      }
      if (!firestore) {
        setLoading(false);
        setError('Firebase is not configured, so saved learning progress is unavailable.');
        return;
      }

      try {
        const [profileSnapshot, recommendationsSnapshot, progressSnapshot] = await Promise.all([
          getDoc(doc(firestore, 'users', uid, 'profile', 'profile')),
          getDocs(query(
            collection(firestore, 'users', uid, 'careerRecommendations'),
            orderBy('generatedAt', 'desc'),
            limit(20),
          )),
          getDocs(collection(firestore, 'users', uid, 'skillProgress')),
        ]);
        if (cancelled || auth?.currentUser?.uid !== uid) return;
        const profile = profileSnapshot.exists() ? profileSnapshot.data() : {};
        const pathway = getPathwayData(profile, recommendationsSnapshot, progressSnapshot);
        setDashboardData({
          ...pathway,
          learningProgress: calculateLearningProgress(pathway.skills, pathway.completedSkills.map((step) => step.skill)),
          nextSkills: getRemainingLearningSkills(pathway.skills, pathway.completedSkills.map((step) => step.skill)).slice(0, 3),
        });
      } catch {
        if (!cancelled) setError('Your learning dashboard could not be loaded. Check your connection and try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadDashboard();
    return () => { cancelled = true; };
  }, [user?.uid, loadAttempt]);

  const studentName = typeof username === 'string' ? username.trim() : '';

  if (loading) {
    return <section className="dashboard-page dashboard-state" role="status"><span className="recommendation-spinner" aria-hidden="true" /><p>Loading your learning dashboard...</p></section>;
  }

  if (error || !dashboardData) {
    return (
      <section className="dashboard-page dashboard-state" role="alert">
        <p>{error || 'Your learning dashboard is not available right now.'}</p>
        {canUseProfile(user) && firestore && <button className="button button-secondary" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again</button>}
      </section>
    );
  }

  const { career, skills, completedSkills, learningProgress, nextSkills } = dashboardData;
  const firstNextSkill = nextSkills[0]?.skill || '';

  return (
    <section ref={motionRootRef} className="dashboard-page workspace-dashboard learning-dashboard" aria-labelledby="learning-dashboard-title">
      <WorkspaceHero
        kind="learning"
        label="Learning"
        title={studentName ? `Welcome back, ${studentName}.` : 'Learn with focus,'}
        highlight="grow your career"
        description="Build role-relevant skills using your saved career pathway and learning progress."
        art="graduation"
        headingId="learning-dashboard-title"
      >
        <div className="workspace-learning-strip">
          <div className="workspace-learning-progress">
            <WorkspaceProgressRing value={learningProgress?.percent ?? null} label="Learning progress" emptyLabel={career ? 'no saved progress' : 'no pathway selected'} />
            <div>
              <strong>{career ? career.careerPath : 'Learning progress'}</strong>
              <small>{career ? `${completedSkills.length} of ${skills.length} pathway skills marked complete` : 'Choose a career pathway to see personalized progress'}</small>
            </div>
          </div>
          <div className="workspace-learning-focus">
            <strong>{firstNextSkill ? 'Recommended next activity' : 'Personalized learning'}</strong>
            <div className="workspace-focus-tags">
              <span>{firstNextSkill || (career ? 'No remaining skills in this pathway' : 'No pathway selected')}</span>
            </div>
          </div>
          <button className="workspace-pill-action workspace-learning-action" type="button" onClick={career ? onSkillGapAnalysis : onOpenProfile}>
            <AppIcon name={career ? 'book' : 'user'} size={14} /> {career ? 'Review learning resources' : 'Set up your profile'} <AppIcon name="arrow" size={13} />
          </button>
        </div>
        <div className="workspace-feature-heading">
          <div><span className="workspace-heading-marker" /><h3>Learning tools</h3></div>
          <button className="workspace-view-all" type="button" onClick={onOpenCareerDashboard}>Career Dashboard <AppIcon name="arrow" size={13} /></button>
        </div>
        <div className="workspace-feature-grid workspace-feature-grid--learning">
          <WorkspaceFeatureCard icon="dashboard" title="Learning Dashboard" description="Review your saved pathway and learning progress." tone="violet" current />
          <WorkspaceFeatureCard icon="target" title="Skill Gap & Learning Resources" description="Review role requirements and saved learning resources." tone="violet" actionLabel="Review skills" onClick={onSkillGapAnalysis} />
        </div>
      </WorkspaceHero>

      <div className="dashboard-columns learning-dashboard-columns">
        <section className="dashboard-section" aria-labelledby="learning-dashboard-skills-title">
          <div className="dashboard-section-heading">
            <div><p className="eyebrow">Based on saved progress</p><h2 id="learning-dashboard-skills-title">Skills currently being developed</h2></div>
          </div>
          {!career ? (
            <p className="dashboard-empty">Select or save a career pathway to see skills from its learning plan.</p>
          ) : skills.length === 0 ? (
            <p className="dashboard-empty">This saved pathway does not currently include a learning plan.</p>
          ) : nextSkills.length === 0 ? (
            <p className="dashboard-empty">All skills in this pathway are marked complete.</p>
          ) : (
            <ul className="learning-dashboard-skill-list">
              {nextSkills.slice(0, 5).map((step) => (
                <li key={step.skill}><span>{step.skill}</span><small>In your pathway</small></li>
              ))}
            </ul>
          )}
        </section>

        <section className="dashboard-section" aria-labelledby="learning-dashboard-next-title">
          <div className="dashboard-section-heading">
            <div><p className="eyebrow">Recommended next</p><h2 id="learning-dashboard-next-title">Next learning activity</h2></div>
          </div>
          {career && firstNextSkill ? (
            <>
              <p className="learning-dashboard-next-skill">{firstNextSkill}</p>
              <p className="learning-dashboard-muted">Continue with the next skill in your saved pathway. Your progress is updated only when you save it in the learning feature.</p>
              <button className="text-action" type="button" onClick={onSkillGapAnalysis}>Browse learning resources <span aria-hidden="true">↗</span></button>
            </>
          ) : (
            <p className="dashboard-empty">{career ? 'All skills in this pathway are marked complete.' : 'Choose a pathway to get a relevant learning recommendation.'}</p>
          )}
        </section>

        <section className="dashboard-section" aria-labelledby="learning-dashboard-resources-title">
          <div className="dashboard-section-heading">
            <div><p className="eyebrow">Curated resources</p><h2 id="learning-dashboard-resources-title">Suggested learning resources</h2></div>
          </div>
          <p className="dashboard-empty">Explore curated learning materials through Skill Gap &amp; Learning Resources.</p>
          <button className="text-action" type="button" onClick={onSkillGapAnalysis}>Browse learning resources <span aria-hidden="true">↗</span></button>
        </section>
      </div>
    </section>
  );
}

export default LearningDashboard;
