import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc } from 'firebase/firestore';
import AppIcon from './AppIcon.jsx';
import FeaturePageIntro from './FeaturePageIntro.jsx';
import { auth } from './firebase.js';
import { firestore } from './firebaseData.js';
import {
  buildCareerRoadmap,
  getCareerRoadmapProgress,
  getCareerRoadmapProgressDocumentId,
} from './careerRoadmapUtils.js';
import './CareerRoadmap.css';

function isVerifiedAccount(user) {
  return Boolean(user?.uid && (
    user.emailVerified
    || user.providerData?.some((provider) => provider.providerId === 'google.com')
  ));
}

function getTaskIds(stages) {
  return stages.flatMap((stage) => stage.tasks.map((task) => task.id));
}

function getFirestoreErrorDetails(error) {
  const code = typeof error?.code === 'string' ? error.code : 'unknown';
  const message = typeof error?.message === 'string' && error.message.trim()
    ? error.message
    : 'No additional error details were returned.';
  return `${code}: ${message}`;
}

function CareerRoadmap({
  user,
  onOpenProfile,
  onOpenRecommendations,
  onOpenLearning,
  onOpenResume,
  onOpenJobDiscovery,
  onOpenJobTracker,
}) {
  const [profile, setProfile] = useState(null);
  const [recommendations, setRecommendations] = useState([]);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [completedTaskIds, setCompletedTaskIds] = useState(() => new Set());
  const [progressLoadedFor, setProgressLoadedFor] = useState('');
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState('');
  const [progressAttempt, setProgressAttempt] = useState(0);
  const [savingTaskId, setSavingTaskId] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function loadCareerContext() {
      setProfile(null);
      setRecommendations([]);
      setProfileError('');
      setProfileLoading(true);

      if (!isVerifiedAccount(user) || auth?.currentUser?.uid !== user.uid || !firestore) {
        setProfileLoading(false);
        setProfileError('Sign in with a verified account to load your career roadmap.');
        return;
      }

      try {
        const profileReference = doc(firestore, 'users', user.uid, 'profile', 'profile');
        const recommendationsReference = query(
          collection(firestore, 'users', user.uid, 'careerRecommendations'),
          orderBy('generatedAt', 'desc'),
          limit(20),
        );
        const [profileSnapshot, recommendationsSnapshot] = await Promise.all([
          getDoc(profileReference),
          getDocs(recommendationsReference),
        ]);
        if (cancelled || auth?.currentUser?.uid !== user.uid) return;

        setProfile(profileSnapshot.exists() ? profileSnapshot.data() : {});
        setRecommendations(recommendationsSnapshot.docs.map((snapshot) => snapshot.data()));
      } catch {
        if (!cancelled) {
          setProfileError('Your profile and saved career recommendations could not be loaded. Check your connection and try again.');
        }
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    }

    loadCareerContext();
    return () => {
      cancelled = true;
    };
  }, [user, loadAttempt]);

  const roadmap = useMemo(
    () => (profile ? buildCareerRoadmap(profile, recommendations) : null),
    [profile, recommendations],
  );
  const progressDocumentId = roadmap
    ? getCareerRoadmapProgressDocumentId(roadmap.careerId, roadmap.pathwayId)
    : '';

  useEffect(() => {
    let cancelled = false;
    setCompletedTaskIds(new Set());
    setProgressLoadedFor('');
    setProgressError('');

    if (!roadmap || !progressDocumentId) {
      setProgressLoading(false);
      return undefined;
    }

    async function loadProgress() {
      if (!isVerifiedAccount(user) || auth?.currentUser?.uid !== user.uid || !firestore) {
        setProgressLoading(false);
        setProgressError('Your authenticated account is required to load roadmap progress.');
        return;
      }

      setProgressLoading(true);
      const progressReference = doc(
        firestore,
        'users',
        user.uid,
        'careerRoadmapProgress',
        progressDocumentId,
      );
      try {
        const snapshot = await getDoc(progressReference);
        if (cancelled || auth?.currentUser?.uid !== user.uid) return;
        const validTaskIds = new Set(getTaskIds(roadmap.stages));
        const savedIds = snapshot.exists() && Array.isArray(snapshot.data().completedTaskIds)
          ? snapshot.data().completedTaskIds.filter((taskId) => validTaskIds.has(taskId))
          : [];
        setCompletedTaskIds(new Set(savedIds));
        setProgressLoadedFor(roadmap.id);
      } catch (error) {
        if (!cancelled) {
          setProgressError(`Your saved roadmap progress could not be loaded. Retry before changing tasks so saved progress is not overwritten. (${getFirestoreErrorDetails(error)})`);
        }
      } finally {
        if (!cancelled) setProgressLoading(false);
      }
    }

    loadProgress();
    return () => {
      cancelled = true;
    };
  }, [user, roadmap, progressDocumentId, progressAttempt]);

  const progress = useMemo(
    () => getCareerRoadmapProgress(roadmap?.stages || [], completedTaskIds),
    [roadmap, completedTaskIds],
  );
  const progressIsReady = Boolean(roadmap && progressLoadedFor === roadmap.id && !progressLoading);
  const progressSummary = progressIsReady
    ? `${progress.completed} of ${progress.total} tasks complete · ${progress.remaining} remaining`
    : progressLoading
      ? 'Loading saved task progress...'
      : 'Saved task counts are unavailable until progress loads.';

  async function toggleTask(taskId) {
    if (!progressIsReady || savingTaskId || !user?.uid || auth?.currentUser?.uid !== user.uid || !firestore) {
      return;
    }

    const nextCompleted = new Set(completedTaskIds);
    if (nextCompleted.has(taskId)) nextCompleted.delete(taskId);
    else nextCompleted.add(taskId);

    setSavingTaskId(taskId);
    setProgressError('');
    try {
      const progressReference = doc(
        firestore,
        'users',
        user.uid,
        'careerRoadmapProgress',
        progressDocumentId,
      );
      await setDoc(progressReference, {
        completedTaskIds: [...nextCompleted].sort(),
        updatedAt: serverTimestamp(),
      });
      if (auth?.currentUser?.uid === user.uid) setCompletedTaskIds(nextCompleted);
    } catch (error) {
      setProgressError(`Your task update could not be saved. Check your connection and try again. (${getFirestoreErrorDetails(error)})`);
    } finally {
      setSavingTaskId('');
    }
  }

  const navigationActions = [
    { label: 'Update profile', action: onOpenProfile },
    { label: 'Career recommendations', action: onOpenRecommendations },
    { label: 'Skill Gap learning', action: onOpenLearning },
    { label: 'Resume Builder', action: onOpenResume },
    { label: 'Find jobs', action: onOpenJobDiscovery },
    { label: 'Track applications', action: onOpenJobTracker },
  ].filter((item) => typeof item.action === 'function');

  if (profileLoading) {
    return (
      <main className="feature-page career-roadmap-page">
        <FeaturePageIntro icon="map" tone="violet">
          <p className="eyebrow">Career planning</p>
          <h1>Your Career Roadmap</h1>
          <p>Loading your profile and saved career direction...</p>
        </FeaturePageIntro>
        <div className="career-roadmap-state" role="status">
          <span className="recommendation-spinner" aria-hidden="true" />
          <p>Building a roadmap from your profile and saved career data.</p>
        </div>
      </main>
    );
  }

  if (profileError) {
    return (
      <main className="feature-page career-roadmap-page">
        <FeaturePageIntro icon="map" tone="violet">
          <p className="eyebrow">Career planning</p>
          <h1>Your Career Roadmap</h1>
          <p>Your roadmap uses your saved profile and career choices.</p>
        </FeaturePageIntro>
        <div className="career-roadmap-state career-roadmap-state--error" role="alert">
          <p>{profileError}</p>
          <button className="button button-secondary" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
            Retry
          </button>
        </div>
      </main>
    );
  }

  if (!roadmap) {
    return (
      <main className="feature-page career-roadmap-page">
        <FeaturePageIntro icon="map" tone="violet">
          <p className="eyebrow">Career planning</p>
          <h1>Your Career Roadmap</h1>
          <p>Choose a career direction to build a personalized, actionable plan.</p>
        </FeaturePageIntro>
        <section className="career-roadmap-state career-roadmap-state--empty" aria-labelledby="career-roadmap-empty-title">
          <span className="career-roadmap-state__icon" aria-hidden="true"><AppIcon name="target" size={24} /></span>
          <div>
            <h2 id="career-roadmap-empty-title">Start with a career direction</h2>
            <p>Select a pathway in Career Recommendations or add your career goal to your Student Profile. Your roadmap will use that saved choice and your existing skills.</p>
            <div className="career-roadmap-actions">
              {navigationActions.slice(0, 2).map((item) => (
                <button className="button button-secondary" type="button" key={item.label} onClick={item.action}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="feature-page career-roadmap-page">
      <FeaturePageIntro
        icon="map"
        tone="violet"
        aside={<span className="career-roadmap-source"><AppIcon name="sparkles" size={14} /> Career-catalog plan</span>}
      >
        <p className="eyebrow">Personalized career planning</p>
        <h1>Your Career Roadmap</h1>
        <p>A practical, rule-based learning plan built from your saved {roadmap.careerPath} pathway, profile skills, and curated learning resources.</p>
      </FeaturePageIntro>

      <section className="career-roadmap-context" aria-labelledby="career-roadmap-context-title">
        <div className="career-roadmap-context__main">
          <div className="career-roadmap-context__heading">
            <span className="career-roadmap-context__icon" aria-hidden="true"><AppIcon name="target" size={20} /></span>
            <div>
              <p className="eyebrow">Your selected direction</p>
              <h2 id="career-roadmap-context-title">{roadmap.careerPath}</h2>
              <p>{roadmap.pathwayName} <span aria-hidden="true">·</span> {roadmap.careerDomain}</p>
            </div>
          </div>
          <p className="career-roadmap-context__focus">{roadmap.pathwayFocus}</p>
          <span className="career-roadmap-source-note">{roadmap.source}</span>
        </div>
        <div className="career-roadmap-context__details">
          <article>
            <span>Education</span>
            <strong>{roadmap.personalization.education}</strong>
          </article>
          <article>
            <span>Experience level</span>
            <strong>{roadmap.personalization.experienceLevel}</strong>
          </article>
          <article>
            <span>Career interests</span>
            <strong>{roadmap.personalization.interests.length ? roadmap.personalization.interests.join(', ') : 'Not added to your profile yet'}</strong>
          </article>
          <div className="career-roadmap-profile-skills">
            <span>Skills in your profile</span>
            {roadmap.personalization.skills.length ? (
              <ul className="career-roadmap-skill-tags">
                {roadmap.personalization.skills.map((skill) => <li key={skill}>{skill}</li>)}
              </ul>
            ) : <p>No skills added yet. Your roadmap can still be completed and will update when you add profile details.</p>}
          </div>
        </div>
      </section>

      <section className="career-roadmap-overview" aria-label="Roadmap progress">
        <div className="career-roadmap-overview__copy">
          <div>
            <p className="eyebrow">Your progress</p>
            <h2>{progressIsReady ? `${progress.percent}%` : '—'} <span>{progressIsReady ? 'complete' : 'unavailable'}</span></h2>
          </div>
          <p>{progressSummary}</p>
        </div>
        <div
          className="career-roadmap-progress-track"
          role="progressbar"
          aria-label="Overall career roadmap completion"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressIsReady ? progress.percent : undefined}
        >
          {progressIsReady && <span style={{ width: `${progress.percent}%` }} />}
        </div>
        <p className="career-roadmap-progress-note" role="status">
          {progressLoading
            ? 'Loading your saved task progress...'
            : progressError && !progressIsReady
              ? 'Progress is read-only until saved tasks load.'
              : progressError
                ? 'The latest task update could not be saved. You can try it again.'
                : 'Task completion is saved to your account as you go.'}
        </p>
      </section>

      {progressError && (
        <div className="career-roadmap-inline-error" role="alert">
          <p>{progressError}</p>
          {!progressIsReady && (
            <button className="button button-secondary" type="button" onClick={() => setProgressAttempt((attempt) => attempt + 1)}>
              Retry loading progress
            </button>
          )}
        </div>
      )}

      <section className="career-roadmap-stages" aria-label="Career roadmap stages">
        {roadmap.stages.map((stage, index) => {
          const stageProgress = progress.stages[index];
          return (
            <article className={`career-roadmap-stage career-roadmap-stage--${stage.id}`} key={stage.id}>
              <header className="career-roadmap-stage__header">
                <span className="career-roadmap-stage__number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <div className="career-roadmap-stage__title">
                  <p className="eyebrow">
                    {!progressIsReady
                      ? progressLoading ? 'Loading saved progress' : 'Progress unavailable'
                      : stage.isSuggestedStart && stageProgress.completed === 0
                        ? 'Suggested starting point'
                        : stageProgress.status}
                  </p>
                  <h2>{stage.title}</h2>
                  <p>{stage.description}</p>
                </div>
                <div className="career-roadmap-stage__progress">
                  <strong>{progressIsReady ? `${stageProgress.percent}%` : '—'}</strong>
                  <span>{progressIsReady ? `${stageProgress.completed}/${stageProgress.total} tasks` : 'Saved count unavailable'}</span>
                  <div
                    className="career-roadmap-stage__track"
                    role="progressbar"
                    aria-label={`${stage.title} stage completion`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progressIsReady ? stageProgress.percent : undefined}
                  >
                    {progressIsReady && <span style={{ width: `${stageProgress.percent}%` }} />}
                  </div>
                </div>
              </header>

              <div className="career-roadmap-stage__content">
                <section className="career-roadmap-stage__section">
                  <h3>Skills to develop</h3>
                  {stage.skills.length ? (
                    <ul className="career-roadmap-skill-list">
                      {stage.skills.map((skill) => (
                        <li key={skill.name}>
                          <span>{skill.name}</span>
                          <small>{skill.hasProfileEvidence ? `Already in your profile: ${skill.evidence.join(', ')}` : 'Not yet listed in your profile'}</small>
                        </li>
                      ))}
                    </ul>
                  ) : <p>Continue building the skills recorded in the previous stages.</p>}
                </section>

                <section className="career-roadmap-stage__section">
                  <h3>Topics to study</h3>
                  <ul className="career-roadmap-topic-list">
                    {stage.topics.map((topic, topicIndex) => (
                      <li key={`${topic.name}-${topicIndex}`}>
                        <strong>{topic.name}</strong>
                        <p>{topic.description}</p>
                        {topic.prerequisites.length > 0 && <small>Prerequisites: {topic.prerequisites.join(', ')}</small>}
                      </li>
                    ))}
                  </ul>
                </section>

                <section className="career-roadmap-stage__section">
                  <h3>Practical projects</h3>
                  <ul className="career-roadmap-project-list">
                    {stage.projects.map((project) => <li key={project}>{project}</li>)}
                  </ul>
                </section>

                <section className="career-roadmap-stage__section">
                  <h3>Recommended resources</h3>
                  {stage.resources.length ? (
                    <ul className="career-roadmap-resource-list">
                      {stage.resources.map((resource) => (
                        <li key={resource.id}>
                          <a href={resource.url} target="_blank" rel="noreferrer">
                            <span>{resource.title}</span>
                            <AppIcon name="arrow" size={15} />
                          </a>
                          <small>{[resource.provider, resource.resourceType?.replaceAll('-', ' '), resource.level, resource.costStatus].filter(Boolean).join(' · ')}</small>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No curated resource matched this stage yet. Explore relevant learning resources in Skill Gap.</p>
                  )}
                </section>

                <section className="career-roadmap-stage__section career-roadmap-stage__tasks">
                  <div className="career-roadmap-stage__tasks-heading">
                    <h3>Tasks and checklist</h3>
                    <span>{progressIsReady ? `${stageProgress.remaining} remaining` : 'Progress unavailable'}</span>
                  </div>
                  <ul className="career-roadmap-task-list">
                    {stage.tasks.map((task) => (
                      <li key={task.id}>
                        <label className={`career-roadmap-task${completedTaskIds.has(task.id) ? ' is-complete' : ''}`}>
                          <input
                            type="checkbox"
                            data-task-id={task.id}
                            checked={completedTaskIds.has(task.id)}
                            disabled={!progressIsReady || Boolean(savingTaskId)}
                            onChange={() => toggleTask(task.id)}
                          />
                          <span className="career-roadmap-task__copy">
                            <strong>{task.title}</strong>
                            <small>{task.description}</small>
                          </span>
                          {savingTaskId === task.id && <span className="career-roadmap-task__saving" role="status">Saving</span>}
                        </label>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </article>
          );
        })}
      </section>

      <nav className="career-roadmap-actions" aria-label="Continue your career planning">
        <span>Keep building momentum</span>
        {navigationActions.map((item) => (
          <button className="button button-secondary" type="button" key={item.label} onClick={item.action}>
            {item.label}
          </button>
        ))}
      </nav>
    </main>
  );
}

export default CareerRoadmap;
