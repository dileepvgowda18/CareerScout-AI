import React, { lazy, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import AuthPanel from './AuthPanel.jsx';
import CursorEffect from './CursorEffect.jsx';
import { auth } from './firebase.js';
import PageContent from './PageContent.js';
import {
  getPageFromHash,
  isTemporarilyHiddenPageHash,
  pageHashes,
  temporarilyHiddenPageKeys,
} from './pageRoutes.js';
import { focusNavigationContent } from './navigationAccessibility.js';
import { isValidUsername, readThemePreference, writeThemePreference } from './settingsUtils.js';
import { getApiBaseUrl } from './environmentConfig.js';
import AppIcon from './AppIcon.jsx';

const SettingsPage = lazy(() => import('./SettingsPage.jsx'));
const StudentProfile = lazy(() => import('./StudentProfile.jsx'));
const CareerRecommendations = lazy(() => import('./CareerRecommendations.jsx'));
const SkillGapLearning = lazy(() => import('./SkillGapLearning.jsx'));
const LearningHub = lazy(() => import('./LearningHub.jsx'));
const InterviewStudio = lazy(() => import('./InterviewStudio.jsx'));
const InterviewQuestionBank = lazy(() => import('./InterviewQuestionBank.jsx'));
const OverviewDashboard = lazy(() => import('./OverviewDashboard.jsx'));
const JobMatchAnalyzer = lazy(() => import('./JobMatchAnalyzer.jsx'));
const JobApplicationTracker = lazy(() => import('./JobApplicationTracker.jsx'));
const JobDiscovery = lazy(() => import('./JobDiscovery.jsx'));
const StudentDashboard = lazy(() => import('./StudentDashboard.jsx'));
const ResumeBuilder = lazy(() => import('./ResumeBuilder.jsx'));
const CareerRoadmap = lazy(() => import('./CareerRoadmap.jsx'));
const UsernameSetup = lazy(() => import('./UsernameSetup.jsx'));
const API_BASE_URL = getApiBaseUrl(import.meta.env, { isProduction: import.meta.env.PROD });

const highlights = [
  {
    number: '01',
    title: 'Career discovery',
    description: 'Explore practical paths connected to your interests and strengths.',
  },
  {
    number: '02',
    title: 'Career recommendations',
    description: 'Compare career paths informed by your profile.',
  },
  {
    number: '03',
    title: 'Job discovery',
    description: 'Find opportunities that align with your career direction.',
  },
  {
    number: '04',
    title: 'Application tracking',
    description: 'Keep your job applications and follow-ups organized.',
  },
];

const workflowSteps = [
  'Build your profile',
  'Explore careers',
  'Find opportunities',
  'Track applications',
];

const profilePageKeys = new Set(['profile', 'profileEdit', 'profileHistory']);
const careerSidebarPages = new Set([...profilePageKeys, 'recommendations', 'careerRoadmap', 'learning', 'learningResources', 'jobDiscovery', 'jobMatch', 'resume', 'jobTracker']);
const protectedPages = new Set(['dashboard', ...profilePageKeys, 'recommendations', 'careerRoadmap', 'learning', 'learningResources', 'jobMatch', 'jobTracker', 'jobDiscovery', 'resume', 'settings', 'username']);

function hasVerifiedAccess(user) {
  return Boolean(user && (
    user.emailVerified
    || user.providerData?.some((provider) => provider.providerId === 'google.com')
  ));
}

function App() {
  const pageFocusRootRef = useRef(null);
  const [apiStatus, setApiStatus] = useState('checking');
  const [currentPage, setCurrentPage] = useState(() => getPageFromHash(window.location.hash));
  const [navigationRevision, setNavigationRevision] = useState(0);
  const [theme, setTheme] = useState(readThemePreference);
  const [authUser, setAuthUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [studentUsername, setStudentUsername] = useState('');
  const [usernameStatus, setUsernameStatus] = useState('checking');
  const [usernameLoadAttempt, setUsernameLoadAttempt] = useState(0);
  const [logoutPending, setLogoutPending] = useState(false);
  const [authNotice, setAuthNotice] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [expandedSidebarGroups, setExpandedSidebarGroups] = useState(() => {
    return {
      career: true,
    };
  });
  const [learningFocus, setLearningFocus] = useState({ skill: '', careerPath: '' });
  const [pendingDestination, setPendingDestination] = useState('');
  const [discoveryListing, setDiscoveryListing] = useState(null);
  const [trackerPrefill, setTrackerPrefill] = useState(null);

  function navigate(page, { replace = false } = {}) {
    const destination = temporarilyHiddenPageKeys.includes(page) ? 'dashboard' : page;
    const routeHash = pageHashes[destination] ?? '';
    const currentHash = window.location.hash;
    setCurrentPage(destination);
    setNavigationRevision((revision) => revision + 1);
    setMobileNavOpen(false);
    if (currentHash !== routeHash) {
      const nextUrl = `${window.location.pathname}${window.location.search}${routeHash}`;
      window.history[replace ? 'replaceState' : 'pushState'](null, '', nextUrl);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openLearningForSkill(skill = '', careerPath = '') {
    setLearningFocus({ skill, careerPath });
    navigate('learning');
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      'content',
      theme === 'dark' ? '#050505' : '#f8f7fb',
    );
    writeThemePreference(theme);
  }, [theme]);

  useEffect(() => {
    if (navigationRevision === 0) return;
    focusNavigationContent(pageFocusRootRef.current, {
      hash: window.location.hash,
      routeHashes: pageHashes,
    });
  }, [navigationRevision]);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return undefined;
    }

    return onAuthStateChanged(
      auth,
      (user) => {
        setAuthUser(user);
        setDiscoveryListing(null);
        setTrackerPrefill(null);
        setStudentUsername('');
        setUsernameStatus('checking');
        setAuthReady(true);
      },
      () => {
        setAuthUser(null);
        setDiscoveryListing(null);
        setTrackerPrefill(null);
        setStudentUsername('');
        setUsernameStatus('missing');
        setAuthReady(true);
        setAuthNotice('Your sign-in state could not be restored. Please try signing in again.');
      },
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    const uid = authUser?.uid;
    if (!authReady || !hasVerifiedAccess(authUser)) {
      setStudentUsername('');
      setUsernameStatus('missing');
      return undefined;
    }

    setUsernameStatus('checking');
    import('./firebaseData.js')
      .then(({ doc, firestore, getDoc }) => {
        if (cancelled || auth?.currentUser?.uid !== uid) return null;
        if (!firestore) {
          setUsernameStatus('error');
          return null;
        }
        return getDoc(doc(firestore, 'users', uid, 'profile', 'profile'));
      })
      .then((snapshot) => {
        if (!snapshot || cancelled || auth?.currentUser?.uid !== uid) return;
        const savedUsername = snapshot.exists() ? snapshot.data().username : '';
        if (isValidUsername(savedUsername)) {
          setStudentUsername(savedUsername.trim());
          setUsernameStatus('ready');
        } else {
          setStudentUsername('');
          setUsernameStatus('missing');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStudentUsername('');
          setUsernameStatus('error');
        }
      });

    return () => { cancelled = true; };
  }, [authReady, authUser?.uid, hasVerifiedAccess(authUser), usernameLoadAttempt]);

  useEffect(() => {
    function syncPageFromLocation() {
      const currentHash = window.location.hash;
      const nextPage = getPageFromHash(currentHash);
      if (isTemporarilyHiddenPageHash(currentHash)) {
        const nextUrl = `${window.location.pathname}${window.location.search}${pageHashes[nextPage]}`;
        window.history.replaceState(null, '', nextUrl);
      }
      setCurrentPage(nextPage);
      setMobileNavOpen(false);
      setNavigationRevision((revision) => revision + 1);
    }

    if (isTemporarilyHiddenPageHash(window.location.hash)) {
      const nextUrl = `${window.location.pathname}${window.location.search}${pageHashes.dashboard}`;
      window.history.replaceState(null, '', nextUrl);
    }
    window.addEventListener('hashchange', syncPageFromLocation);
    window.addEventListener('popstate', syncPageFromLocation);
    return () => {
      window.removeEventListener('hashchange', syncPageFromLocation);
      window.removeEventListener('popstate', syncPageFromLocation);
    };
  }, []);

  useEffect(() => {
    if (!authReady || logoutPending) return;

    if (protectedPages.has(currentPage) && !hasVerifiedAccess(authUser)) {
      setPendingDestination(currentPage === 'username' ? 'dashboard' : currentPage);
      setAuthNotice(authUser
        ? 'Verify your email before opening this student page.'
        : 'Sign in and verify your email to open this student page.');
      navigate('login', { replace: true });
      return;
    }

    if (!hasVerifiedAccess(authUser)) return;

    if (usernameStatus === 'checking') return;

    if (usernameStatus === 'error') {
      if (currentPage !== 'home' && currentPage !== 'username') {
        setPendingDestination((destination) => destination || (protectedPages.has(currentPage) ? currentPage : 'dashboard'));
        navigate('username', { replace: true });
      }
      return;
    }

    if (usernameStatus === 'missing') {
      if (currentPage !== 'home' && currentPage !== 'username') {
        setPendingDestination((destination) => destination || (protectedPages.has(currentPage) ? currentPage : 'dashboard'));
        navigate('username', { replace: true });
      }
      return;
    }

    if (usernameStatus === 'ready' && (currentPage === 'login' || currentPage === 'register' || currentPage === 'username')) {
      const destination = pendingDestination || 'dashboard';
      setPendingDestination('');
      setAuthNotice('');
      navigate(destination, { replace: true });
    }
  }, [authReady, authUser, currentPage, logoutPending, pendingDestination, usernameStatus]);

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const controller = new AbortController();

    async function checkBackend() {
      try {
        const response = await fetch(`${API_BASE_URL}/api/health`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Health check failed with status ${response.status}`);
        }

        const health = await response.json();
        setApiStatus(health.status === 'ok' ? 'connected' : 'disconnected');
      } catch {
        if (!controller.signal.aborted) {
          setApiStatus('disconnected');
        }
      }
    }

    checkBackend();
    return () => controller.abort();
  }, []);

  const apiStatusLabel = {
    checking: 'Checking backend...',
    connected: 'Backend Connected',
    disconnected: 'Backend Disconnected',
  }[apiStatus];

  const appShellPages = new Set(['dashboard', ...profilePageKeys, 'recommendations', 'careerRoadmap', 'learning', 'learningResources', 'jobMatch', 'jobTracker', 'jobDiscovery', 'resume', 'settings']);
  const isAuthenticatedAppView = hasVerifiedAccess(authUser) && usernameStatus === 'ready' && appShellPages.has(currentPage);
  const currentPageTitle = {
    overview: 'Overview',
    dashboard: 'Career Dashboard',
    profile: 'Student Profile',
    profileEdit: 'Create / Edit Profile',
    profileHistory: 'Profile History',
    recommendations: 'Career Recommendations',
    careerRoadmap: 'Career Roadmap',
    learning: 'Skill Gap & Learning Resources',
    learningResources: 'Skill Gap & Learning Resources',
    learningHub: 'Learning Hub',
    learningDashboard: 'Learning Dashboard',
    interviewStudio: 'Learning Dashboard',
    questionBank: 'Interview Question Bank',
    jobMatch: 'AI Job Match Analyzer',
    jobTracker: 'Job Application Tracker',
    jobDiscovery: 'Job Discovery',
    resume: 'Resume Builder',
    settings: 'Settings',
  }[currentPage] || 'CareerScout AI';

  const sidebarSections = [
    {
      id: 'workspace',
      title: 'Workspace',
      type: 'single',
      items: [
        { key: 'dashboard', label: 'Career Dashboard', icon: 'dashboard' },
      ],
    },
    {
      id: 'career-job',
      group: 'career',
      title: 'Career & Job',
      icon: 'briefcase',
      type: 'collapsible',
      items: [
        { key: 'profile', label: 'Student Profile', icon: 'user' },
        { key: 'recommendations', label: 'Career Recommendations', icon: 'target' },
        { key: 'learning', label: 'Skill Gap & Learning Resources', icon: 'chart' },
        { key: 'jobDiscovery', label: 'Job Discovery', icon: 'search' },
        { key: 'jobMatch', label: 'AI Job Match Analyzer', icon: 'chart' },
        { key: 'jobTracker', label: 'Job Application Tracker', icon: 'checklist' },
        { key: 'resume', label: 'Resume Builder', icon: 'file' },
        { key: 'careerRoadmap', label: 'Career Roadmap', icon: 'map' },
      ],
    },
    {
      id: 'account',
      title: 'Account',
      type: 'single',
      items: [
        { key: 'settings', label: 'Settings', icon: 'settings' },
      ],
    },
  ];

  function renderSidebarItems(section, groupExpanded = true) {
    return section.items.map((item) => {
      const active = item.key === 'profile'
        ? profilePageKeys.has(currentPage)
        : item.key === 'learning'
          ? currentPage === 'learning' || currentPage === 'learningResources'
          : currentPage === item.key;

      if (item.comingSoon) {
        return (
          <div
            className="sidebar-link sidebar-link--coming-soon"
            key={item.key}
            aria-disabled="true"
            aria-label={`${item.label}, Coming Soon`}
            title={sidebarCollapsed ? `${item.label} — Coming Soon` : undefined}
          >
            <AppIcon name={item.icon} size={18} />
            <span className="sidebar-link__label">{item.label}</span>
            {!sidebarCollapsed && <span className="sidebar-coming-soon">Coming Soon</span>}
          </div>
        );
      }

      return (
        <button
          key={item.key}
          type="button"
          className={`sidebar-link${active ? ' is-active' : ''}`}
          aria-current={active ? 'page' : undefined}
          aria-label={sidebarCollapsed ? item.label : undefined}
          title={sidebarCollapsed ? item.label : undefined}
          tabIndex={groupExpanded ? 0 : -1}
          onClick={() => {
            openProtectedPage(item.key, item.label);
            setMobileNavOpen(false);
          }}
        >
          <AppIcon name={item.icon} size={18} />
          <span className="sidebar-link__label">{item.label}</span>
        </button>
      );
    });
  }

  useEffect(() => {
    if (careerSidebarPages.has(currentPage)) {
      setExpandedSidebarGroups((current) => ({ ...current, career: true }));
    }
  }, [currentPage]);

  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    function handleEscape(event) {
      if (event.key === 'Escape') setMobileNavOpen(false);
    }
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [mobileNavOpen]);

  function handleAuthenticated(user) {
    setAuthUser(user);
    setAuthReady(true);
    if (!hasVerifiedAccess(user)) {
      setAuthNotice('Verify your email before opening your student dashboard.');
      return;
    }
    setUsernameStatus('checking');
    setUsernameLoadAttempt((attempt) => attempt + 1);
    setPendingDestination((destination) => destination || 'dashboard');
    setAuthNotice('');
    navigate('username', { replace: true });
  }

  async function handleLogout() {
    if (!auth) return;

    setLogoutPending(true);
    setAuthNotice('');
    try {
      await signOut(auth);
      setAuthUser(null);
      setStudentUsername('');
      setUsernameStatus('missing');
      setPendingDestination('');
      navigate('home', { replace: true });
    } catch {
      setAuthNotice('You could not be signed out. Please try again.');
    } finally {
      setLogoutPending(false);
    }
  }

  function openProtectedPage(page, label) {
    if (hasVerifiedAccess(authUser)) {
      setAuthNotice('');
      navigate(page);
    } else {
      setPendingDestination(page);
      navigate('login');
      setAuthNotice(authUser
        ? `Verify your email before opening ${label}.`
        : `Sign in and verify your email to open ${label}.`);
    }
  }

  function openAuthPage(page) {
    if (hasVerifiedAccess(authUser)) {
      navigate('dashboard');
      return;
    }
    setAuthNotice('');
    navigate(page);
  }

  return (
    <main ref={pageFocusRootRef} className={isAuthenticatedAppView ? 'app-shell-root' : 'site-root'}>
      <CursorEffect />
      {isAuthenticatedAppView ? (
        <>
          <aside className={`app-sidebar${mobileNavOpen ? ' app-sidebar--open' : ''}${sidebarCollapsed ? ' app-sidebar--collapsed' : ''}`}>
            <div className="app-sidebar__header">
              <a className="brand app-brand" href={pageHashes.dashboard} onClick={(event) => { event.preventDefault(); navigate('dashboard'); }}>
                <span className="brand-mark" aria-hidden="true">C</span>
                {!sidebarCollapsed && <span>CareerScout<span className="brand-ai"> AI</span></span>}
              </a>
              <button
                className="sidebar-collapse-toggle"
                type="button"
                aria-label={sidebarCollapsed ? 'Expand navigation' : 'Collapse navigation'}
                aria-expanded={!sidebarCollapsed}
                onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
              >
                {sidebarCollapsed ? '→' : '←'}
              </button>
            </div>

            <div id="app-sidebar-navigation" className="app-sidebar__nav" aria-label="Sidebar navigation">
              {sidebarSections.map((section) => (
                <div className={`sidebar-section${section.type === 'collapsible' ? ' sidebar-section--collapsible' : ''}`} key={section.id}>
                  {section.type === 'collapsible' ? (
                    <>
                      <button
                        className="sidebar-link sidebar-section-title sidebar-group-toggle"
                        type="button"
                        aria-label={`Toggle ${section.title}`}
                        aria-expanded={expandedSidebarGroups[section.group]}
                        aria-controls={`${section.id}-items`}
                        title={sidebarCollapsed ? section.title : undefined}
                        onClick={() => setExpandedSidebarGroups((current) => ({
                          ...current,
                          [section.group]: !current[section.group],
                        }))}
                      >
                        <AppIcon name={section.icon} size={16} />
                        <span className="sidebar-group-label">{section.title}</span>
                        {!sidebarCollapsed && <span className="sidebar-group-chevron" aria-hidden="true">{expandedSidebarGroups[section.group] ? '−' : '+'}</span>}
                      </button>
                      <div
                        id={`${section.id}-items`}
                        className={`sidebar-group-panel${expandedSidebarGroups[section.group] ? ' is-open' : ''}`}
                        aria-label={section.title}
                        aria-hidden={!expandedSidebarGroups[section.group]}
                      >
                        <nav className="sidebar-links" aria-label={`${section.title} pages`}>
                          {renderSidebarItems(section, expandedSidebarGroups[section.group])}
                        </nav>
                      </div>
                    </>
                  ) : (
                    <>
                      {!sidebarCollapsed && <p className="sidebar-section-title">{section.title}</p>}
                      <nav className="sidebar-links" aria-label={section.title}>
                        {renderSidebarItems(section)}
                      </nav>
                    </>
                  )}
                </div>
              ))}
            </div>

            <div className="app-sidebar__footer">
              <button className="sidebar-account" type="button" onClick={() => navigate('settings')}>
                <span className="sidebar-account__avatar" aria-hidden="true">{studentUsername?.charAt(0)?.toUpperCase() || 'S'}</span>
                {!sidebarCollapsed && (
                  <span className="sidebar-account__meta">
                    <strong>{studentUsername || 'Student'}</strong>
                    <small>Account</small>
                  </span>
                )}
              </button>
            </div>
          </aside>

          <div className="app-main">
            <header className="app-topbar">
              <div className="app-topbar__left">
                <button
                  className="mobile-menu-toggle app-mobile-menu-toggle"
                  type="button"
                  aria-label={mobileNavOpen ? 'Close menu' : 'Open menu'}
                  aria-expanded={mobileNavOpen}
                  aria-controls="app-sidebar-navigation"
                  onClick={() => setMobileNavOpen((open) => !open)}
                >
                  <span aria-hidden="true" />
                  <span aria-hidden="true" />
                  <span aria-hidden="true" />
                </button>
                <div>
                  <p className="eyebrow app-breadcrumb"><span className="eyebrow-dot" /> {currentPageTitle}</p>
                </div>
              </div>
              <div className="app-topbar__right">
                <span className="account-username app-user-pill" title={studentUsername}>{studentUsername || 'Student'}</span>
                <button className="button button-secondary app-topbar__button" type="button" onClick={() => navigate('settings')}>Account</button>
              </div>
            </header>

            {authNotice && <p className="auth-global-notice" role="alert">{authNotice}</p>}
            <div className="app-content">
              <PageContent pageKey={currentPage}>
              {currentPage === 'overview' && hasVerifiedAccess(authUser) ? (
                <OverviewDashboard
                  user={authUser}
                  username={studentUsername}
                  onOpenLearningDashboard={() => navigate('learningDashboard')}
                  onOpenCareerDashboard={() => navigate('dashboard')}
                  onOpenProfile={() => navigate('profile')}
                  onOpenRecommendations={() => navigate('recommendations')}
                  onOpenJobDiscovery={() => navigate('jobDiscovery')}
                  onOpenJobMatch={() => navigate('jobMatch')}
                  onOpenJobTracker={() => navigate('jobTracker')}
                  onOpenResume={() => navigate('resume')}
                  onOpenSkillGapLearning={() => navigate('learning')}
                />
              ) : currentPage === 'learningDashboard' && hasVerifiedAccess(authUser) ? (
                <InterviewStudio
                  user={authUser}
                  username={studentUsername}
                  onSkillGapAnalysis={() => navigate('learning')}
                  onOpenCareerDashboard={() => navigate('dashboard')}
                  onOpenProfile={() => navigate('profile')}
                />
              ) : currentPage === 'dashboard' && hasVerifiedAccess(authUser) ? (
                <StudentDashboard
                  user={authUser}
                  username={studentUsername}
                  onOpenProfile={() => navigate('profile')}
                  onOpenResume={() => navigate('resume')}
                  onOpenSettings={() => navigate('settings')}
                  onOpenRecommendations={() => navigate('recommendations')}
                  onOpenJobTracker={() => navigate('jobTracker')}
                  onOpenJobDiscovery={() => navigate('jobDiscovery')}
                  onOpenJobMatch={() => navigate('jobMatch')}
                />
              ) : profilePageKeys.has(currentPage) && hasVerifiedAccess(authUser) ? (
                <StudentProfile
                  user={authUser}
                  page={currentPage}
                  onNavigate={navigate}
                  onRequestSignIn={() => openAuthPage('login')}
                />
              ) : currentPage === 'resume' && hasVerifiedAccess(authUser) ? (
                <ResumeBuilder user={authUser} onBack={() => navigate('dashboard')} />
              ) : currentPage === 'settings' && hasVerifiedAccess(authUser) ? (
                <SettingsPage
                  user={authUser}
                  username={studentUsername}
                  onUsernameChanged={setStudentUsername}
                  theme={theme}
                  onThemeChange={setTheme}
                  onLogout={handleLogout}
                  logoutPending={logoutPending}
                />
              ) : currentPage === 'recommendations' && hasVerifiedAccess(authUser) ? (
                <CareerRecommendations
                  user={authUser}
                  onOpenProfile={() => navigate('profile')}
                  onRequestSignIn={() => openAuthPage('login')}
                  onContinueLearning={openLearningForSkill}
                />
              ) : currentPage === 'careerRoadmap' && hasVerifiedAccess(authUser) ? (
                <CareerRoadmap
                  key={authUser.uid}
                  user={authUser}
                  onOpenProfile={() => navigate('profile')}
                  onOpenRecommendations={() => navigate('recommendations')}
                  onOpenLearning={() => navigate('learning')}
                  onOpenResume={() => navigate('resume')}
                  onOpenJobDiscovery={() => navigate('jobDiscovery')}
                  onOpenJobTracker={() => navigate('jobTracker')}
                />
              ) : (currentPage === 'learning' || currentPage === 'learningResources') && hasVerifiedAccess(authUser) ? (
                <SkillGapLearning user={authUser} onRequestSignIn={() => openAuthPage('login')} focusSkill={learningFocus.skill} focusCareerPath={learningFocus.careerPath} />
              ) : currentPage === 'learningHub' && hasVerifiedAccess(authUser) ? (
                <LearningHub
                  user={authUser}
                  onOpenSkillGapLearning={() => navigate('learning')}
                  onOpenCareerRecommendations={() => navigate('recommendations')}
                  onOpenProfile={() => navigate('profile')}
                />
              ) : (currentPage === 'interviewStudio') && hasVerifiedAccess(authUser) ? (
                <InterviewStudio
                  user={authUser}
                  username={studentUsername}
                  onSkillGapAnalysis={() => navigate('learning')}
                  onOpenCareerDashboard={() => navigate('dashboard')}
                  onOpenProfile={() => navigate('profile')}
                />
              ) : currentPage === 'questionBank' && hasVerifiedAccess(authUser) ? (
                <InterviewQuestionBank key={authUser.uid} user={authUser} onBackToStudio={() => navigate('learningDashboard')} />
              ) : currentPage === 'jobDiscovery' && hasVerifiedAccess(authUser) ? (
                <JobDiscovery
                  key={authUser.uid}
                  user={authUser}
                  onBack={() => navigate('dashboard')}
                  onAnalyzeJob={(listing) => {
                    setDiscoveryListing(listing);
                    setTrackerPrefill(null);
                    navigate('jobMatch');
                  }}
                  onTrackJob={(prefill) => {
                    setDiscoveryListing(null);
                    setTrackerPrefill(prefill);
                    navigate('jobTracker');
                  }}
                  onContinueLearning={(skill) => openLearningForSkill(skill)}
                />
              ) : currentPage === 'jobMatch' && hasVerifiedAccess(authUser) ? (
                <JobMatchAnalyzer
                  user={authUser}
                  initialJobDescription={discoveryListing?.description || ''}
                  onBack={() => navigate(discoveryListing ? 'jobDiscovery' : 'dashboard')}
                  onContinueLearning={(skill) => openLearningForSkill(skill)}
                />
              ) : currentPage === 'jobTracker' && hasVerifiedAccess(authUser) ? (
                <JobApplicationTracker
                  user={authUser}
                  initialApplication={trackerPrefill}
                  onBack={() => navigate(trackerPrefill ? 'jobDiscovery' : 'dashboard')}
                />
              ) : null}
              </PageContent>
            </div>
          </div>

          {mobileNavOpen && <button type="button" className="app-sidebar-backdrop" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
        </>
      ) : (
        <>
          <header className="site-header">
            <a className="brand" href="#top" aria-current={currentPage === 'home' ? 'page' : undefined} onClick={(event) => { event.preventDefault(); navigate('home'); }}>
              <span className="brand-mark" aria-hidden="true">C</span>
              <span>CareerScout<span className="brand-ai"> AI</span></span>
            </a>
            <nav id="primary-navigation" className={`site-nav${mobileNavOpen ? ' site-nav--open' : ''}`} aria-label="Main navigation">
              {currentPage === 'home' ? (
                <>
                  <a href="#top" aria-current="page" onClick={(event) => { event.preventDefault(); navigate('home'); }}>Home</a>
                  <a href="#explore" onClick={() => setMobileNavOpen(false)}>Features</a>
                  <a href="#how-it-works" onClick={() => setMobileNavOpen(false)}>How It Works</a>
                </>
              ) : (
                <a href="#top" onClick={(event) => { event.preventDefault(); navigate('home'); }}>Home</a>
              )}
            </nav>
            <button
              className="mobile-menu-toggle"
              type="button"
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileNavOpen}
              aria-controls="primary-navigation"
              onClick={() => setMobileNavOpen((open) => !open)}
            >
              <span aria-hidden="true" />
              <span aria-hidden="true" />
              <span aria-hidden="true" />
            </button>
            <div className="account-controls">
              {!authReady ? (
                <span className="account-status" role="status">Checking sign-in...</span>
              ) : hasVerifiedAccess(authUser) ? (
                usernameStatus === 'ready'
                  ? <span className="account-username" title={studentUsername}>{studentUsername}</span>
                  : <span className="account-status" role="status">{usernameStatus === 'checking' ? 'Loading account...' : usernameStatus === 'error' ? 'Username unavailable' : 'Username required'}</span>
              ) : authUser ? (
                <button className="account-action" type="button" onClick={() => openAuthPage('login')}>Verify email</button>
              ) : (
                <button className="auth-nav-link" type="button" onClick={() => openAuthPage('login')}>Sign In</button>
              )}
            </div>
            {!hasVerifiedAccess(authUser) && !authReady && <a className="nav-cta" href="#top" onClick={(event) => { event.preventDefault(); navigate('home'); }}>Get Started <span aria-hidden="true">↗</span></a>}
            {hasVerifiedAccess(authUser) && usernameStatus === 'ready' && <a className="nav-cta" href={pageHashes.dashboard} onClick={(event) => { event.preventDefault(); navigate('dashboard'); }}>Go to Dashboard <span aria-hidden="true">↗</span></a>}
            {!hasVerifiedAccess(authUser) && authReady && !authUser && <a className="nav-cta" href={pageHashes.register} onClick={(event) => { event.preventDefault(); openAuthPage('register'); }}>Get Started <span aria-hidden="true">↗</span></a>}
            {!hasVerifiedAccess(authUser) && authReady && authUser && <a className="nav-cta" href={pageHashes.login} onClick={(event) => { event.preventDefault(); openAuthPage('login'); }}>Verify Email <span aria-hidden="true">↗</span></a>}
          </header>

          {authNotice && <p className="auth-global-notice" role="alert">{authNotice}</p>}

          <PageContent pageKey={currentPage}>
          {!authReady && currentPage !== 'home' ? (
            <div className="recommendation-state dashboard-state" role="status"><span className="recommendation-spinner" aria-hidden="true" /><p>Checking your sign-in...</p></div>
          ) : protectedPages.has(currentPage) && !hasVerifiedAccess(authUser) ? (
            <div className="recommendation-state dashboard-state" role="status"><span className="recommendation-spinner" aria-hidden="true" /><p>Opening sign in...</p></div>
          ) : hasVerifiedAccess(authUser) && usernameStatus === 'checking' && currentPage !== 'home' ? (
            <div className="recommendation-state dashboard-state" role="status"><span className="recommendation-spinner" aria-hidden="true" /><p>Loading your student account...</p></div>
          ) : hasVerifiedAccess(authUser) && usernameStatus !== 'ready' && currentPage !== 'home' && currentPage !== 'username' ? (
            <div className="recommendation-state dashboard-state" role="status"><span className="recommendation-spinner" aria-hidden="true" /><p>Preparing your student account...</p></div>
          ) : hasVerifiedAccess(authUser) && usernameStatus === 'error' && currentPage === 'username' ? (
            <div className="recommendation-state dashboard-state" role="alert">
              <p>Your username could not be checked. Check your connection, then retry.</p>
              <button className="button button-secondary" type="button" onClick={() => setUsernameLoadAttempt((attempt) => attempt + 1)}>Retry</button>
            </div>
          ) : currentPage === 'username' && hasVerifiedAccess(authUser) && usernameStatus === 'missing' ? (
            <UsernameSetup
              user={authUser}
              onSaved={(username) => {
                setStudentUsername(username);
                setUsernameStatus('ready');
              }}
            />
          ) : currentPage === 'dashboard' && hasVerifiedAccess(authUser) ? (
            <StudentDashboard
              user={authUser}
              username={studentUsername}
              onOpenProfile={() => navigate('profile')}
              onOpenResume={() => navigate('resume')}
              onOpenSettings={() => navigate('settings')}
              onOpenRecommendations={() => navigate('recommendations')}
              onOpenJobTracker={() => navigate('jobTracker')}
              onOpenJobDiscovery={() => navigate('jobDiscovery')}
              onOpenJobMatch={() => navigate('jobMatch')}
            />
          ) : profilePageKeys.has(currentPage) && hasVerifiedAccess(authUser) ? (
            <StudentProfile
              user={authUser}
              page={currentPage}
              onNavigate={navigate}
              onRequestSignIn={() => openAuthPage('login')}
            />
          ) : currentPage === 'resume' && hasVerifiedAccess(authUser) ? (
            <ResumeBuilder user={authUser} onBack={() => navigate('dashboard')} />
          ) : currentPage === 'settings' && hasVerifiedAccess(authUser) ? (
            <SettingsPage
              user={authUser}
              username={studentUsername}
              onUsernameChanged={setStudentUsername}
              theme={theme}
              onThemeChange={setTheme}
              onLogout={handleLogout}
              logoutPending={logoutPending}
            />
          ) : currentPage === 'recommendations' && hasVerifiedAccess(authUser) ? (
            <CareerRecommendations
              user={authUser}
              onOpenProfile={() => navigate('profile')}
              onRequestSignIn={() => openAuthPage('login')}
              onContinueLearning={openLearningForSkill}
            />
          ) : currentPage === 'careerRoadmap' && hasVerifiedAccess(authUser) ? (
            <CareerRoadmap
              key={authUser.uid}
              user={authUser}
              onOpenProfile={() => navigate('profile')}
              onOpenRecommendations={() => navigate('recommendations')}
              onOpenLearning={() => navigate('learning')}
              onOpenResume={() => navigate('resume')}
              onOpenJobDiscovery={() => navigate('jobDiscovery')}
              onOpenJobTracker={() => navigate('jobTracker')}
            />
          ) : (currentPage === 'learning' || currentPage === 'learningResources') && hasVerifiedAccess(authUser) ? (
            <SkillGapLearning user={authUser} onRequestSignIn={() => openAuthPage('login')} focusSkill={learningFocus.skill} focusCareerPath={learningFocus.careerPath} />
          ) : currentPage === 'learningHub' && hasVerifiedAccess(authUser) ? (
            <LearningHub
              user={authUser}
              onOpenSkillGapLearning={() => navigate('learning')}
              onOpenCareerRecommendations={() => navigate('recommendations')}
              onOpenProfile={() => navigate('profile')}
            />
          ) : currentPage === 'interviewStudio' && hasVerifiedAccess(authUser) ? (
            <InterviewStudio
              user={authUser}
              username={studentUsername}
              onSkillGapAnalysis={() => navigate('learning')}
              onOpenCareerDashboard={() => navigate('dashboard')}
              onOpenProfile={() => navigate('profile')}
            />
          ) : currentPage === 'questionBank' && hasVerifiedAccess(authUser) ? (
            <InterviewQuestionBank key={authUser.uid} user={authUser} onBackToStudio={() => navigate('learningDashboard')} />
          ) : currentPage === 'jobDiscovery' && hasVerifiedAccess(authUser) ? (
            <JobDiscovery
              key={authUser.uid}
              user={authUser}
              onBack={() => navigate('dashboard')}
              onAnalyzeJob={(listing) => {
                setDiscoveryListing(listing);
                setTrackerPrefill(null);
                navigate('jobMatch');
              }}
              onTrackJob={(prefill) => {
                setDiscoveryListing(null);
                setTrackerPrefill(prefill);
                navigate('jobTracker');
              }}
              onContinueLearning={(skill) => openLearningForSkill(skill)}
            />
          ) : currentPage === 'jobMatch' && hasVerifiedAccess(authUser) ? (
            <JobMatchAnalyzer
              user={authUser}
              initialJobDescription={discoveryListing?.description || ''}
              onBack={() => navigate(discoveryListing ? 'jobDiscovery' : 'dashboard')}
              onContinueLearning={(skill) => openLearningForSkill(skill)}
            />
          ) : currentPage === 'jobTracker' && hasVerifiedAccess(authUser) ? (
            <JobApplicationTracker
              user={authUser}
              initialApplication={trackerPrefill}
              onBack={() => navigate(trackerPrefill ? 'jobDiscovery' : 'dashboard')}
            />
          ) : currentPage === 'login' || currentPage === 'register' ? (
            <AuthPanel
              user={authUser}
              initialMode={currentPage === 'register' ? 'register' : 'login'}
              onModeChange={(mode) => navigate(mode === 'register' ? 'register' : 'login')}
              onAuthenticated={handleAuthenticated}
            />
          ) : <>
          <section className="hero" id="top">
            <div className="hero-copy">
              <p className="eyebrow"><span className="eyebrow-dot" /> A clearer path starts here</p>
              {import.meta.env.DEV && (
                <div className={`api-status api-status--${apiStatus}`} role="status" aria-live="polite">
                  <span className="api-status-indicator" aria-hidden="true" />
                  {apiStatusLabel}
                </div>
              )}
              <h1>Your future is<br />yours to <span>explore.</span></h1>
              <p className="hero-description">
                Career ideas, practical skills, and real opportunities, brought together to help you figure out what comes next.
              </p>
              <div className="hero-actions">
                <button className="button button-primary" type="button" disabled={!authReady} onClick={() => {
                  if (!authReady) return;
                  if (hasVerifiedAccess(authUser)) navigate('dashboard');
                  else openAuthPage(authUser ? 'login' : 'register');
                }}>{!authReady ? 'Checking sign-in...' : hasVerifiedAccess(authUser) ? 'Go to Dashboard' : authUser ? 'Verify Email' : 'Get Started'} {authReady && <span aria-hidden="true">↗</span>}</button>
                <a className="button button-secondary" href="#explore">Explore Careers <span aria-hidden="true">↓</span></a>
              </div>
              <div className="hero-note">
                <span className="note-mark" aria-hidden="true">✳</span>
                <p>Made for the questions you have<br />before your first big career move.</p>
              </div>
            </div>

            <div className="hero-visual" aria-label="Students collaborating on their future careers">
              <img
                className="hero-photo"
                src="https://images.unsplash.com/photo-1521737711867-e3b97375f902?auto=format&fit=crop&w=1200&q=85"
                alt="Students sharing ideas around a table"
              />
              <div className="visual-label"><span className="label-star" aria-hidden="true">✳</span> A future in progress</div>
              <div className="path-card">
                <div className="path-card-top">
                  <span className="path-icon" aria-hidden="true">↗</span>
                  <span className="path-kicker">A path to explore</span>
                </div>
                <strong>Product designer</strong>
                <p>Creative thinking meets useful technology.</p>
                <div className="skill-row"><span>UX research</span><span>Prototyping</span><span>+2</span></div>
              </div>
              <span className="visual-index">01 / 03</span>
            </div>
          </section>

          <section className="explore-section" id="explore">
            <div className="section-heading">
              <p className="eyebrow">Start with what matters to you</p>
              <h2>Curiosity, meet direction.</h2>
            </div>
            <div className="highlight-grid">
              {highlights.map((item) => (
                <article className="highlight" key={item.number}>
                  <span className="highlight-number">{item.number}</span>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                  <span className="highlight-arrow" aria-hidden="true">↗</span>
                </article>
              ))}
            </div>
          </section>

          <section className="workflow-section" id="how-it-works" aria-labelledby="workflow-title">
            <div className="workflow-heading">
              <p className="eyebrow">A simple next-step loop</p>
              <h2 id="workflow-title">From where you are to where you want to go.</h2>
            </div>
            <ol className="workflow-steps">
              {workflowSteps.map((step, index) => (
                <li key={step}>
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  <strong>{step}</strong>
                </li>
              ))}
            </ol>
          </section>

          <section className="home-cta" aria-labelledby="home-cta-title">
            <div>
              <p className="eyebrow">Your next step starts with you</p>
              <h2 id="home-cta-title">Make your interests a place to begin.</h2>
            </div>
            <button className="button button-primary" type="button" disabled={!authReady} onClick={() => {
              if (!authReady) return;
              if (hasVerifiedAccess(authUser)) navigate('profile');
              else openAuthPage(authUser ? 'login' : 'register');
            }}>
              {!authReady ? 'Checking sign-in...' : hasVerifiedAccess(authUser) ? 'Build your profile' : authUser ? 'Verify your email' : 'Get Started'} {authReady && <span aria-hidden="true">↗</span>}
            </button>
          </section>
          </>}
          </PageContent>

          <footer className="site-footer">
            <a className="brand footer-brand" href="#top" onClick={(event) => { event.preventDefault(); navigate('home'); }}>
              <span className="brand-mark" aria-hidden="true">C</span>
              <span>CareerScout<span className="brand-ai"> AI</span></span>
            </a>
            <p>A little more clarity for whatever comes next.</p>
            <span className="footer-credit">Built for students, with possibility in mind.</span>
          </footer>
        </>
      )}
    </main>
  );
}


export default App;
