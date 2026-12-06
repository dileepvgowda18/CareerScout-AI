import React, { useEffect, useMemo, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth } from './firebase.js';
import { firestore } from './firebaseData.js';
import FeaturePageIntro from './FeaturePageIntro.jsx';
import {
  DEFAULT_JOB_DISCOVERY_TIMEOUT_MS,
  getApiBaseUrl,
  getApiTimeoutMs,
} from './environmentConfig.js';
import {
  fetchJsonWithTimeout,
  getApiRequestErrorMessage,
  RequestCancelledError,
  RequestTimeoutError,
} from './apiRequest.js';
import {
  createExternalJobSearchLinks,
  createExternalCompanySearchLink,
  createJobPreparationRoadmap,
  compareListingWithProfile,
  createTrackerPrefill,
  extractJobRequirementEvidence,
  filterAndSortDiscoveryListings,
  formatDiscoveryDate,
  getCategorySearchTerms,
  getAllJobRoles,
  getKnownEmploymentTypes,
  getExperienceClassificationDetails,
  getKnownWorkMode,
  getListingRegionLabel,
  getLocationMatch,
  getRoleSearchTerms,
  groupListingsByCompany,
  isValidDiscoveryListing,
  isUnrestrictedJobRole,
  JOB_CATEGORIES,
  JOB_SKILLS,
  MAX_JOB_LOCATION_LENGTH,
  MAX_JOB_SEARCH_LENGTH,
  partitionExperienceFilterResults,
  summarizeCompanyListings,
  WORK_MODES,
  EXPERIENCE_FILTERS,
  EMPLOYMENT_FILTERS,
} from './jobDiscoveryUtils.js';

const API_BASE_URL = getApiBaseUrl(import.meta.env, { isProduction: import.meta.env.PROD });
const JOB_DISCOVERY_TIMEOUT_MS = getApiTimeoutMs(
  import.meta.env,
  'VITE_JOB_DISCOVERY_TIMEOUT_MS',
  DEFAULT_JOB_DISCOVERY_TIMEOUT_MS,
);

function descriptionPreview(description) {
  if (typeof description !== 'string') return '';
  const normalized = description.replace(/\s+/g, ' ').trim();
  return normalized.length > 420 ? `${normalized.slice(0, 417).trimEnd()}...` : normalized;
}

const jobDetailIcons = {
  employment: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="7.5" width="17" height="13" rx="2" />
      <path d="M8 7.5V5.8a1.8 1.8 0 0 1 1.8-1.8h4.4A1.8 1.8 0 0 1 16 5.8v1.7M3.5 12h17M10 12v1.5h4V12" />
    </svg>
  ),
  workMode: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.8 12h16.4M12 3.5a13 13 0 0 1 0 17M12 3.5a13 13 0 0 0 0 17" />
    </svg>
  ),
  location: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 10.2c0 5-7 10.3-7 10.3S5 15.2 5 10.2a7 7 0 1 1 14 0Z" />
      <circle cx="12" cy="10" r="2.2" />
    </svg>
  ),
  experience: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3.5 14.6 9l6 .9-4.3 4.2 1 5.9-5.3-2.8-5.3 2.8 1-5.9-4.3-4.2 6-.9L12 3.5Z" />
    </svg>
  ),
  salary: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3.5v17M16 7.2c-.8-1-2.1-1.5-4-1.5-2.2 0-3.7 1.1-3.7 2.8 0 4.6 7.4 1.9 7.4 6.4 0 1.7-1.5 3-4 3-1.8 0-3.3-.6-4.2-1.7" />
    </svg>
  ),
  published: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3.5" y="5.5" width="17" height="15" rx="2" />
      <path d="M7.5 3.5v4M16.5 3.5v4M3.5 10h17" />
    </svg>
  ),
};

function JobDetail({ icon, label, value, note }) {
  return (
    <div className="job-discovery-info-item">
      <span className="job-discovery-info-icon" aria-hidden="true">{jobDetailIcons[icon]}</span>
      <div className="job-discovery-info-copy">
        <dt>{label}</dt>
        <dd className={value ? '' : 'is-unspecified'}>{value || 'Not specified'}</dd>
        {note && <p>{note}</p>}
      </div>
    </div>
  );
}

function verifiedUser(user) {
  return Boolean(user?.uid && (
    user.emailVerified
    || user.providerData?.some((provider) => provider.providerId === 'google.com')
  ));
}

export function JobDiscovery({
  user,
  onBack,
  onAnalyzeJob,
  onTrackJob,
  onContinueLearning,
}) {
  const [searchMode, setSearchMode] = useState('jobs');
  const [query, setQuery] = useState('');
  const [companyQuery, setCompanyQuery] = useState('');
  const [region, setRegion] = useState('India');
  const [location, setLocation] = useState('');
  const [selectedCategories, setSelectedCategories] = useState([]);
  const [selectedSkills, setSelectedSkills] = useState([]);
  const [role, setRole] = useState('');
  const [workMode, setWorkMode] = useState('Any work mode');
  const [experience, setExperience] = useState('All opportunities');
  const [employment, setEmployment] = useState('Any employment');
  const [company, setCompany] = useState('');
  const [sortBy, setSortBy] = useState('relevance');
  const [groupByCompany, setGroupByCompany] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [hasFetched, setHasFetched] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [fetchedAt, setFetchedAt] = useState('');
  const [isCached, setIsCached] = useState(false);
  const [sources, setSources] = useState([]);
  const [providerStatuses, setProviderStatuses] = useState([]);
  const [providerErrors, setProviderErrors] = useState([]);
  const [profile, setProfile] = useState(null);
  const [profileOwnerUid, setProfileOwnerUid] = useState('');
  const [profileState, setProfileState] = useState('loading');
  const [profileError, setProfileError] = useState('');
  const [companyProfile, setCompanyProfile] = useState(null);
  const [companyStatus, setCompanyStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [validationError, setValidationError] = useState('');
  const [comparisonJob, setComparisonJob] = useState('');
  const [roadmapJob, setRoadmapJob] = useState('');
  const [roadmapWeeks, setRoadmapWeeks] = useState(4);
  const [completedTasks, setCompletedTasks] = useState({});
  const [expandedDescriptions, setExpandedDescriptions] = useState({});
  const [indiaPagination, setIndiaPagination] = useState({ hasMore: false, nextPage: null });
  const requestGeneration = useRef(0);
  const activeRequest = useRef(null);
  const lastSearchFilters = useRef(null);
  const listingQuery = query.trim();
  const activeRole = isUnrestrictedJobRole(role) ? '' : role;

  const isVerifiedUser = verifiedUser(user);
  const profileReady = profileState === 'ready'
    && profileOwnerUid === user?.uid
    && isVerifiedUser
    && auth?.currentUser?.uid === user?.uid;
  const profileLoading = profileState === 'loading' || (profileState === 'ready' && !profileReady);
  useEffect(() => {
    const uid = user?.uid || '';
    setProfile(null);
    setProfileOwnerUid('');
    setProfileError('');
    setProfileState('loading');

    if (!firestore || !isVerifiedUser || !uid || auth?.currentUser?.uid !== uid) {
      setProfileState('unavailable');
      setProfileError('Your saved profile is unavailable for comparison. Sign in with your verified account and try again.');
      return undefined;
    }

    const unsubscribe = onSnapshot(doc(firestore, 'users', uid, 'profile', 'profile'), (snapshot) => {
      if (auth?.currentUser?.uid !== uid) return;
      setProfile(snapshot.exists() ? snapshot.data() : {});
      setProfileOwnerUid(uid);
      setProfileState('ready');
      setProfileError('');
    }, () => {
      if (auth?.currentUser?.uid === uid) {
        setProfile(null);
        setProfileOwnerUid('');
        setProfileState('error');
        setProfileError('Your saved profile could not be loaded. Job results are still available, but comparison and personalized roadmaps are disabled.');
      }
    });
    return unsubscribe;
  }, [user?.uid, user?.emailVerified, isVerifiedUser]);

  useEffect(() => () => {
    requestGeneration.current += 1;
    activeRequest.current?.abort();
  }, []);

  useEffect(() => {
    if (!profileReady && sortBy === 'bestMatch') setSortBy('relevance');
  }, [profileReady, sortBy]);

  const listingFilters = useMemo(() => ({
    query: listingQuery,
    categories: selectedCategories,
    role: activeRole,
    skills: selectedSkills,
    workMode,
    experience,
    employment,
    company: searchMode === 'company' ? companyQuery : company,
    location,
  }), [listingQuery, selectedCategories, activeRole, selectedSkills, workMode, experience, employment, company, companyQuery, searchMode, location]);
  const matchResults = useMemo(() => {
    if (!profileReady) return new Map();
    return new Map(jobs.map((job) => [
      String(job.id || job.url),
      compareListingWithProfile(job, profile || {}),
    ]));
  }, [jobs, profile, profileReady]);
  const visibleJobs = useMemo(() => filterAndSortDiscoveryListings(jobs, {
    ...listingFilters,
    sortBy,
    matchResults,
  }), [jobs, listingFilters, sortBy, matchResults]);
  const recommendationJobs = useMemo(() => {
    if (!profileReady) return [];
    return filterAndSortDiscoveryListings(jobs, {
      ...listingFilters,
      sortBy: 'bestMatch',
      matchResults,
    }).filter((job) => matchResults.get(String(job.id || job.url))?.score !== null
      && matchResults.get(String(job.id || job.url))?.score !== undefined)
      .slice(0, 5);
  }, [jobs, listingFilters, matchResults, profileReady]);

  const roleOptions = useMemo(() => {
    const roles = getAllJobRoles();
    return selectedCategories.length
      ? roles.filter((item) => selectedCategories.includes(item.categoryId))
      : roles;
  }, [selectedCategories]);

  const selectedCategoryText = selectedCategories
    .map((id) => JOB_CATEGORIES.find((categoryItem) => categoryItem.id === id)?.label)
    .filter(Boolean)
    .join(' ');
  const externalSearchTerm = [activeRole || selectedCategoryText, listingQuery].filter(Boolean).join(' ')
    || (location.trim() ? 'jobs' : '');
  const externalSearchLinks = useMemo(
    () => createExternalJobSearchLinks(externalSearchTerm, location),
    [externalSearchTerm, location],
  );
  const experienceFilterActive = experience !== 'All opportunities';
  const experienceFilterResults = useMemo(
    () => partitionExperienceFilterResults(visibleJobs, experienceFilterActive ? experience : ''),
    [visibleJobs, experience, experienceFilterActive],
  );
  const confirmedExperienceListings = new Set(experienceFilterResults.confirmed);
  const companySummary = useMemo(() => summarizeCompanyListings(visibleJobs), [visibleJobs]);
  const unknownWorkModeMatches = workMode === 'Any work mode'
    ? 0
    : visibleJobs.filter((job) => !getKnownWorkMode(job)).length;
  const unknownEmploymentMatches = employment === 'Any employment'
    ? 0
    : visibleJobs.filter((job) => !getKnownEmploymentTypes(job).length).length;
  const externalCompanySearch = createExternalCompanySearchLink(companyQuery);
  const locationSections = location.trim()
    ? [
      {
        key: 'local',
        title: `Listings with source-confirmed locations matching ${location.trim()}`,
        listings: visibleJobs.filter((job) => getLocationMatch(job, location) === 'local'),
      },
      ...(region === 'India' ? [{
        key: 'remote-india',
        title: 'Remote listings explicitly eligible in India',
        listings: visibleJobs.filter((job) => job.locationMatch === 'remote-india'),
      }] : []),
      {
        key: 'remote-global',
        title: 'Remote worldwide listings',
        listings: visibleJobs.filter((job) => getLocationMatch(job, location) === 'remote-global'),
      },
      {
        key: 'remote-unspecified',
        title: 'Remote listings with no location stated',
        listings: visibleJobs.filter((job) => getLocationMatch(job, location) === 'remote-unspecified'),
      },
    ]
    : [{ key: 'all', title: '', listings: visibleJobs }];
  const resultLocationSections = experienceFilterActive
    ? locationSections.map((section) => ({
      ...section,
      listings: section.listings.filter((listing) => confirmedExperienceListings.has(listing)),
    }))
    : locationSections;
  const unconfirmedCompanyGroups = groupByCompany
    ? Object.entries(groupListingsByCompany(experienceFilterResults.unknown))
    : [['', experienceFilterResults.unknown]];

  async function searchJobs(event, { page = 1, append = false } = {}) {
    event?.preventDefault();
    if (loading) return;
    const trimmedQuery = query.trim();
    if (!append && ((searchMode === 'company' && !companyQuery.trim())
      || trimmedQuery.length > MAX_JOB_SEARCH_LENGTH
      || role.trim().length > MAX_JOB_SEARCH_LENGTH
      || location.trim().length > MAX_JOB_LOCATION_LENGTH
      || companyQuery.trim().length > MAX_JOB_LOCATION_LENGTH)) {
      setValidationError(searchMode === 'company' && !companyQuery.trim()
        ? 'Enter a company name to explore its available listings.'
        : 'Review the search terms, company name, and location length, then try again.');
      setError('');
      return;
    }

    setValidationError('');
    setError('');
    setHasSearched(true);
    if (!append) {
      setHasFetched(false);
      setJobs([]);
      setProviderErrors([]);
      setProviderStatuses([]);
      setCompanyProfile(null);
      setIndiaPagination({ hasMore: false, nextPage: null });
    }
    const generation = requestGeneration.current + 1;
    requestGeneration.current = generation;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoading(true);
    try {
      let searchFilters;
      if (append && lastSearchFilters.current) {
        searchFilters = { ...lastSearchFilters.current, jobsForcePage: page };
      } else {
        searchFilters = { limit: 500, mode: searchMode };
        if (searchMode === 'jobs') {
          searchFilters.region = region;
          if (region === 'India') searchFilters.jobsForcePage = page;
        }
        if (trimmedQuery) searchFilters.query = trimmedQuery;
        if (searchMode === 'company') searchFilters.company = companyQuery.trim();
        if (location.trim()) searchFilters.location = location.trim();
        if (workMode !== 'Any work mode') searchFilters.workMode = workMode;
        if (employment !== 'Any employment') searchFilters.employmentType = employment;
        if (experience !== 'All opportunities') searchFilters.experience = experience;
        const roleSearchTerms = activeRole ? getRoleSearchTerms(activeRole) : [];
        if (roleSearchTerms.length) searchFilters.roleTerms = [...new Set(roleSearchTerms)];
        if (!activeRole) {
          const categoryTerms = getCategorySearchTerms(selectedCategories);
          if (categoryTerms.length) searchFilters.category = categoryTerms;
        }
        if (selectedSkills.length) searchFilters.skills = selectedSkills;
        lastSearchFilters.current = { ...searchFilters };
      }
      const { response, result: payload } = await fetchJsonWithTimeout(
        `${API_BASE_URL}/api/job-discovery`,
        {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(searchFilters),
          signal: controller.signal,
        },
        JOB_DISCOVERY_TIMEOUT_MS,
      );
      if (!response.ok) {
        if (payload?.detail && typeof payload.detail === 'object') {
          setProviderStatuses(Array.isArray(payload.detail.providerStatus) ? payload.detail.providerStatus : []);
          setProviderErrors(Array.isArray(payload.detail.providerErrors) ? payload.detail.providerErrors : []);
          setHasFetched(true);
        }
        throw new Error(typeof payload?.detail === 'string'
          ? payload.detail
          : typeof payload?.detail?.message === 'string'
            ? payload.detail.message
            : 'Remote job listings are temporarily unavailable. Please try again later.');
      }
      if (!Array.isArray(payload?.jobs)
        || (typeof payload?.source !== 'string' && !Array.isArray(payload?.sources))) {
        throw new Error('The job service returned an invalid response.');
      }
      if (requestGeneration.current !== generation) return;
      const receivedJobs = payload.jobs.filter(isValidDiscoveryListing);
      setJobs((current) => append
        ? [
          ...current,
          ...receivedJobs.filter((received) => !current.some((existing) => (
            existing.url === received.url
            || (received.id && existing.id === received.id && existing.source === received.source)
          ))),
        ]
        : receivedJobs);
      setFetchedAt(typeof payload.fetchedAt === 'string' ? payload.fetchedAt : '');
      setIsCached(payload.cached === true);
      setSources(Array.isArray(payload.sources) ? payload.sources : [payload.source].filter(Boolean));
      setProviderStatuses(Array.isArray(payload.providerStatus) ? payload.providerStatus : []);
      setProviderErrors(Array.isArray(payload.providerErrors)
        ? payload.providerErrors.filter((item) => typeof item === 'string')
        : []);
      const jobsForcePagination = payload.providerPagination?.['JobsForce India'];
      setIndiaPagination(region === 'India' && searchMode === 'jobs'
        ? {
          hasMore: jobsForcePagination?.hasMore === true
            && Number.isInteger(jobsForcePagination?.nextPage),
          nextPage: Number.isInteger(jobsForcePagination?.nextPage)
            ? jobsForcePagination.nextPage
            : null,
        }
        : { hasMore: false, nextPage: null });
      setCompanyProfile(payload.company && typeof payload.company === 'object' ? payload.company : null);
      setCompanyStatus(typeof payload.companyStatus === 'string' ? payload.companyStatus : '');
      setHasFetched(true);
    } catch (requestError) {
      if (requestGeneration.current !== generation) return;
      if (requestError instanceof RequestCancelledError) return;
      if (requestError instanceof RequestTimeoutError) {
        setError(getApiRequestErrorMessage(requestError, {
          timeout: 'Job listings are taking longer than expected. Please try again.',
        }));
      } else {
        setError(getApiRequestErrorMessage(requestError, {
          network: 'Could not connect to the job service. Check your connection and try again.',
          malformed: 'The job service returned an unreadable response. Please try again.',
        }));
      }
    } finally {
      if (requestGeneration.current === generation) {
        activeRequest.current = null;
        setLoading(false);
      }
    }
  }

  function toggleCategory(categoryId) {
    setSelectedCategories((current) => {
      const next = current.includes(categoryId)
        ? current.filter((id) => id !== categoryId)
        : [...current, categoryId];
      if (role && next.length
        && !getAllJobRoles().some((item) => item.title === role && next.includes(item.categoryId))) {
        setRole('');
      }
      return next;
    });
  }

  function toggleSkill(skill) {
    setSelectedSkills((current) => current.includes(skill)
      ? current.filter((item) => item !== skill)
      : [...current, skill]);
  }

  function analyzeListing(listing) {
    onAnalyzeJob?.(listing);
  }

  function trackListing(listing) {
    const prefill = createTrackerPrefill(listing);
    if (prefill) {
      onTrackJob?.(prefill);
    }
  }

  function toggleTask(listing, taskId) {
    const key = `${listing.id || listing.url}:${taskId}`;
    setCompletedTasks((current) => ({ ...current, [key]: !current[key] }));
  }

  function renderListing(job) {
    const companyCategory = typeof job.category === 'string' ? job.category.trim() : '';
    const employmentType = typeof job.employmentType === 'string' ? job.employmentType.trim() : '';
    const location = typeof job.location === 'string' ? job.location.trim() : '';
    const salary = typeof job.salary === 'string' ? job.salary.trim() : '';
    const publishedAt = typeof job.publicationDate === 'string' ? job.publicationDate : '';
    const publishedDate = formatDiscoveryDate(publishedAt);
    const sourceDisplayLabel = typeof job.sourceLabel === 'string' && job.sourceLabel.trim()
      ? job.sourceLabel.trim()
      : job.source;
    const regionDisplayLabel = getListingRegionLabel(job);
    const experienceDetails = getExperienceClassificationDetails(job);
    const description = typeof job.description === 'string' ? job.description : '';
    const normalizedDescription = description.replace(/\s+/g, ' ').trim();
    const opportunityTypeLabel = experienceDetails.opportunityType.classification === 'internship'
      ? 'Internship'
      : experienceDetails.opportunityType.classification === 'non-internship'
        ? employmentType || 'Non-internship'
        : 'Not specified';
    const seniorityLabel = ({
      'fresher/graduate': 'Fresher/Graduate',
      'entry-level': 'Entry-level',
      experienced: 'Experienced',
    })[experienceDetails.seniority.classification] || '';
    const sourceLabel = (detail) => ({
      provider: 'Reported by source',
      title: 'Inferred from job title',
      description: 'Inferred from job description',
      'description-inferred': 'Inferred from job description',
    })[detail.source] || '';
    const opportunityTypeBadge = experienceDetails.opportunityType.source === 'unknown'
      ? 'Opportunity type not specified'
      : `Opportunity type: ${opportunityTypeLabel} · ${sourceLabel(experienceDetails.opportunityType)}`;
    const seniorityBadge = experienceDetails.seniority.source === 'unknown'
      ? 'Experience level not specified'
      : `Experience level: ${seniorityLabel} · ${sourceLabel(experienceDetails.seniority)}`;
    const jobKey = String(job.id || job.url);
    const comparison = profileReady ? matchResults.get(jobKey) : null;
    const roadmap = profileReady && roadmapJob === (job.id || job.url)
      ? createJobPreparationRoadmap(job, profile || {}, roadmapWeeks)
      : null;
    const descriptionExpanded = Boolean(expandedDescriptions[jobKey]);
    const hasExpandableDescription = normalizedDescription.length > 420;
    const requirementEvidence = extractJobRequirementEvidence(job);
    const requiredSkills = [...new Set(requirementEvidence
      .filter((item) => item.status === 'required')
      .map((item) => item.skill))];
    const preferredSkills = [...new Set(requirementEvidence
      .filter((item) => item.status === 'optional')
      .map((item) => item.skill))];
    const providerSkills = Array.isArray(job.skills)
      ? [...new Set(job.skills
        .filter((skill) => typeof skill === 'string')
        .map((skill) => skill.trim())
        .filter(Boolean))]
      : [];
    const matchedSkills = comparison?.matchedSkills || [];
    const unmatchedRequiredSkills = comparison?.requirements
      .filter((item) => item.mandatory && item.status === 'unmatched')
      .map((item) => item.skill) || [];
    const unknownRequiredSkills = comparison?.requirements
      .filter((item) => item.mandatory && item.status === 'unknown')
      .map((item) => item.skill) || [];
    const workMode = typeof job.workMode === 'string' && job.workMode.trim()
      ? job.workMode.trim()
      : job.isRemote === true ? 'Remote' : '';
    const workModeNote = typeof job.workMode === 'string' && job.workMode.trim()
      ? 'Reported by source'
      : job.isRemote === true ? 'Reported as remote by source' : '';
    return (
      <li className="job-discovery-card" key={jobKey}>
        <article>
          <header className="job-discovery-card-header">
            <div className="job-discovery-card-title">
              <p className="job-discovery-company">{job.company}</p>
              <h3>{job.title}</h3>
              {companyCategory && <p className="job-discovery-category-tag">{companyCategory}</p>}
            </div>
            <button
              className="job-discovery-save-quick"
              type="button"
              aria-label={`Save ${job.title} to the job tracker`}
              onClick={() => trackListing(job)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 4.5h12v16l-6-3.8-6 3.8v-16Z" />
              </svg>
              <span>Save</span>
            </button>
          </header>
          <div className="job-discovery-card-badges" role="group" aria-label="Listing classification">
            <span className="job-discovery-badge">{sourceDisplayLabel}</span>
            {regionDisplayLabel && <span className="job-discovery-badge">{regionDisplayLabel}</span>}
            <span
              className={`job-discovery-experience-badge job-discovery-experience-badge--${experienceDetails.opportunityType.source}`}
              aria-label={opportunityTypeBadge}
            >
              {opportunityTypeBadge}
            </span>
            <span
              className={`job-discovery-experience-badge job-discovery-experience-badge--${experienceDetails.seniority.source}`}
              aria-label={seniorityBadge}
            >
              {seniorityBadge}
            </span>
          </div>
          <section className="job-discovery-card-section" aria-labelledby={`job-discovery-details-${encodeURIComponent(jobKey)}`}>
            <h4 id={`job-discovery-details-${encodeURIComponent(jobKey)}`}>Job details <span>Source-provided unless marked inferred</span></h4>
            <dl className="job-discovery-info-grid">
              <JobDetail icon="employment" label="Employment type" value={employmentType} />
              <JobDetail
                icon="workMode"
                label="Work mode"
                value={workMode}
                note={workModeNote}
              />
              <JobDetail icon="location" label="Location" value={location} />
              <JobDetail
                icon="experience"
                label="Experience level"
                value={seniorityLabel}
                note={sourceLabel(experienceDetails.seniority)}
              />
              <JobDetail icon="salary" label="Salary / compensation" value={salary} />
              <JobDetail
                icon="published"
                label="Published"
                value={publishedDate ? <time dateTime={publishedAt}>{publishedDate}</time> : ''}
              />
            </dl>
          </section>
          <section className="job-discovery-card-section" aria-labelledby={`job-discovery-about-${encodeURIComponent(jobKey)}`}>
            <h4 id={`job-discovery-about-${encodeURIComponent(jobKey)}`}>About this role</h4>
            {description
              ? <p id={`job-discovery-description-${encodeURIComponent(jobKey)}`} className="job-discovery-description">
                {descriptionExpanded ? description : descriptionPreview(description)}
              </p>
              : <p className="job-discovery-empty-detail">No role description provided by the source.</p>}
            {hasExpandableDescription && (
              <button
                className="job-discovery-read-more"
                type="button"
                aria-expanded={descriptionExpanded}
                aria-controls={`job-discovery-description-${encodeURIComponent(jobKey)}`}
                onClick={() => setExpandedDescriptions((current) => ({
                  ...current,
                  [jobKey]: !current[jobKey],
                }))}
              >
                {descriptionExpanded ? 'Show less' : 'Read more'}
              </button>
            )}
          </section>
          <section className="job-discovery-card-section" aria-labelledby={`job-discovery-skills-${encodeURIComponent(jobKey)}`}>
            <h4 id={`job-discovery-skills-${encodeURIComponent(jobKey)}`}>Skills required</h4>
            {requiredSkills.length > 0 ? (
              <div className="job-discovery-skill-group">
                <h5>Explicitly required in the posting</h5>
                <ul className="job-discovery-skill-chips">{requiredSkills.map((skill) => <li key={skill}>{skill}</li>)}</ul>
              </div>
            ) : (
              <p className="job-discovery-empty-detail">
                No required skills were explicitly identified by the source.
              </p>
            )}
            {preferredSkills.length > 0 && (
              <div className="job-discovery-skill-group">
                <h5>Preferred</h5>
                <ul className="job-discovery-skill-chips job-discovery-skill-chips--quiet">
                  {preferredSkills.map((skill) => <li key={skill}>{skill}</li>)}
                </ul>
              </div>
            )}
            {providerSkills.length > 0 && (
              <div className="job-discovery-skill-group">
                <h5>Provider tags <span>Requirement status not specified</span></h5>
                <ul className="job-discovery-skill-chips job-discovery-skill-chips--quiet">
                  {providerSkills.map((skill) => <li key={skill}>{skill}</li>)}
                </ul>
              </div>
            )}
            {!requiredSkills.length && !preferredSkills.length && !providerSkills.length && (
              <p className="job-discovery-empty-detail">No skills were provided by the source.</p>
            )}
          </section>
          <section className="job-discovery-match-section" aria-label={`Job match for ${job.title}`}>
            <div className="job-discovery-section-heading">
              <div>
                <p className="eyebrow">CareerScout profile match</p>
                <h4>How this role matches your profile</h4>
              </div>
            </div>
            <dl className="job-discovery-match-summary">
              <div>
                <dt>Match score</dt>
                <dd>
                  {profileLoading
                    ? 'Loading profile…'
                    : profileReady
                      ? comparison
                        ? comparison.score === null ? 'Insufficient evidence' : `${comparison.score}%`
                        : 'Unavailable'
                      : 'Unavailable — profile not loaded'}
                </dd>
              </div>
              <div>
                <dt>Evidence coverage</dt>
                <dd>{profileReady && comparison ? `${comparison.evidenceCoverage}%` : 'Unavailable'}</dd>
              </div>
            </dl>
            {comparison && (
              <>
                {comparison.score === null && (
                  <p className="job-discovery-match-status" role="status">
                    Insufficient evidence to calculate a match score. Missing information is unknown, not a mismatch.
                  </p>
                )}
                <div className="job-discovery-match-skills">
                  <div>
                    <h5>Matching skills</h5>
                    {matchedSkills.length
                      ? <ul className="job-discovery-skill-chips">{matchedSkills.map((skill) => <li key={skill}>{skill}</li>)}</ul>
                      : <p>No matching required skills were found in the saved profile.</p>}
                  </div>
                  <div>
                    <h5>Required skills not documented in your profile</h5>
                    {unmatchedRequiredSkills.length
                      ? <ul className="job-discovery-skill-chips job-discovery-skill-chips--quiet">
                        {unmatchedRequiredSkills.map((skill) => <li key={skill}>{skill}</li>)}
                      </ul>
                      : unknownRequiredSkills.length
                        ? <p>Skill evidence is insufficient to compare: {unknownRequiredSkills.join(', ')}.</p>
                        : <p>No unmatched required skills were identified.</p>}
                    {unmatchedRequiredSkills.length > 0 && (
                      <p>Not documented does not mean you lack these skills.</p>
                    )}
                  </div>
                </div>
              </>
            )}
            {!comparison && (
              <p className="job-discovery-match-status" role="status">
                {profileLoading
                  ? 'Loading your saved profile for a match.'
                  : 'Profile matching is unavailable until your saved profile is ready.'}
              </p>
            )}
          </section>
          <footer className="job-discovery-actions">
            <a className="job-discovery-action job-discovery-action--primary" href={job.url} target="_blank" rel="noopener noreferrer">
              View original posting <span aria-hidden="true">↗</span>
            </a>
            {job.applyUrl && (
              <a className="job-discovery-action" href={job.applyUrl} target="_blank" rel="noopener noreferrer">
                Apply on JobsForce India <span aria-hidden="true">↗</span>
              </a>
            )}
            <button className="job-discovery-action" type="button" onClick={() => trackListing(job)}>
              Save job in tracker
            </button>
            <button className="job-discovery-action" type="button" onClick={() => analyzeListing(job)}>Open AI job analyzer</button>
            <button className="job-discovery-action" type="button" disabled={!profileReady} aria-expanded={comparisonJob === jobKey} aria-controls={`job-discovery-compare-${encodeURIComponent(jobKey)}`} onClick={() => setComparisonJob(comparisonJob === jobKey ? '' : jobKey)}>Compare with profile</button>
            <button className="job-discovery-action" type="button" disabled={!profileReady} onClick={() => setRoadmapJob(roadmapJob === jobKey ? '' : jobKey)}>Prepare for this job</button>
          </footer>
          {profileReady && (
            <section
              id={`job-discovery-compare-${encodeURIComponent(String(jobKey))}`}
              className="job-discovery-compare"
              aria-label={`Profile comparison for ${job.title}`}
              hidden={comparisonJob !== jobKey}
            >
              {comparison && (
                <>
                  <h4>Profile evidence comparison</h4>
                  <p><strong>Match score:</strong> {comparison.score === null ? 'Unavailable' : `${comparison.score}%`} — {comparison.scoreLabel}. {comparison.scoreExplanation} This score is not a prediction of hiring success.</p>
                  <p><strong>Evidence coverage:</strong> {comparison.evidenceCoverage}% of the total possible matching-dimension weight is comparable. Coverage describes available evidence, not hiring probability or candidate suitability.</p>
                  <div>
                    <h5>Matched evidence</h5>
                    {comparison.matchedEvidence.length
                      ? <ul>{comparison.matchedEvidence.map((item, index) => (
                        <li key={`${item.dimension}-${item.requirement}-${index}`}>
                          <strong>{item.requirement}</strong> ({item.profileEvidence} {item.jobEvidence})
                        </li>
                      ))}</ul>
                      : <p>No comparable evidence matched.</p>}
                  </div>
                  <div>
                    <h5>Unmatched requirements</h5>
                    {comparison.unmatchedRequirements.length
                      ? <ul>{comparison.unmatchedRequirements.map((requirement) => <li key={requirement}>{requirement}</li>)}</ul>
                      : <p>No comparable requirements were unmatched.</p>}
                  </div>
                  <div>
                    <h5>Unknown or unavailable information</h5>
                    {comparison.unknownInformation.length
                      ? <ul>{comparison.unknownInformation.map((information) => <li key={information}>{information}</li>)}</ul>
                      : <p>All dimensions with available evidence were comparable.</p>}
                    <p>Unmatched items mean the evidence was not found in the saved profile; they do not prove that you lack a skill or qualification. Confirm requirements with the original employer posting.</p>
                  </div>
                </>
              )}
            </section>
          )}
          {roadmap && (
            <section className="job-discovery-roadmap" aria-label={`Preparation roadmap for ${job.title}`}>
              <div className="job-discovery-roadmap-heading">
                <h4>{roadmap.weeks}-week preparation roadmap</h4>
                <label>
                  Timeline
                  <select value={roadmapWeeks} onChange={(event) => setRoadmapWeeks(Number(event.target.value))}>
                    {[2, 4, 8, 12].map((weeks) => <option key={weeks} value={weeks}>{weeks} weeks</option>)}
                  </select>
                </label>
              </div>
              <p>Based on information in this posting and your saved profile. Suggested exercises are not guarantees of employment.</p>
              <ol>
                {roadmap.tasks.map((task) => {
                  const taskKey = `${jobKey}:${task.id}`;
                  return (
                    <li key={task.id} className={completedTasks[taskKey] ? 'is-complete' : ''}>
                      <label>
                        <input type="checkbox" checked={Boolean(completedTasks[taskKey])} onChange={() => toggleTask(job, task.id)} />
                        <span><strong>Week {task.week}: {task.title}</strong></span>
                      </label>
                      <p>{task.objective}</p>
                      <p><strong>Exercise:</strong> {task.exercise}</p>
                      <p><strong>Milestone:</strong> {task.milestone}</p>
                      <p><strong>Suggested resources:</strong> {task.resources}</p>
                      {task.skill && onContinueLearning && (
                        <button className="small-action" type="button" onClick={() => onContinueLearning(task.skill)}>
                          Explore {task.skill} learning resources
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
        </article>
      </li>
    );
  }

  return (
    <section className="job-discovery-page feature-page feature-page--teal" aria-labelledby="job-discovery-title">
      <FeaturePageIntro
        icon="search"
        tone="teal"
        className="job-discovery-header"
        aside={onBack && <button className="button button-secondary" type="button" onClick={onBack}>Back to Dashboard</button>}
      >
        <p className="eyebrow"><span className="eyebrow-dot" /> Find your next step</p>
        <h1 id="job-discovery-title">Discover Your Next Opportunity</h1>
        <p>Search company roles across technology, business, engineering, and early-career opportunities.</p>
      </FeaturePageIntro>

      <div className="job-discovery-modes" role="group" aria-label="Job discovery mode">
        <button
          className={`job-discovery-mode${searchMode === 'jobs' ? ' is-active' : ''}`}
          type="button"
          aria-pressed={searchMode === 'jobs'}
          onClick={() => {
            setSearchMode('jobs');
            setValidationError('');
          }}
        >
          Find Jobs
        </button>
        <button
          className={`job-discovery-mode${searchMode === 'company' ? ' is-active' : ''}`}
          type="button"
          aria-pressed={searchMode === 'company'}
          onClick={() => {
            setSearchMode('company');
            setValidationError('');
          }}
        >
          Explore a Company
        </button>
      </div>

      <form className="job-discovery-search" onSubmit={searchJobs} noValidate>
        <div className="job-discovery-search-fields">
          {searchMode === 'company' && (
            <label className="form-field" htmlFor="job-discovery-company-name">
              <span>Company name <small>(custom company names supported)</small></span>
              <input
                id="job-discovery-company-name"
                type="search"
                value={companyQuery}
                maxLength={MAX_JOB_LOCATION_LENGTH}
                onChange={(event) => {
                  setCompanyQuery(event.target.value);
                  setValidationError('');
                }}
                placeholder="e.g. Google, Microsoft, or another company"
                aria-invalid={Boolean(validationError)}
                aria-describedby={validationError ? 'job-discovery-validation-error' : undefined}
              />
            </label>
          )}
          <label className="form-field" htmlFor="job-discovery-role">
            <span>Job role <small>(All Job Types by default)</small></span>
            <input
              id="job-discovery-role"
              type="search"
              list="job-discovery-role-options"
              value={role}
              maxLength={MAX_JOB_SEARCH_LENGTH}
              onChange={(event) => setRole(event.target.value)}
              placeholder="Search roles, e.g. Full Stack Developer"
            />
            <datalist id="job-discovery-role-options">
              {roleOptions.map((item) => <option key={`${item.categoryId}:${item.title}`} value={item.title}>{item.categoryLabel}</option>)}
            </datalist>
          </label>
          <label className="form-field" htmlFor="job-discovery-query">
            <span>Custom title or keyword</span>
            <input
              id="job-discovery-query"
              type="search"
              value={query}
              maxLength={MAX_JOB_SEARCH_LENGTH}
              onChange={(event) => {
                setQuery(event.target.value);
                setValidationError('');
              }}
              placeholder="e.g. Python, graduate trainee, product"
              aria-invalid={Boolean(validationError)}
              aria-describedby={validationError ? 'job-discovery-validation-error' : undefined}
            />
          </label>
          <label className="form-field" htmlFor="job-discovery-location">
            <span>City or location <small>(matches when listing location is provided)</small></span>
            <input
              id="job-discovery-location"
              type="search"
              value={location}
              maxLength={MAX_JOB_LOCATION_LENGTH}
              onChange={(event) => setLocation(event.target.value)}
              placeholder="e.g. Bengaluru"
            />
          </label>
          {searchMode === 'jobs' && (
            <label className="form-field" htmlFor="job-discovery-region">
              <span>Search Region</span>
              <select
                id="job-discovery-region"
                value={region}
                onChange={(event) => setRegion(event.target.value)}
              >
                <option>India</option>
                <option>Worldwide</option>
              </select>
            </label>
          )}
          <div className="form-field job-discovery-category-picker">
            <span id="job-discovery-categories-label">Categories <small>(optional; choose one or more)</small></span>
            <details>
              <summary aria-label={`Categories: ${selectedCategories.length ? `${selectedCategories.length} categories selected` : 'All Job Types'}`}>
                {selectedCategories.length ? `${selectedCategories.length} categories selected` : 'All Job Types'}
              </summary>
              <div className="job-discovery-category-options">
                {JOB_CATEGORIES.map((item) => (
                  <label key={item.id}>
                    <input type="checkbox" checked={selectedCategories.includes(item.id)} onChange={() => toggleCategory(item.id)} />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            </details>
          </div>
          <div className="form-field job-discovery-category-picker job-discovery-skill-picker">
            <span id="job-discovery-skills-label">Technology skills <small>(matches any selected)</small></span>
            <details>
              <summary aria-label={`Technology skills: ${selectedSkills.length ? `${selectedSkills.length} skills selected` : 'Any skill'}`}>
                {selectedSkills.length ? `${selectedSkills.length} skills selected` : 'Any skill'}
              </summary>
              <div className="job-discovery-category-options">
                {JOB_SKILLS.map((skill) => (
                  <label key={skill}>
                    <input type="checkbox" checked={selectedSkills.includes(skill)} onChange={() => toggleSkill(skill)} />
                    <span>{skill}</span>
                  </label>
                ))}
              </div>
            </details>
          </div>
          <label className="form-field" htmlFor="job-discovery-work-mode">
            <span>Work mode</span>
            <select id="job-discovery-work-mode" value={workMode} onChange={(event) => setWorkMode(event.target.value)}>
              {WORK_MODES.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className="form-field" htmlFor="job-discovery-experience">
            <span>Opportunity type</span>
            <select id="job-discovery-experience" value={experience} onChange={(event) => setExperience(event.target.value)}>
              {EXPERIENCE_FILTERS.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className="form-field" htmlFor="job-discovery-employment">
            <span>Employment type</span>
            <select id="job-discovery-employment" value={employment} onChange={(event) => setEmployment(event.target.value)}>
              {EMPLOYMENT_FILTERS.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <button className="button button-primary job-discovery-submit" type="submit" disabled={loading} aria-busy={loading}>
            {loading ? 'Searching...' : 'Discover Jobs'}
          </button>
        </div>
        <aside className="job-discovery-search-guidance" aria-label="How job matching works">
          <strong>How matching works</strong>
          <p>
            Skills match listing titles, descriptions, categories, or provider skill tags. Experience filters separate source-reported levels from conservative title and description inferences and keep unknown listings in a distinct unconfirmed group. Opportunity type (such as internship) is classified independently from seniority. Ambiguous terms such as Associate or generic Trainee remain unknown. Specific work-mode and employment filters also keep listings with missing metadata visible as unknown; those listings are not confirmed matches.
          </p>
        </aside>
        {validationError && <p className="job-discovery-error" id="job-discovery-validation-error" role="alert">{validationError}</p>}
      </form>

      <aside className="job-discovery-source-note">
        <p><strong>Live listings:</strong> India searches also query the public <a href="https://jobsforceindia.com/" target="_blank" rel="noopener noreferrer">JobsForce India</a> API, one bounded page at a time. Results with a source-reported India country are labeled as confirmed; explicit worldwide remote listings remain labeled global. <a href="https://remotive.com/remote-jobs" target="_blank" rel="noopener noreferrer">Remotive</a> and the public <a href="https://jobicy.com/jobs-rss-feed" target="_blank" rel="noopener noreferrer">Jobicy API</a> are remote-focused aggregators; Jobicy uses cursor pagination within a bounded request limit. Public Greenhouse, Lever, and Ashby company boards are searched only when their company board IDs are configured by the backend operator. Results are not a complete inventory of openings. Clear title and description signals are labeled as inferences, provider levels as source-reported, and unknown experience stays visible in a separate unconfirmed group when an experience filter is active.</p>
      </aside>
      {providerErrors.length > 0 && hasFetched && (
        <div className="job-discovery-partial-note" role="status">
          <strong>Provider coverage note:</strong> Some results may be limited or a provider may be unavailable. {providerErrors.join(' ')}
        </div>
      )}
      {!loading && hasSearched && hasFetched && (
        <aside className="job-discovery-coverage" aria-label="Job source coverage">
          <p role="status" aria-live="polite">
            <strong>{experienceFilterActive
              ? experienceFilterResults.confirmedCount
              : visibleJobs.length}</strong>
            {experienceFilterActive ? ' confirmed matches' : ' listings shown'}
            {' '}from <strong>{companySummary.distinctCompanies}</strong> represented companies.
            {experienceFilterActive && ` ${experienceFilterResults.unconfirmedCount} unconfirmed listings are available separately.`}
          </p>
          <p>
            Experience classifications: {companySummary.internships} internship
            {companySummary.internships === 1 ? '' : 's'}, {companySummary.fresherGraduate} fresher/graduate,
            {', '}{companySummary.entryLevel} entry-level, {companySummary.experienced} experienced, and
            {' '}{companySummary.unknownExperience} unknown/not stated by seniority; opportunity type and seniority are independent classifications.
          </p>
          <p>
            Evidence: {companySummary.providerReportedExperience} source-reported,
            {' '}{companySummary.titleInferredExperience} inferred from titles,
            {' '}{companySummary.descriptionInferredExperience} inferred from descriptions, and unknown listings are not counted as confirmed matches.
          </p>
          {unknownWorkModeMatches > 0 && (
            <p>
              {unknownWorkModeMatches} listing{unknownWorkModeMatches === 1 ? ' has' : 's have'} an unknown work mode and remain visible; {workMode} is not confirmed by the source.
            </p>
          )}
          {unknownEmploymentMatches > 0 && (
            <p>
              {unknownEmploymentMatches} listing{unknownEmploymentMatches === 1 ? ' has' : 's have'} an unknown employment type and remain visible; {employment} is not confirmed by the source.
            </p>
          )}
          {location.trim() && (
            <p>
              Location results: {companySummary.localMatches} source-confirmed local,
              {' '}{companySummary.remoteIndia} remote explicitly eligible in India,
              {' '}{companySummary.remoteGlobal} remote worldwide,
              {' '}{companySummary.remoteUnspecified} remote with location not stated.
              {' '}A remote-global result is not presented as located in {location.trim()}.
            </p>
          )}
          <ul>
            {providerStatuses.map((provider, index) => (
              <li key={`${provider.name}:${index}`}>
                {provider.name}: {provider.status === 'error' ? 'unavailable' : provider.status === 'empty' ? 'available; no listings returned' : provider.status === 'partial' ? 'partially available' : 'available'}
                {Number.isFinite(provider.listingCount) ? ` · ${provider.listingCount} listings retrieved` : ''}
                    {Number.isFinite(provider.matchedCount) ? ` · ${visibleJobs.filter((job) => job.source === provider.name).length} listings shown for current filters` : ''}
              </li>
            ))}
          </ul>
          <p>Counts describe provider responses and current filters, not the employers’ complete vacancy inventory.</p>
        </aside>
      )}
      {searchMode === 'company' && companyProfile && hasFetched && (
        <section className="job-discovery-company-profile" aria-labelledby="job-discovery-company-profile-title">
          <div className="job-discovery-results-heading">
            <div>
              <p className="eyebrow">{companyStatus === 'configured' ? 'Configured company profile' : companyStatus === 'careers_link_available' ? 'Verified official careers link' : 'Company search'}</p>
              <h2 id="job-discovery-company-profile-title">{companyProfile.officialName || companyProfile.name}</h2>
            </div>
            {companyProfile.careersUrl && (
              <a className="button button-secondary" href={companyProfile.careersUrl} target="_blank" rel="noopener noreferrer">
                Official careers page <span aria-hidden="true">↗</span>
              </a>
            )}
          </div>
          {companyStatus === 'not_configured' && (
            <p className="job-discovery-company-note">
              No official company profile or company-board integration is configured for this name. Aggregator matches may still appear; CareerScout AI cannot verify the company website or careers page. Use the external careers search below.
            </p>
          )}
          {companyStatus === 'profile_configured' && (
            <p className="job-discovery-company-note">
              Company details are configured by the CareerScout operator, but no Greenhouse, Lever, or Ashby board is connected. Listings may still be returned by aggregators.
            </p>
          )}
          {companyStatus === 'careers_link_available' && (
            <p className="job-discovery-company-note">
              This verified official careers link is available, but no company-board feed is configured. Aggregator matches may appear; this search does not represent the company’s complete vacancy inventory.
            </p>
          )}
          <dl className="job-discovery-company-details">
            {[
              ['Website', companyProfile.website],
              ['Description', companyProfile.description],
              ['Industry', companyProfile.industry],
              ['Headquarters', companyProfile.headquarters],
              ['Office locations', companyProfile.officeLocations?.join(', ')],
              ['Company details source', companyProfile.detailsSource],
              ['Last verified', companyProfile.verifiedAt],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  {label === 'Website' && value
                    ? <a href={value} target="_blank" rel="noopener noreferrer">{value}</a>
                    : value || 'Not available'}
                </dd>
              </div>
            ))}
          </dl>
          {externalCompanySearch && (
            <p className="job-discovery-company-note">
              <a href={externalCompanySearch.url} target="_blank" rel="noopener noreferrer">
                Search {companyQuery.trim()} careers externally (not verified by CareerScout AI) <span aria-hidden="true">↗</span>
              </a>
            </p>
          )}
        </section>
      )}
      {profileError && <p className="job-discovery-profile-note" role="status">{profileError}</p>}
      {profileLoading && <p className="job-discovery-profile-note" role="status">Loading your saved profile for comparison and personalized roadmaps...</p>}
      {loading && <div className="job-discovery-state" role="status"><span className="recommendation-spinner" aria-hidden="true" /><p>Loading job listings...</p></div>}
      {error && !loading && <div className="job-discovery-state job-discovery-state--error" role="alert"><p>{error}</p><button className="button button-secondary" type="button" onClick={searchJobs}>Try again</button></div>}

      {!loading && !error && !hasSearched && (
        <div className="job-discovery-state"><h2>{searchMode === 'company' ? 'Explore company opportunities' : 'Start with any job type'}</h2><p>{searchMode === 'company' ? 'Enter a company name to search configured public company boards and aggregator listings, when available.' : 'Choose a category or role, or browse listings from configured providers. No exact job title is required.'}</p></div>
      )}

      {!loading && hasSearched && hasFetched && visibleJobs.length === 0 && !error && (
        <div className="job-discovery-state" role="status">
          {searchMode === 'company' && companyStatus === 'not_configured'
            ? <>
              <h2>No company-board integration is configured</h2>
              <p>No matching listing was returned by configured aggregators. This does not mean the company has no openings. A company-specific Greenhouse, Lever, or Ashby board must be configured before CareerScout can query those official postings.</p>
            </>
            : <>
              <h2>No matching listings returned by the configured sources</h2>
              <p>Try broader filters or use external searches. CareerScout only shows listings returned by configured providers; this is not evidence that no openings exist.</p>
            </>}
        </div>
      )}

      {!loading && hasSearched && visibleJobs.length > 0 && (
        <section className="job-discovery-results" aria-labelledby="job-discovery-results-title">
          <div className="job-discovery-results-heading">
            <div>
              <p className="eyebrow">Listings returned by {sources.join(', ') || 'configured sources'}</p>
              <h2 id="job-discovery-results-title">
                {experienceFilterActive
                  ? `${experienceFilterResults.confirmedCount} confirmed ${experienceFilterResults.confirmedCount === 1 ? 'match' : 'matches'}${searchMode === 'company' ? ` for ${companyProfile?.officialName || companyQuery.trim()}` : ''}`
                  : searchMode === 'company'
                  ? `${visibleJobs.length} listings shown for ${companyProfile?.officialName || companyQuery.trim()}`
                  : `${visibleJobs.length} ${visibleJobs.length === 1 ? 'listing' : 'listings'} shown`}
              </h2>
            </div>
            {fetchedAt && <p className="job-discovery-updated">{isCached ? 'Cached results' : 'Provider data fetched'} · {formatDiscoveryDate(fetchedAt)}</p>}
          </div>
          <p className="job-discovery-results-note">
            Counts describe listings retrieved from the listed sources, not all current openings.
              {companySummary.unknownExperience > 0
                ? ` Experience level is unknown for ${companySummary.unknownExperience} shown ${companySummary.unknownExperience === 1 ? 'listing' : 'listings'}; these remain accessible in the separate unknown section for experience filters.`
              : ''}
              {' '}Source-reported levels and title- or description-based inferences are labeled separately; unknown listings are not counted as confirmed matches.
          </p>
          {experienceFilterActive && (
            <div className="job-discovery-experience-counts" aria-label="Experience filter result counts">
              <span><strong>Source-reported matches:</strong> {experienceFilterResults.providerReported.length}</span>
              <span><strong>Title-inferred matches:</strong> {experienceFilterResults.titleInferred.length}</span>
              <span><strong>Description-inferred matches:</strong> {experienceFilterResults.descriptionInferred.length}</span>
              <span><strong>Unconfirmed listings:</strong> {experienceFilterResults.unconfirmedCount}</span>
            </div>
          )}
          <div className="job-discovery-result-tools">
            {searchMode === 'jobs' && (
              <label className="form-field" htmlFor="job-discovery-company">
                <span>Filter by company</span>
                <input id="job-discovery-company" type="search" value={company} onChange={(event) => setCompany(event.target.value)} placeholder="Company name" />
              </label>
            )}
            <label className="form-field" htmlFor="job-discovery-sort">
              <span>Sort by</span>
              <select id="job-discovery-sort" value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
                <option value="relevance">Provider order</option>
                <option value="bestMatch" disabled={!profileReady}>Best match</option>
                <option value="newest">Newest</option>
                <option value="company">Company</option>
                <option value="title">Job title</option>
              </select>
            </label>
            <label className="job-discovery-group-toggle">
              <input type="checkbox" checked={groupByCompany} onChange={(event) => setGroupByCompany(event.target.checked)} />
              <span>Group by company</span>
            </label>
          </div>
          <section className="job-discovery-recommendations" aria-labelledby="job-discovery-recommendations-title">
            <div>
              <p className="eyebrow">Based on your saved profile</p>
              <h3 id="job-discovery-recommendations-title">Recommended from these results</h3>
              <p>Ranked from the current filtered listings returned by the configured sources; this is not a search of every job available.</p>
            </div>
            {!profileReady
              ? <p role="status">Recommendations are unavailable until your saved profile is loaded.</p>
              : recommendationJobs.length
                ? <ol>
                  {recommendationJobs.map((job) => {
                    const comparison = matchResults.get(String(job.id || job.url));
                    return (
                      <li key={job.id || job.url}>
                        <a href={job.url} target="_blank" rel="noopener noreferrer">{job.title} — {job.company}</a>
                        <span><strong>Match score:</strong> {comparison.score}%</span>
                        <span><strong>Evidence coverage:</strong> {comparison.evidenceCoverage}%</span>
                      </li>
                    );
                  })}
                </ol>
                : <p>No listings have enough comparable evidence for a ranked recommendation. All filtered listings remain available below.</p>}
          </section>
          {resultLocationSections.map((locationSection) => {
            const evidenceGroups = !experienceFilterActive
              ? [{ key: 'all', title: '', listings: locationSection.listings }]
              : (() => {
                const partitioned = partitionExperienceFilterResults(locationSection.listings, experience);
                return [
                  {
                    key: 'provider-reported',
                    title: 'Source-reported matches',
                    listings: partitioned.providerReported,
                  },
                  {
                    key: 'title-inferred',
                    title: 'Title-inferred matches',
                    listings: partitioned.titleInferred,
                  },
                  {
                    key: 'description-inferred',
                    title: 'Description-inferred matches',
                    listings: partitioned.descriptionInferred,
                  },
                ];
              })();
            return locationSection.listings.length > 0 && (
              <section className="job-discovery-location-group" key={locationSection.key}>
                {locationSection.title && <h3>{locationSection.title} <span>({locationSection.listings.length})</span></h3>}
                {evidenceGroups.filter((group) => group.listings.length > 0).map((evidenceGroup) => {
                  const companyGroups = groupByCompany
                    ? Object.entries(groupListingsByCompany(evidenceGroup.listings))
                    : [['', evidenceGroup.listings]];
                  return (
                    <section className="job-discovery-evidence-group" key={`${locationSection.key}:${evidenceGroup.key}`}>
                      {evidenceGroup.title && (
                        <h4>{evidenceGroup.title} <span>({evidenceGroup.listings.length})</span></h4>
                      )}
                      {companyGroups.map(([companyName, listings]) => (
                        <section className="job-discovery-company-group" key={`${locationSection.key}:${evidenceGroup.key}:${companyName || 'all-listings'}`}>
                          {companyName && <h5>{companyName} <span>({listings.length})</span></h5>}
                          <ul className="job-discovery-list">{listings.map(renderListing)}</ul>
                        </section>
                      ))}
                    </section>
                  );
                })}
              </section>
            );
          })}
          {experienceFilterActive && experienceFilterResults.unknown.length > 0 && (
            <details className="job-discovery-unconfirmed">
              <summary>
                Unconfirmed Experience Information ({experienceFilterResults.unconfirmedCount})
              </summary>
              <p>
                Provider metadata, title, and description do not establish a clear level, or available signals conflict.
                They are not confirmed matches for {experience} and are excluded from the confirmed match count.
              </p>
              {unconfirmedCompanyGroups.map(([companyName, listings]) => (
                <section
                  className="job-discovery-company-group"
                  key={`unconfirmed:${companyName || 'all-listings'}`}
                >
                  {companyName && <h5>{companyName} <span>({listings.length})</span></h5>}
                  <ul className="job-discovery-list">{listings.map(renderListing)}</ul>
                </section>
              ))}
            </details>
          )}
        </section>
      )}
      {!loading && !error && hasSearched && searchMode === 'jobs' && region === 'India' && indiaPagination.hasMore && (
        <div className="job-discovery-state job-discovery-pagination">
          <p>JobsForce India has more listings beyond this bounded page.</p>
          <button
            className="button button-secondary"
            type="button"
            onClick={() => searchJobs(null, { page: indiaPagination.nextPage, append: true })}
          >
            Load more India listings
          </button>
        </div>
      )}

      {externalSearchLinks.length > 0 && (
        <section className="job-discovery-external" aria-labelledby="job-discovery-external-title">
          <div>
            <p className="eyebrow">Location-specific options</p>
            <h2 id="job-discovery-external-title">Search external job boards</h2>
            <p>These open third-party search results for your selected role or terms and location. CareerScout AI does not scrape or present their listings.</p>
          </div>
          <ul>
            {externalSearchLinks.map((link) => (
              <li key={link.name}><a href={link.url} target="_blank" rel="noopener noreferrer">{link.name}<span aria-hidden="true">↗</span></a></li>
            ))}
          </ul>
        </section>
      )}

      <p className="job-discovery-attribution">Listing data is attributed to its provider. {sources.includes('Remotive') && <><a href="https://remotive.com/remote-jobs" target="_blank" rel="noopener noreferrer">Remotive</a>{sources.includes('Jobicy') ? ' and ' : '. '}</>}{sources.includes('Jobicy') && <a href="https://jobicy.com/jobs-rss-feed" target="_blank" rel="noopener noreferrer">Jobicy</a>}. Always confirm details and availability with the original listing.</p>
    </section>
  );
}

export default JobDiscovery;
