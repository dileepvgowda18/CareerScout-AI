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
import { calculateProfileCompletion } from './dashboardUtils.js';
import { sortApplications } from './jobApplicationUtils.js';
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

function getRoadmapSkills(career) {
  const plan = Array.isArray(career?.skillLearningPlan) && career.skillLearningPlan.length
    ? [...career.skillLearningPlan].sort((first, second) => first.sequenceOrder - second.sequenceOrder)
    : (Array.isArray(career?.missingSkills) ? career.missingSkills : []).map((skill, index) => ({ skill, sequenceOrder: index + 1 }));
  const seen = new Set();
  return plan.filter((item) => {
    if (typeof item?.skill !== 'string' || !item.skill.trim()) return false;
    const key = item.skill.trim().toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function toDate(timestamp) {
  if (!timestamp || typeof timestamp.toDate !== 'function') return null;
  const date = timestamp.toDate();
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(date) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

function StudentDashboard({ user, username, onOpenProfile, onOpenResume, onOpenSettings, onOpenRecommendations, onOpenJobTracker, onOpenJobDiscovery, onOpenJobMatch }) {
  const motionRootRef = usePageReveal('.dashboard-page');
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const uid = user?.uid;

    async function loadDashboard() {
      setDashboardData(null);
      setError('');
      if (!canUseProfile(user) || auth?.currentUser?.uid !== uid || !firestore) {
        setLoading(false);
        setError('Sign in with a verified account to load your dashboard.');
        return;
      }

      setLoading(true);
      try {
        const [profileSnapshot, recommendationsSnapshot, progressSnapshot, historySnapshot, applicationsSnapshot] = await Promise.all([
          getDoc(doc(firestore, 'users', uid, 'profile', 'profile')),
          getDocs(query(
            collection(firestore, 'users', uid, 'careerRecommendations'),
            orderBy('generatedAt', 'desc'),
          )),
          getDocs(collection(firestore, 'users', uid, 'skillProgress')),
          getDocs(query(
            collection(firestore, 'users', uid, 'profileHistory'),
            orderBy('savedAt', 'desc'),
            limit(5),
          )),
          getDocs(query(
            collection(firestore, 'users', uid, 'jobApplications'),
            orderBy('dateSaved', 'desc'),
            limit(5),
          )),
        ]);
        if (cancelled || auth?.currentUser?.uid !== uid) return;

        const profile = profileSnapshot.exists() ? profileSnapshot.data() : null;
        const recommendations = recommendationsSnapshot.docs.flatMap((snapshot) => {
          const saved = snapshot.data();
          return (Array.isArray(saved.careerRecommendations) ? saved.careerRecommendations : [])
            .map((career) => ({ career, generatedAt: saved.generatedAt }));
        });
        const seenCareerPaths = new Set();
        const uniqueRecommendations = recommendations.filter(({ career }) => {
          if (typeof career?.careerPath !== 'string' || !career.careerPath.trim()) return false;
          const key = career.careerPath.trim().toLocaleLowerCase();
          if (seenCareerPaths.has(key)) return false;
          seenCareerPaths.add(key);
          return true;
        });
        const latestSavedCareers = Array.isArray(recommendationsSnapshot.docs[0]?.data()?.careerRecommendations)
          ? recommendationsSnapshot.docs[0].data().careerRecommendations.filter((career) => career?.careerPath)
          : [];
        const selection = profile?.selectedCareerPathway;
        const selectedRecord = selection?.recommendationId
          ? recommendationsSnapshot.docs.find((snapshot) => snapshot.id === selection.recommendationId)?.data()
          : null;
        const selectedCareer = selectedRecord?.careerRecommendations?.find((career) => (
          career.careerPath === selection?.careerPath && career.pathwayId === selection?.pathwayId
        )) || (selection?.careerPath ? selection : null);
        const primaryCareer = selectedCareer || null;
        const roadmapSkills = getRoadmapSkills(primaryCareer);
        const progress = progressSnapshot.docs
          .map((snapshot) => snapshot.data())
          .filter((entry) => entry.completed === true);
        const completedSkillKeys = new Set(progress
          .filter((entry) => entry.careerPath === primaryCareer?.careerPath && typeof entry.skill === 'string')
          .map((entry) => entry.skill.trim().toLocaleLowerCase()));
        const completedSkills = roadmapSkills.filter((item) => completedSkillKeys.has(item.skill.trim().toLocaleLowerCase()));
        const profileHistory = historySnapshot.docs
          .map((snapshot) => ({ date: toDate(snapshot.data().savedAt), kind: 'profile' }))
          .filter((activity) => activity.date);
        const skillHistory = progress
          .filter((entry) => typeof entry.skill === 'string' && entry.careerPath)
          .map((entry) => ({
            date: toDate(entry.completedAt),
            kind: 'skill',
            skill: entry.skill,
            careerPath: entry.careerPath,
          }))
          .filter((activity) => activity.date);
        const recentApplications = sortApplications(
          applicationsSnapshot.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
        ).slice(0, 5);

        setDashboardData({
          profile,
          recommendations: uniqueRecommendations,
          latestSavedCareers,
          primaryCareer,
          roadmapSkills,
          completedSkills,
          recentApplications,
          activities: [...profileHistory, ...skillHistory]
            .sort((first, second) => second.date - first.date)
            .slice(0, 5),
        });
      } catch {
        if (!cancelled) setError('Your dashboard data could not be loaded. Check your connection and try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadDashboard();
    return () => { cancelled = true; };
  }, [user?.uid, loadAttempt]);

  if (loading) {
    return <section className="dashboard-page dashboard-state" role="status"><span className="recommendation-spinner" aria-hidden="true" /><p>Loading your dashboard...</p></section>;
  }

  if (error || !dashboardData) {
    return (
      <section className="dashboard-page dashboard-state" role="alert">
        <p>{error || 'Your dashboard is not available right now.'}</p>
        {canUseProfile(user) && firestore && <button className="button button-secondary" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Try again</button>}
      </section>
    );
  }

  const { profile, recommendations, latestSavedCareers, primaryCareer, activities } = dashboardData;
  const studentName = typeof username === 'string' ? username.trim() : '';
  const profileCompletion = calculateProfileCompletion(profile);
  const featuredCareer = primaryCareer || latestSavedCareers[0] || null;
  const visibleActivities = activities.filter((activity) => activity.kind === 'profile');

  return (
    <section ref={motionRootRef} className="dashboard-page workspace-dashboard career-dashboard" aria-labelledby="dashboard-title">
      <WorkspaceHero
        kind="career"
        label="Career & Job"
        title={studentName ? `Welcome back, ${studentName}.` : 'Build your career,'}
        highlight={studentName ? 'keep moving forward' : 'reach your goals'}
        description="Your profile, career pathways, job search, and application activity in one place."
        art="rocket"
        headingId="dashboard-title"
      >
        <div className="workspace-overview-strip">
          <article className="workspace-profile-progress">
            <WorkspaceProgressRing value={profileCompletion?.percent ?? null} label="Profile completion" emptyLabel="not started" />
            <div className="workspace-profile-progress-copy">
              <strong>Profile completion</strong>
              <small>{profileCompletion ? `${profileCompletion.completedFields} of ${profileCompletion.totalFields} sections complete` : 'Add details to get started'}</small>
              <button className="workspace-pill-action" type="button" onClick={onOpenProfile}>
                <AppIcon name="user" size={13} /> {profile ? 'Update profile' : 'Create profile'}
              </button>
            </div>
          </article>

          <article className="workspace-journey-card" aria-label="Career development overview">
            <strong>Your career journey</strong>
            <ol>
              <li className={profileCompletion?.percent === 100 ? 'is-complete' : ''}><span>1</span><small>Profile</small></li>
              <li className={featuredCareer ? 'is-complete' : ''}><span>2</span><small>Choose a path</small></li>
              <li className={dashboardData.recentApplications.length ? 'is-complete' : ''}><span>3</span><small>Explore roles</small></li>
            </ol>
          </article>

          <article className="workspace-recommended-card">
            <span className="workspace-recommended-kicker"><AppIcon name="sparkles" size={13} /> Recommended pathway</span>
            <strong>{featuredCareer?.careerPath || 'Discover career paths'}</strong>
            <small>{featuredCareer?.pathwayName || (featuredCareer ? 'From your saved career recommendations' : 'Start with career recommendations')}</small>
            <button className="workspace-pill-action" type="button" onClick={onOpenRecommendations}>
              {primaryCareer ? 'View recommendations' : 'Explore careers'} <AppIcon name="arrow" size={13} />
            </button>
          </article>
        </div>
        <div className="workspace-feature-heading">
          <div><span className="workspace-heading-marker" /><h3>Career tools</h3></div>
          <button className="workspace-view-all" type="button" onClick={onOpenProfile}>Start with your profile <AppIcon name="arrow" size={13} /></button>
        </div>
        <div className="workspace-feature-grid workspace-feature-grid--career">
          <WorkspaceFeatureCard icon="user" title="Student Profile" description="Keep your goals, skills, and experience current." tone="violet" actionLabel="View profile" onClick={onOpenProfile} />
          <WorkspaceFeatureCard icon="target" title="Career Recommendations" description="Explore pathways connected to your saved profile." tone="pink" actionLabel="Explore careers" onClick={onOpenRecommendations} />
          <WorkspaceFeatureCard icon="search" title="Job Discovery" description="Browse available roles and opportunities." tone="cyan" actionLabel="Discover jobs" onClick={onOpenJobDiscovery} />
          <WorkspaceFeatureCard icon="chart" title="AI Job Match Analyzer" description="Compare a role with your skills and background." tone="blue" actionLabel="Analyze a role" onClick={onOpenJobMatch} />
          <WorkspaceFeatureCard icon="checklist" title="Job Application Tracker" description="Manage applications and follow-ups." tone="green" actionLabel="Open tracker" onClick={onOpenJobTracker} />
          <WorkspaceFeatureCard icon="file" title="Resume Builder" description="Prepare and refine your resume draft." tone="amber" actionLabel="Build resume" onClick={onOpenResume} />
        </div>
      </WorkspaceHero>

      <div className="dashboard-columns">
        <section className="dashboard-section dashboard-recommendations" aria-labelledby="dashboard-recommendations-title">
          <div className="dashboard-section-heading"><div><p className="eyebrow">Saved for you</p><h2 id="dashboard-recommendations-title">Career recommendations</h2></div><button className="text-action" type="button" onClick={onOpenRecommendations}>View all <span aria-hidden="true">↗</span></button></div>
          {latestSavedCareers.length ? (
            <>
              {latestSavedCareers.slice(0, 3).map((career) => (
                <article className="dashboard-career" key={career.careerPath}>
                  <div className="dashboard-career-heading"><h3>{career.careerPath}</h3><span>{Number.isInteger(career.compatibilityScore) ? `${career.compatibilityScore}% fit` : 'Fit unavailable'}</span></div>
                  {career.whyItSuits && <p>{career.whyItSuits}</p>}
                  {Array.isArray(career.relevantSkills) && career.relevantSkills.length > 0 && <ul className="recommendation-tags">{career.relevantSkills.slice(0, 4).map((skill) => <li key={skill}>{skill}</li>)}</ul>}
                </article>
              ))}
              <p className="dashboard-disclaimer">Fit scores are estimates based on your saved profile, not predictions of hiring outcomes or hiring probabilities.</p>
            </>
          ) : <p className="dashboard-empty">Your saved career paths will appear here after you generate recommendations.</p>}
        </section>
      </div>

      <section className="dashboard-section dashboard-activity" aria-labelledby="dashboard-activity-title">
        <div className="dashboard-section-heading"><div><p className="eyebrow">A record of real progress</p><h2 id="dashboard-activity-title">Recent activity</h2></div></div>
        {visibleActivities.length ? (
          <ol className="dashboard-activity-list">
            {visibleActivities.map((activity, index) => (
              <li key={`${activity.kind}-${activity.date.toISOString()}-${index}`}>
                <span className="dashboard-activity-mark" aria-hidden="true">{activity.kind === 'skill' ? '✓' : '↻'}</span>
                <div><strong>{activity.kind === 'skill' ? `Completed ${activity.skill}` : 'Profile updated'}</strong>{activity.kind === 'skill' && <span>{activity.careerPath}</span>}</div>
                <time dateTime={activity.date.toISOString()}>{formatDate(activity.date)}</time>
              </li>
            ))}
          </ol>
        ) : <p className="dashboard-empty">No profile updates have been saved yet.</p>}
      </section>

      <section className="dashboard-section dashboard-activity" aria-labelledby="dashboard-applications-title">
        <div className="dashboard-section-heading">
          <div><p className="eyebrow">Saved application records</p><h2 id="dashboard-applications-title">Recent job applications</h2></div>
          <button className="text-action" type="button" onClick={onOpenJobTracker}>Open tracker <span aria-hidden="true">↗</span></button>
        </div>
        {dashboardData.recentApplications.length ? (
          <ol className="dashboard-activity-list">
            {dashboardData.recentApplications.map((application) => (
              <li key={application.id}>
                <span className="dashboard-activity-mark" aria-hidden="true">↗</span>
                <div><strong>{application.jobTitle}</strong><span>{application.companyName}</span></div>
                <span className="dashboard-application-status">{application.status}</span>
              </li>
            ))}
          </ol>
        ) : <p className="dashboard-empty">No job applications have been saved in your tracker yet.</p>}
      </section>

      <div className="dashboard-columns">
        <section className="dashboard-section" aria-labelledby="dashboard-resume-status-title">
          <div className="dashboard-section-heading">
            <div><p className="eyebrow">Career materials</p><h2 id="dashboard-resume-status-title">Resume status</h2></div>
          </div>
          <p className="dashboard-empty">Resume Builder is available. Its current edits are an in-page draft and are not saved as a persistent resume.</p>
          <button className="text-action" type="button" onClick={onOpenResume}>Open Resume Builder <span aria-hidden="true">↗</span></button>
        </section>

        <section className="dashboard-section" aria-labelledby="dashboard-next-actions-title">
          <div className="dashboard-section-heading">
            <div><p className="eyebrow">Based on your saved information</p><h2 id="dashboard-next-actions-title">Recommended next career actions</h2></div>
          </div>
          <div className="dashboard-mini-grid">
            <button type="button" className="dashboard-mini-card" onClick={onOpenProfile}>
              <span className="mini-card-kicker">Student Profile</span>
              <strong>{profileCompletion?.percent === 100 ? 'Review your profile' : 'Complete your profile'}</strong>
              <small>{profileCompletion ? `${profileCompletion.completedFields} of ${profileCompletion.totalFields} profile sections are filled.` : 'Add your profile details to personalize career recommendations.'}</small>
            </button>
            <button type="button" className="dashboard-mini-card" onClick={recommendations.length ? onOpenJobDiscovery : onOpenRecommendations}>
              <span className="mini-card-kicker">{recommendations.length ? 'Job Discovery' : 'Career Recommendations'}</span>
              <strong>{recommendations.length ? 'Explore opportunities' : 'Find career pathways'}</strong>
              <small>{recommendations.length ? 'Browse current roles and compare them with your direction.' : 'Generate career recommendations from your saved profile.'}</small>
            </button>
            <button type="button" className="dashboard-mini-card" onClick={onOpenJobMatch}>
              <span className="mini-card-kicker">AI Job Match Analyzer</span>
              <strong>Analyze a job match</strong>
              <small>Compare role requirements with your saved skills and experience.</small>
            </button>
          </div>
        </section>
      </div>
    </section>
  );
}

export default StudentDashboard;