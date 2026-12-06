import React, { useEffect, useMemo, useRef, useState } from 'react';
import FeaturePageIntro from './FeaturePageIntro.jsx';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth } from './firebase.js';
import { firestore } from './firebaseData.js';
import {
  buildCareerLearningPlan,
  careerDomains,
  careerRoles,
  getCareerDomain,
  getCareerPathway,
  getCareerPathways,
  getCareerProgressDocumentId,
  getCareerRole,
} from './careerCatalog.js';
import { calculateSkillGaps } from './skillGapUtils.js';
import { buildLearningHubModules } from './learningHubUtils.js';
import { normalizeSkillName } from './jobMatchUtils.js';
import './WorkspaceDashboard.css';
import './LearningHub.css';

const EMPTY_PROFILE = {};
const MAX_VISIBLE_ROLES = 18;

function canUseProfile(user) {
  return Boolean(user?.uid && (
    user.emailVerified
    || user.providerData?.some((provider) => provider.providerId === 'google.com')
  ));
}

function skillKey(skill) {
  return normalizeSkillName(skill).toLocaleLowerCase('en-US');
}

function createPathOption(career, source, recommendationId = '') {
  const role = getCareerRole(career?.careerId || career?.careerPath);
  if (!role) return null;
  const pathway = getCareerPathway(role.id, career?.pathwayId);
  if (!pathway) return null;
  return {
    key: `${role.id}::${pathway.id}`,
    roleId: role.id,
    roleTitle: role.title,
    domainLabel: role.domainLabel,
    pathwayId: pathway.id,
    pathwayName: pathway.label,
    source,
    recommendationId,
  };
}

function getSavedPathOptions(profile, recommendationSnapshot) {
  const paths = [];
  const selectedPath = profile?.selectedCareerPathway;
  if (selectedPath && typeof selectedPath === 'object') {
    const option = createPathOption(selectedPath, 'Saved profile pathway', selectedPath.recommendationId || '');
    if (option) paths.push(option);
  }

  recommendationSnapshot.docs.forEach((snapshot) => {
    const recommendations = snapshot.data()?.careerRecommendations;
    if (!Array.isArray(recommendations)) return;
    recommendations.forEach((career) => {
      const option = createPathOption(career, 'Saved career recommendation', snapshot.id);
      if (option) paths.push(option);
    });
  });

  const seen = new Set();
  return paths.filter((path) => {
    if (seen.has(path.key)) return false;
    seen.add(path.key);
    return true;
  });
}

function getDataErrorMessage(error) {
  if (error?.code === 'permission-denied') {
    return 'Firestore denied access to your saved learning data. Check the deployed owner-only rules, then retry.';
  }
  if (error?.code === 'unauthenticated') return 'Your sign-in expired. Sign in again, then retry.';
  if (error?.code === 'unavailable' || error?.code === 'network-request-failed') {
    return 'Your saved learning data could not be reached. Check your connection, then retry.';
  }
  return 'Your saved learning data could not be loaded. Check your connection and Firebase configuration, then retry.';
}

function KnowledgeCheck({ topic }) {
  const [selectedOption, setSelectedOption] = useState('');
  const check = topic.knowledgeCheck;
  const isCorrect = selectedOption === check.correctOptionId;

  return (
    <fieldset className="learning-hub-knowledge-check">
      <legend>{check.question}</legend>
      <div className="learning-hub-answer-list">
        {check.options.map((option) => (
          <label className="learning-hub-answer" key={option.id}>
            <input
              type="radio"
              name={`learning-hub-check-${encodeURIComponent(topic.skill)}`}
              value={option.id}
              checked={selectedOption === option.id}
              onChange={() => setSelectedOption(option.id)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {selectedOption && (
        <p className="learning-hub-check-feedback" role="status" aria-live="polite">
          {isCorrect
            ? `Correct. ${check.explanation}`
            : 'Not quite. Choose the statement that connects this topic to the pathway focus.'}
        </p>
      )}
      <small>Your answer is not saved; this check is for practice only.</small>
    </fieldset>
  );
}

function LearningHub({ user, onOpenSkillGapLearning, onOpenCareerRecommendations, onOpenProfile }) {
  const [profile, setProfile] = useState(null);
  const [savedPaths, setSavedPaths] = useState([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState('');
  const [dataReloadCount, setDataReloadCount] = useState(0);
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [selectedPathwayId, setSelectedPathwayId] = useState('');
  const [roleSearch, setRoleSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState('all');
  const [showAllSavedPaths, setShowAllSavedPaths] = useState(false);
  const [completedSkills, setCompletedSkills] = useState(new Set());
  const [progressOwnerUid, setProgressOwnerUid] = useState('');
  const [progressRole, setProgressRole] = useState('');
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState('');
  const [progressReloadCount, setProgressReloadCount] = useState(0);
  const [savingSkill, setSavingSkill] = useState('');
  const activeProgressContext = useRef({ userId: user?.uid || '', careerPath: '' });

  useEffect(() => {
    let cancelled = false;
    const uid = user?.uid;

    setDataLoading(true);
    setDataError('');
    setProfile(null);
    setSavedPaths([]);
    setSelectedRoleId('');
    setSelectedPathwayId('');

    if (!canUseProfile(user) || auth?.currentUser?.uid !== uid) {
      setDataLoading(false);
      setDataError('Sign in with a verified account to load your saved profile and career pathways.');
      return () => { cancelled = true; };
    }
    if (!firestore) {
      setDataLoading(false);
      setDataError('Firebase is not configured, so saved profile and pathway data are unavailable.');
      return () => { cancelled = true; };
    }

    async function loadLearningData() {
      try {
        const [recommendationSnapshot, profileSnapshot] = await Promise.all([
          getDocs(query(
            collection(firestore, 'users', uid, 'careerRecommendations'),
            orderBy('generatedAt', 'desc'),
            limit(20),
          )),
          getDoc(doc(firestore, 'users', uid, 'profile', 'profile')),
        ]);
        if (cancelled || auth?.currentUser?.uid !== uid) return;

        const savedProfile = profileSnapshot.exists() ? profileSnapshot.data() : EMPTY_PROFILE;
        const pathOptions = getSavedPathOptions(savedProfile, recommendationSnapshot);
        const profileSelection = savedProfile.selectedCareerPathway;
        const preferredPath = profileSelection
          ? createPathOption(profileSelection, 'Saved profile pathway', profileSelection.recommendationId || '')
          : null;
        const initialPath = pathOptions.find((path) => path.key === preferredPath?.key) || pathOptions[0];

        setProfile(savedProfile);
        setSavedPaths(pathOptions);
        if (initialPath) {
          setSelectedRoleId(initialPath.roleId);
          setSelectedPathwayId(initialPath.pathwayId);
        }
      } catch (error) {
        if (!cancelled) setDataError(getDataErrorMessage(error));
      } finally {
        if (!cancelled) setDataLoading(false);
      }
    }

    loadLearningData();
    return () => { cancelled = true; };
  }, [user?.uid, dataReloadCount]);

  const selectedRole = useMemo(
    () => careerRoles.find((role) => role.id === selectedRoleId) || null,
    [selectedRoleId],
  );
  const selectedDomain = selectedRole ? getCareerDomain(selectedRole.id) : null;
  activeProgressContext.current = {
    userId: user?.uid || '',
    careerPath: selectedRole?.title || '',
  };
  const pathways = selectedRole ? getCareerPathways(selectedRole.id) : [];
  const selectedPathway = pathways.find((pathway) => pathway.id === selectedPathwayId) || pathways[0] || null;
  const learningPlan = selectedRole && selectedPathway
    ? buildCareerLearningPlan(selectedRole.id, selectedPathway.id, profile || EMPTY_PROFILE)
    : null;
  const modules = useMemo(
    () => buildLearningHubModules(learningPlan, selectedRole),
    [learningPlan, selectedRole],
  );
  const skillGapAnalysis = useMemo(
    () => calculateSkillGaps(learningPlan?.steps || [], profile || EMPTY_PROFILE),
    [learningPlan, profile],
  );
  const skillStatusByKey = new Map(
    skillGapAnalysis.skills.map((skill) => [skillKey(skill.skill), skill]),
  );
  const visibleRoles = useMemo(() => {
    const needle = roleSearch.trim().toLocaleLowerCase();
    return careerRoles.filter((role) => (
      role.domainId !== 'other'
      && (domainFilter === 'all' || role.domainId === domainFilter)
      && (!needle || `${role.title} ${role.domainLabel}`.toLocaleLowerCase().includes(needle))
    )).slice(0, MAX_VISIBLE_ROLES);
  }, [domainFilter, roleSearch]);

  useEffect(() => {
    let cancelled = false;
    const uid = user?.uid;
    const careerPath = selectedRole?.title || '';

    setCompletedSkills(new Set());
    setProgressOwnerUid('');
    setProgressRole('');
    setProgressError('');
    if (!careerPath) {
      setProgressLoading(false);
      return () => { cancelled = true; };
    }
    if (!canUseProfile(user) || auth?.currentUser?.uid !== uid) {
      setProgressLoading(false);
      setProgressError('Your sign-in could not be verified to load saved skill progress.');
      return () => { cancelled = true; };
    }
    if (!firestore) {
      setProgressLoading(false);
      setProgressError('Firebase is not configured, so saved skill progress is unavailable.');
      return () => { cancelled = true; };
    }

    setProgressLoading(true);
    async function loadSkillProgress() {
      try {
        const snapshot = await getDocs(query(
          collection(firestore, 'users', uid, 'skillProgress'),
          where('careerPath', '==', careerPath),
        ));
        if (cancelled || auth?.currentUser?.uid !== uid) return;
        const completed = snapshot.docs
          .map((item) => item.data())
          .filter((item) => item.completed === true && typeof item.skill === 'string')
          .map((item) => item.skill);
        setCompletedSkills(new Set(completed));
        setProgressOwnerUid(uid);
        setProgressRole(careerPath);
      } catch (error) {
        if (!cancelled) setProgressError(getDataErrorMessage(error));
      } finally {
        if (!cancelled) setProgressLoading(false);
      }
    }

    loadSkillProgress();
    return () => { cancelled = true; };
  }, [selectedRole?.title, user?.uid, progressReloadCount]);

  function choosePath(roleId, pathwayId = '') {
    const rolePathways = getCareerPathways(roleId);
    const pathway = rolePathways.find((item) => item.id === pathwayId) || rolePathways[0];
    setSelectedRoleId(roleId);
    setSelectedPathwayId(pathway?.id || '');
  }

  async function toggleSkillProgress(skill) {
    const uid = user?.uid;
    const careerPath = selectedRole?.title;
    const belongsToPathway = learningPlan?.steps.some((step) => skillKey(step.skill) === skillKey(skill));
    if (
      !careerPath
      || !belongsToPathway
      || !canUseProfile(user)
      || auth?.currentUser?.uid !== uid
      || !firestore
      || progressOwnerUid !== uid
      || progressRole !== careerPath
    ) {
      setProgressError('Your signed-in profile or selected learning path could not be verified. Reload the path and retry.');
      return;
    }

    const savedSkill = [...completedSkills].find((item) => skillKey(item) === skillKey(skill));
    const progressRef = doc(
      firestore,
      'users',
      uid,
      'skillProgress',
      getCareerProgressDocumentId(careerPath, savedSkill || skill),
    );
    setSavingSkill({ userId: uid, careerPath, skill });
    setProgressError('');
    try {
      if (savedSkill) {
        await deleteDoc(progressRef);
        if (
          auth?.currentUser?.uid === uid
          && activeProgressContext.current.userId === uid
          && activeProgressContext.current.careerPath === careerPath
        ) {
          setCompletedSkills((current) => new Set([...current].filter((item) => skillKey(item) !== skillKey(savedSkill))));
        }
      } else {
        await setDoc(progressRef, {
          careerPath,
          skill,
          completed: true,
          completedAt: serverTimestamp(),
        });
        if (
          auth?.currentUser?.uid === uid
          && activeProgressContext.current.userId === uid
          && activeProgressContext.current.careerPath === careerPath
        ) {
          setCompletedSkills((current) => new Set([...current, skill]));
        }
      }
    } catch (error) {
      if (activeProgressContext.current.userId === uid && activeProgressContext.current.careerPath === careerPath) {
        setProgressError(getDataErrorMessage(error));
      }
    } finally {
      setSavingSkill((current) => (
        current?.userId === uid && current.careerPath === careerPath ? '' : current
      ));
    }
  }

  const progressMatchesSelectedPath = progressOwnerUid === user?.uid
    && progressRole === selectedRole?.title;
  const visibleCompletedSkills = progressMatchesSelectedPath
    ? new Set([...completedSkills]
      .filter((skill) => learningPlan?.steps.some((step) => skillKey(step.skill) === skillKey(skill)))
      .map(skillKey))
    : new Set();
  const topicCount = modules.reduce((count, module) => count + module.topics.length, 0);

  return (
    <section className="dashboard-page learning-hub-page feature-page feature-page--violet" aria-labelledby="learning-hub-title">
      <FeaturePageIntro
        icon="graduation"
        tone="violet"
        className="learning-hub-welcome"
        aside={(
          <aside className="learning-hub-source-note">
            <strong>Catalog-backed learning</strong>
            <span>Pathways and resources come from CareerScout’s reviewed career catalog. No AI-generated lessons or activity history are used here.</span>
          </aside>
        )}
      >
        <p className="eyebrow"><span className="eyebrow-dot" /> Career Growth / Interview Studio</p>
        <h1 id="learning-hub-title">Learning Hub</h1>
        <p>Explore career-specific learning pathways, practice topics, and curated resources. Pathway levels describe the recommended sequence, not your current proficiency.</p>
      </FeaturePageIntro>

      <section className="learning-hub-overview" aria-labelledby="learning-hub-pathways-title">
        <div className="learning-hub-section-heading">
          <div>
            <p className="eyebrow">Start with a role</p>
            <h2 id="learning-hub-pathways-title">Choose a learning pathway</h2>
          </div>
          <button className="button button-secondary" type="button" onClick={onOpenSkillGapLearning}>
            Open Skill Gap &amp; Learning Resources
          </button>
        </div>

        {dataError && (
          <div className="learning-hub-state learning-hub-state--error" role="alert">
            <p>{dataError}</p>
            <button className="button button-secondary" type="button" onClick={() => setDataReloadCount((count) => count + 1)}>Retry</button>
          </div>
        )}
        {dataLoading && (
          <div className="learning-hub-state" role="status" aria-live="polite">
            <span className="recommendation-spinner" aria-hidden="true" />
            <p>Loading your saved profile and pathways...</p>
          </div>
        )}

        {!dataLoading && !dataError && (
          <>
            {savedPaths.length > 0 ? (
              <div className="learning-hub-saved-paths">
                <h3>From your saved career paths</h3>
                <div className="learning-hub-saved-path-grid">
                  {savedPaths.slice(0, showAllSavedPaths ? savedPaths.length : 6).map((path) => (
                    <button
                      className={`learning-hub-saved-path${path.roleId === selectedRoleId && path.pathwayId === selectedPathway?.id ? ' is-selected' : ''}`}
                      type="button"
                      key={path.key}
                      aria-pressed={path.roleId === selectedRoleId && path.pathwayId === selectedPathway?.id}
                      onClick={() => choosePath(path.roleId, path.pathwayId)}
                    >
                      <span>{path.source}</span>
                      <strong>{path.roleTitle}</strong>
                      <small>{path.pathwayName} · {path.domainLabel}</small>
                    </button>
                  ))}
                </div>
                {savedPaths.length > 6 && (
                  <button
                    className="text-action learning-hub-show-paths"
                    type="button"
                    aria-expanded={showAllSavedPaths}
                    onClick={() => setShowAllSavedPaths((shown) => !shown)}
                  >
                    {showAllSavedPaths ? 'Show fewer saved pathways' : `Show all ${savedPaths.length} saved pathways`}
                  </button>
                )}
              </div>
            ) : (
              <div className="learning-hub-state learning-hub-state--empty">
                <h3>No saved career pathway yet</h3>
                <p>Browse the career catalog below to explore a role. For personalized career recommendations, use the saved Student Profile and Career Recommendations features.</p>
                <div className="learning-hub-empty-actions">
                  <button className="button button-secondary" type="button" onClick={onOpenCareerRecommendations}>Career Recommendations</button>
                  <button className="button button-secondary" type="button" onClick={onOpenProfile}>Student Profile</button>
                </div>
              </div>
            )}

            <details className="learning-hub-role-browser">
              <summary>Browse all available career roles</summary>
              <div className="career-explorer-filters learning-hub-role-filters">
                <label className="form-field" htmlFor="learning-hub-role-search">
                  <span>Search career roles</span>
                  <input
                    id="learning-hub-role-search"
                    value={roleSearch}
                    onChange={(event) => setRoleSearch(event.target.value)}
                    placeholder="e.g. data analyst, UX designer"
                  />
                </label>
                <label className="form-field" htmlFor="learning-hub-domain-filter">
                  <span>Career domain</span>
                  <select id="learning-hub-domain-filter" value={domainFilter} onChange={(event) => setDomainFilter(event.target.value)}>
                    <option value="all">All career domains</option>
                    {careerDomains.map((domain) => <option value={domain.id} key={domain.id}>{domain.label}</option>)}
                  </select>
                </label>
              </div>
              <div className="career-explorer-role-list learning-hub-role-list" aria-label="Available career roles">
                {visibleRoles.length ? visibleRoles.map((role) => (
                  <button
                    className={`career-explorer-role${selectedRoleId === role.id ? ' career-explorer-role--selected' : ''}`}
                    type="button"
                    key={role.id}
                    aria-pressed={selectedRoleId === role.id}
                    onClick={() => choosePath(role.id)}
                  >
                    <span>{role.title}</span>
                    <small>{role.domainLabel}</small>
                  </button>
                )) : <p className="career-explorer-empty">No roles match this search. Try another title or domain.</p>}
              </div>
              {visibleRoles.length === MAX_VISIBLE_ROLES && (
                <p className="learning-hub-results-note">Showing the first {MAX_VISIBLE_ROLES} matches. Refine your search to see other roles.</p>
              )}
            </details>
          </>
        )}
      </section>

      {!dataLoading && !dataError && selectedRole && selectedDomain && selectedPathway && learningPlan && (
        <>
          <section className="learning-hub-pathway" aria-labelledby="learning-hub-selected-path-title">
            <header className="learning-hub-pathway-heading">
              <div>
                <p className="eyebrow">{selectedDomain.label}</p>
                <h2 id="learning-hub-selected-path-title">{selectedRole.title}</h2>
                <p>{selectedPathway.focus}</p>
              </div>
              <label className="form-field learning-hub-pathway-select" htmlFor="learning-hub-pathway-select">
                <span>Pathway</span>
                <select
                  id="learning-hub-pathway-select"
                  value={selectedPathway.id}
                  onChange={(event) => setSelectedPathwayId(event.target.value)}
                >
                  {pathways.map((pathway) => <option value={pathway.id} key={pathway.id}>{pathway.label}</option>)}
                </select>
              </label>
            </header>

            <div className="learning-hub-pathway-meta">
              <div><span>Modules</span><strong>{modules.length}</strong></div>
              <div><span>Topics</span><strong>{topicCount}</strong></div>
              <div>
                <span>Saved skill progress</span>
                <strong>
                  {progressLoading
                    ? 'Loading'
                    : progressMatchesSelectedPath
                      ? `${visibleCompletedSkills.size} / ${topicCount}`
                      : 'Unavailable'}
                </strong>
              </div>
            </div>

            <div className="learning-hub-pathway-details">
              <section>
                <h3>Prerequisites</h3>
                {learningPlan.prerequisites.length
                  ? <ul>{learningPlan.prerequisites.map((item) => <li key={item}>{item}</li>)}</ul>
                  : <p>No prerequisites are listed in the catalog.</p>}
              </section>
              <section>
                <h3>Tools and technologies</h3>
                {learningPlan.toolsAndTechnologies.length
                  ? <ul>{learningPlan.toolsAndTechnologies.map((item) => <li key={item}>{item}</li>)}</ul>
                  : <p>No tools are listed in the catalog.</p>}
              </section>
            </div>
          </section>

          <section className="learning-hub-curriculum" aria-labelledby="learning-hub-curriculum-title">
            <div className="learning-hub-section-heading">
              <div>
                <p className="eyebrow">Topics, practice, and interview preparation</p>
                <h2 id="learning-hub-curriculum-title">Learning pathway</h2>
              </div>
            </div>
            <p className="learning-hub-progress-note">Difficulty is the catalog’s recommended learning order. Demonstrated skills are based only on evidence found in your saved profile, projects, or certifications.</p>
            {progressError && (
              <p className="learning-hub-error" role="alert">
                {progressError}
                <button className="small-action" type="button" onClick={() => setProgressReloadCount((count) => count + 1)}>Retry loading progress</button>
              </p>
            )}
            {!modules.length ? (
              <div className="learning-hub-state learning-hub-state--empty">
                <h3>No structured pathway is available for this role yet</h3>
                <p>The role exists in saved data, but the career catalog does not contain a matching pathway. Browse another catalog role or save a supported pathway from Career Recommendations.</p>
                <button className="button button-secondary" type="button" onClick={onOpenCareerRecommendations}>Open Career Recommendations</button>
              </div>
            ) : (
              <div className="learning-hub-modules">
                {modules.map((module, moduleIndex) => (
                  <details className="learning-hub-module" key={module.level} open={moduleIndex === 0}>
                    <summary>
                      <span className="learning-hub-module-heading">
                        <strong>{module.title}</strong>
                        <small>{module.level} · {module.topics.length} {module.topics.length === 1 ? 'topic' : 'topics'}</small>
                      </span>
                    </summary>
                    <div className="learning-hub-topics">
                      {module.topics.map((topic) => {
                        const skillStatus = skillStatusByKey.get(skillKey(topic.skill));
                        const demonstrated = skillStatus?.status === 'demonstrated';
                        const isSavingSkill = savingSkill?.userId === user?.uid
                          && savingSkill.careerPath === selectedRole.title
                          && savingSkill.skill === topic.skill;
                        const savedCompletion = progressMatchesSelectedPath
                          && [...completedSkills].some((skill) => skillKey(skill) === skillKey(topic.skill));
                        return (
                          <article className="learning-hub-topic" key={topic.skill}>
                            <header className="learning-hub-topic-heading">
                              <div>
                                <span className="skill-sequence-number" aria-hidden="true">{topic.sequenceOrder}</span>
                                <div>
                                  <h3>{topic.skill}</h3>
                                  <span className={`skill-priority skill-priority--${topic.level.toLowerCase()}`}>{topic.level} · recommended level</span>
                                </div>
                              </div>
                              <span className={`learning-hub-evidence${demonstrated ? ' is-demonstrated' : ''}`}>
                                {demonstrated ? 'Evidence in profile' : 'Not verified in profile'}
                              </span>
                            </header>

                            <p className="learning-hub-evidence-note">
                              {demonstrated
                                ? skillStatus.evidence.map((evidence) => evidence.description).join(' ')
                                : 'No matching evidence was found in the saved profile. This does not mean you lack this skill.'}
                            </p>

                            <div className="learning-hub-topic-grid">
                              <section>
                                <h4>Why it matters</h4>
                                <p>{topic.explanation}</p>
                              </section>
                              <section>
                                <h4>Practical example</h4>
                                <p>{topic.example}</p>
                              </section>
                              <section>
                                <h4>Application</h4>
                                <p>{topic.application || learningPlan.projectMilestone}</p>
                              </section>
                              <section>
                                <h4>Interview relevance</h4>
                                <p>{topic.interviewPrompt}</p>
                              </section>
                            </div>

                            <section className="learning-hub-topic-resources" aria-label={`${topic.skill} learning resources`}>
                              <h4>Curated resources</h4>
                              {topic.resources.length ? (
                                <ul>
                                  {topic.resources.map((resource) => (
                                    <li key={resource.id}>
                                      <a href={resource.url} target="_blank" rel="noopener noreferrer">
                                        <strong>{resource.title}</strong>
                                        <span>{resource.provider} · {resource.resourceType.replaceAll('-', ' ')} · {resource.level} · {resource.costStatus === 'unknown' ? 'price unknown' : resource.costStatus}</span>
                                      </a>
                                      <p>{resource.description}</p>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p>No curated resource is currently tagged for this topic. Try the existing Skill Gap &amp; Learning Resources page for YouTube search.</p>
                              )}
                            </section>

                            <section className="learning-hub-practice" aria-labelledby={`learning-hub-practice-${encodeURIComponent(topic.skill)}`}>
                              <h4 id={`learning-hub-practice-${encodeURIComponent(topic.skill)}`}>Practice exercise</h4>
                              <p>{topic.practiceExercise || 'Choose a small task from the pathway project and document what you tried.'}</p>
                              <small>This exercise is not saved as completed. Use “Mark skill complete” only when you want to save skill-level progress.</small>
                            </section>

                            <KnowledgeCheck topic={topic} />

                            <footer className="learning-hub-topic-footer">
                              <span className={`learning-hub-saved-status${savedCompletion ? ' is-complete' : ''}`} role="status" aria-live="polite">
                                {savedCompletion ? 'Skill completion saved' : 'Skill progress not marked complete'}
                              </span>
                              <button
                                className={`button ${savedCompletion ? 'button-secondary' : 'button-primary'}`}
                                type="button"
                                disabled={progressLoading || isSavingSkill || !progressMatchesSelectedPath}
                                onClick={() => toggleSkillProgress(topic.skill)}
                              >
                                {isSavingSkill
                                  ? 'Saving...'
                                  : savedCompletion
                                    ? 'Remove saved completion'
                                    : 'Mark skill complete'}
                              </button>
                            </footer>
                          </article>
                        );
                      })}
                    </div>
                  </details>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {!dataLoading && !dataError && !selectedRole && (
        <div className="learning-hub-state learning-hub-state--empty">
          <h2>Choose a career role to begin</h2>
          <p>Select a saved recommendation above, or browse all available roles to see the pathways and topics in the career catalog.</p>
        </div>
      )}
    </section>
  );
}

export default LearningHub;
