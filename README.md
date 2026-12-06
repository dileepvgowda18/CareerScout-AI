# CareerScout AI

CareerScout AI is a React and FastAPI application for student career planning, job discovery, profile-based job analysis, learning, and application tracking.

[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Firebase](https://img.shields.io/badge/Firebase-Authentication%20%7C%20Firestore-FFCA28?logo=firebase&logoColor=black)](https://firebase.google.com/)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)

**Documentation:** [Getting started](#10-prerequisites) · [Architecture](#4-system-architecture) · [Testing](#15-testing-and-validation) · [Contributing](CONTRIBUTING.md) · [License](LICENSE)

## Table of Contents

- [1. Project Overview](#1-project-overview)
- [2. Features and Modules](#2-features-and-modules)
- [3. Technology Stack](#3-technology-stack)
- [4. System Architecture](#4-system-architecture)
- [5. Overall Application Workflow](#5-overall-application-workflow)
- [6. Detailed Module Workflows](#6-detailed-module-workflows)
- [7. Job Discovery Architecture](#7-job-discovery-architecture)
- [8. Firebase and Database Architecture](#8-firebase-and-database-architecture)
- [9. Project Directory Structure](#9-project-directory-structure)
- [10. Prerequisites](#10-prerequisites)
- [11. Installation and Configuration](#11-installation-and-configuration)
- [12. Environment Variables](#12-environment-variables)
- [13. Running the Application](#13-running-the-application)
- [14. API Documentation](#14-api-documentation)
- [15. Testing and Validation](#15-testing-and-validation)
- [16. Security and Data Protection](#16-security-and-data-protection)
- [17. Known Limitations](#17-known-limitations)
- [18. Future Improvements](#18-future-improvements)
- [19. Screenshots](#19-screenshots)
- [20. Contribution Guidelines](#20-contribution-guidelines)
- [21. License and Acknowledgements](#21-license-and-acknowledgements)

## 1. Project Overview

### 1.1 Introduction

CareerScout AI combines profile-based career recommendations with external job search, job-description analysis, learning resources, and application tracking. Users can search YouTube learning videos and play them directly on the current page in a responsive modal using YouTube’s official embedded player; the modal shows the video title, stops playback when closed, and offers a link to YouTube when a video cannot be embedded.

### 1.2 Problem Statement

Students and early-career job seekers often manage career planning, job research, skills preparation, and application status across separate tools. CareerScout AI brings these workflows together while showing where its data comes from.

### 1.3 Project Objectives

- Organize career and profile information in one application.
- Help users compare their profile evidence with career paths and job descriptions.
- Surface listings from a limited set of external job providers.
- Connect preparation areas to learning resources and application tracking.

### 1.4 Target Users

- Students exploring potential career paths.
- Early-career job seekers organizing searches and applications.
- Contributors interested in the project’s React, FastAPI, and Firebase implementation.

## 2. Features and Modules

The status below describes the current implementation, not a guarantee of accuracy or job availability.

| No. | Module | Description | Status |
| --- | --- | --- | --- |
| 2.1 | Authentication | Firebase email/password and Google sign-in with verified-user access checks. | Implemented |
| 2.2 | Student Dashboard | Summaries and navigation for profile, career, and skill activity. | Implemented |
| 2.3 | Student Profile | User-scoped education, skills, projects, preferences, and profile history. | Implemented |
| 2.4 | Career Recommendations | Career-catalogue recommendations with Gemini-assisted explanations and a rule-based fallback. | Implemented |
| 2.5 | AI Job Match Analyzer | Gemini requirement extraction and text-evidence comparison with profile data. | Partially implemented |
| 2.6 | Advanced Job Discovery | Search across integrated aggregators and optionally configured company boards. | Partially implemented |
| 2.7 | Job Application Tracker | Firestore-backed opportunity records, statuses, notes, and follow-up information. | Implemented |
| 2.8 | Skill Gap Analysis | Identifies requirements without matching profile text; these are unverified, not proven skill gaps. | Partially implemented |
| 2.9 | Learning Resources | Curated resources and YouTube search for selected skills and languages. | Partially implemented |
| 2.10 | Preparation Roadmap | Career-path preparation and listing-specific suggested tasks. | Partially implemented |
| 2.11 | Resume Builder and Settings | Editable local resume preview and account/theme settings. | Implemented |

### 2.1 Authentication

**Purpose**

- Authenticate users and restrict student-facing pages to accepted sign-in states.
 
**Key Features**

- Firebase email/password registration and sign-in.
- Email verification and verification-email resend.
- Google sign-in.
- Username setup after verified access.

**Working Process**

1. Register or sign in with Firebase Authentication.
2. Verify an email/password account or continue with Google sign-in.
3. Complete username setup when prompted and open protected pages.

### 2.2 Student Dashboard

**Purpose**

- Summarize saved profile and career activity and provide navigation to application modules.

**Key Features**

- Profile completeness and skill-progress indicators.
- Saved career paths, next roadmap skills, and recent profile or skill activity.
- Navigation to profile, recommendations, learning, job discovery, analyzer, tracker, and resume builder.

**Working Process**

1. Load user-scoped profile, recommendation, progress, and profile-history data from Firestore.
2. Calculate summary indicators and show module shortcuts.

### 2.3 Student Profile

**Purpose**

- Store profile evidence used by recommendations, matching, and career preparation.

**Key Features**

- Education, skills, interests, experience level, projects, certifications, work preferences, and professional links.
- Profile-history review and restore.
- Optional Firebase Storage profile photo.

**Working Process**

1. Edit profile fields and optionally select a photo.
2. Save the current profile and history under the signed-in user’s Firestore paths.
3. Other modules load this saved information when needed.

### 2.4 Career Recommendations

**Purpose**

- Suggest roles from the local career catalogue based on profile evidence.

**Key Features**

- Profile-to-role matching uses education, skills, projects, interests, and preferences.
- Gemini can provide recommendation explanations and next steps through Firebase AI Logic.
- Catalogue-based rule recommendations are used when Gemini is unavailable or a non-authorization request fails.
- Generated recommendation sets are stored in the user's Firestore collection.
- Compatibility scores are estimates, not hiring probabilities.

**Working Process**

1. Load the signed-in user’s saved profile.
2. Match profile evidence to career-catalogue roles.
3. Generate AI-assisted or rule-based recommendations and save the result.

### 2.5 AI Job Match Analyzer

**Purpose**

- Compare requirements extracted from a job description with profile evidence.

**Key Features**

- Gemini extracts explicitly stated skills and competencies through Firebase AI Logic.
- Browser-side comparison uses profile skills, projects, certifications, and optional pasted or PDF/DOCX resume text.
- PDF and DOCX resumes are parsed locally in the browser, limited to 5 MB (DOCX archives are also limited to 25 MB expanded), and capped at 12,000 extracted characters. The extracted text can be reviewed and edited before matching.
- Resume files and text are not uploaded or persisted and are not sent to Gemini. Image-only/scanned PDFs are unsupported because OCR is not provided.
- Results show matching and unverified requirements with a text-match percentage.
- The result is not a measure of competence, suitability, or hiring probability.

**Working Process**

1. Load the user’s profile.
2. Submit a job description for Gemini requirement extraction.
3. Optionally paste resume text or select a PDF/DOCX file for local text extraction, then review and edit the text.
4. Compare extracted requirements with profile and optional resume evidence.
5. Review matched and unverified items and open related learning resources.

### 2.6 Advanced Job Discovery

**Purpose**

- Search and inspect listings returned by integrated job providers.

**Key Features**

- Role/category, keyword, company, location, skill, work-mode, employment, and experience filters.
- Source attribution, sorting, company grouping, profile comparison, and job-preparation roadmaps.
- Profile comparison reports matched evidence, unmatched documented requirements, and unknown information across skills, career alignment, experience, education, location, work mode, and employment preferences.
- Skills explicitly marked required in job-description text are scored as requirements; optional/preferred and negated mentions do not reduce the required-skills score. Provider skill tags and unqualified mentions retain their source/status as evidence, but are not assumed mandatory.
- Education level and field are checked together on the same recorded education entry. A listing without an explicit degree-level requirement does not create an education mismatch.
- Numeric experience is compared only when the listing clearly marks it as required; stated ranges are compared as ranges, preferred years are not mandatory, and ambiguous wording is reported as unknown. Existing title/description seniority classifications remain available when no mandatory numeric threshold is found.
- Match scores use deterministic dimension weights (skills 45%, career alignment 20%, experience 15%, education 10%, location 4%, work mode 3%, employment type 3%). The weighted match score is normalized over comparable dimensions; evidence coverage is shown separately as comparable dimension weight divided by total possible weight. A score is withheld unless at least two dimensions, 40% of total weight, and three evidence comparisons are available.
- Job cards calculate and show match score and evidence coverage separately. Results can be sorted by best match, and “Recommended from these results” ranks up to five sufficiently evidenced jobs from the current filtered provider results. Recommendations do not represent every available opening; match scores are not hiring predictions. Scores refresh from the saved profile while Job Discovery is open.
- Career alignment is binary: any saved career preference matching the listing gives the dimension full credit. Matching is keyword-based and does not assess skill proficiency, semantic equivalence, or actual hiring likelihood; missing profile evidence is unknown, not proof that the student lacks a qualification.
- External LinkedIn Jobs, Naukri, Indeed, and Google Jobs searches are links, not integrated listings.

**Working Process**

1. Select search terms and filters.
2. Send a request to the FastAPI job-discovery endpoint.
3. Review returned listings and provider status, then analyze or save a listing.

### 2.7 Job Application Tracker

**Purpose**

- Maintain a user-owned record of opportunities and application progress.

**Key Features**

- Create, edit, and delete application records.
- Statuses: Saved, Applied, Interview, Offer, Rejected, and Withdrawn.
- Search by company/title; filter by status; sort by saved or follow-up date.
- Summary counts for applications, interviews, and offers.

**Working Process**

1. Add an opportunity manually or prefill it from Job Discovery.
2. Update its status, dates, description, or notes.
3. Filter and review saved opportunities and follow-ups.

### 2.8 Skill Gap Analysis

**Purpose**

- Show which selected career-path skills have matching profile evidence and connect unverified skills to a recommended learning sequence.

**Key Features**

- Career skill evidence is recalculated from the current saved profile skills, project entries, and certification entries against the selected pathway's target skills. Existing saved plan order is retained, and remaining pathway targets are supplied from the career catalogue.
- Skills with matching profile evidence are shown as demonstrated with the source of the match. Skills without a match are unverified, not proof that the user lacks proficiency.
- Beginner, Intermediate, and Advanced labels describe the recommended sequence only; they are not user proficiency ratings.
- Learning completion remains user-controlled and is stored in the user's Firestore `skillProgress` collection, scoped by career and skill.
- Job analysis compares extracted requirements with profile and optional resume text.
- Listing comparison identifies requirements found in listing text or provider skill tags.
- A missing text match means “unverified”; it does not establish that the user lacks a skill.

**Working Process**

1. Select a saved career recommendation and pathway.
2. Compare its target skills with the latest saved profile skills, projects, and certifications using the shared skill-matching utility.
3. Review demonstrated evidence and unverified skills, then use the preserved learning sequence and update completion progress as desired.

### 2.9 Learning Resources

**Purpose**

- Connect career-plan skills to curated references and searchable videos.

**Key Features**

- Curated resources are selected from a local resource catalogue.
- YouTube search is proxied through FastAPI and requires an authenticated, verified account.
- Selecting a YouTube result opens its official embedded player in a responsive in-page modal with the video title and a close button. Closing the modal stops playback; videos that cannot be embedded can still be opened on YouTube.
- Language options: English, Kannada, Hindi, Telugu, Tamil, Malayalam, Marathi, and Bengali.
- Career skill completion is saved in Firestore.

**Working Process**

1. Select a saved career path and learning languages, or open a focused skill.
2. Load curated resources and YouTube results.
3. Play a selected YouTube result in the page modal, open it on YouTube if embedding is unavailable, or update persisted skill completion.

### 2.10 Preparation Roadmap

**Purpose**

- Turn a career path or job posting into suggested preparation steps.

**Key Features**

- Career catalogue pathways provide ordered skills, priorities, exercises, and project milestones.
- Job Discovery can create listing-specific plans for 2, 4, 8, or 12 weeks.
- Listing plans include skill, portfolio, resume, and interview tasks.
- Listing-roadmap checkboxes are not persisted; career skill completion is stored separately.

**Working Process**

1. Choose a recommendation or listing.
2. Review suggested skills and milestones.
3. Open related learning resources; mark career-plan skills complete in Learning Resources.

### 2.11 Resume Builder and Settings

**Purpose**

- Provide basic resume preparation and account preferences.

**Key Features**

- Resume Builder starts with saved profile details and supports editable fields, live preview, and print/save-as-PDF.
- Resume draft edits are not saved to Firestore.
- Settings supports username and theme changes, sign-out, account details, and password changes for email/password accounts.

**Working Process**

1. Open Resume Builder or Settings from the signed-in application.
2. Edit the local resume draft or update supported account settings.

## 3. Technology Stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| Frontend | React 18, JavaScript, Vite 6 | Single-page application and development/build tooling. |
| Client services | Firebase JavaScript SDK | Authentication, Firestore, Storage, App Check, and Firebase AI Logic. |
| Backend | Python 3.10+, FastAPI, Uvicorn | Job-provider aggregation and authenticated YouTube search proxy. |
| Database | Cloud Firestore | User profiles, profile history, recommendations, skill progress, and applications. |
| File storage | Firebase Storage | User profile avatar uploads. |
| Authentication | Firebase Authentication | Email/password and Google identity. |
| Generative AI | Gemini through Firebase AI Logic | Career recommendation enrichment and job requirement extraction. |
| Job data | Remotive, Jobicy; optional Greenhouse, Lever, Ashby boards | External listings normalized by the backend. |
| Learning search | YouTube Data API v3 | Backend-proxied video search. |
| Backend tests | Python `unittest` | Authentication and job-discovery API/provider tests. |
| Frontend tests | Node.js built-in test runner | Utility and classification tests. |

## 4. System Architecture 

The React client communicates directly with Firebase for user authentication and user-scoped Firestore and Storage operations. Firebase AI Logic requests also originate in the client.

FastAPI aggregates job-provider responses and proxies YouTube search. Firebase Admin verifies protected API tokens and uses Firestore server-side for OTP challenges, reset grants, and password-reset session-revocation state; the backend does not read or write user-scoped Firestore documents.

```mermaid
flowchart LR
    User["Student"] --> React["React / Vite frontend"]
    React -->|Sign in| Auth["Firebase Authentication"]
    React -->|User-scoped reads and writes| Firestore["Cloud Firestore"]
    React -->|Avatar upload| Storage["Firebase Storage"]
    React -->|App Check protected AI requests| AILogic["Firebase AI Logic"]
    AILogic --> Gemini["Gemini"]
    React -->|Job search; no API token required| API["FastAPI backend"]
    React -->|Learning request with Firebase ID token| API
    API -->|Verify ID token| Admin["Firebase Admin SDK"]
    Admin --> Auth
    API -->|Fetch listings| Providers["Remotive / Jobicy"]
    API -->|When configured| Boards["Greenhouse / Lever / Ashby"]
    API -->|Server-side API key| YouTube["YouTube Data API v3"]
```

Job Discovery pages are gated by frontend authentication, but their API routes do not require authentication. The Learning Resources API route verifies the Firebase token and account verification state.

## 5. Overall Application Workflow

Career planning and job search are separate paths that can share profile evidence and lead to learning or application tracking.

```mermaid
flowchart TD
    A["User opens application"] --> B["Register or sign in"]
    B --> C{"Verified email or Google sign-in?"}
    C -->|No| D["Verify email or complete Google sign-in"]
    D --> C
    C -->|Yes| E["Choose username if needed"]
    E --> F["Student Dashboard"]
    F --> G["Create or update Student Profile"]
    G --> H{"Choose workflow"}
    H -->|Career planning| I["Generate and save career recommendations"]
    I --> J["Review skill gaps and learning plan"]
    H -->|Job search| K["Discover and select a listing"]
    K --> L["Analyze job requirements against profile"]
    L --> M["Review preparation roadmap"]
    K --> N["Save listing in Application Tracker"]
    M --> N
    J --> O["Find learning resources and save skill progress"]
    N --> F
    O --> F
```

## 6. Detailed Module Workflows

### 6.1 Firebase Authentication

1. The frontend initializes Firebase Authentication from `VITE_FIREBASE_*` configuration.
2. Users register/sign in with email/password or Google.
3. Email/password accounts must verify their email before protected pages are available; Google sign-in is accepted as verified access.
4. The frontend listens for the Firebase user state and gates protected application views.
5. The Learning Resources backend route independently verifies the ID token with Firebase Admin.

### 6.2 Student Profile Management

1. The client reads and writes `users/{uid}/profile/profile`.
2. Profile edits are versioned under `users/{uid}/profileHistory/{versionId}`.
3. Optional images are processed as JPEG and uploaded to `users/{uid}/profile/{avatarName}`.
4. Profile, recommendation, and analysis modules read the saved data as needed.

### 6.3 AI Career Recommendations

1. The client loads the saved profile and matches it to local career-catalogue paths.
2. Firebase AI Logic can request Gemini recommendation explanations and next steps.
3. Validated recommendations are stored under `users/{uid}/careerRecommendations/{recommendationId}`.
4. Rule-based catalogue recommendations are used in supported AI failure cases; authorization failures are not silently treated as success.

The career recommendation flow uses Gemini `gemini-3.8-flash` through Firebase AI Logic.

### 6.4 Job Matching

1. The user submits a job description from the Job Match Analyzer.
2. Firebase AI Logic asks Gemini to extract explicitly stated requirements.
3. The user may paste resume text or select a PDF/DOCX file for local extraction. This supports text-based documents only, not scanned/image-only PDFs.
4. The frontend compares the extracted requirements with saved skills, projects, certifications, and optional pasted or extracted resume text.
5. The interface presents matching and unverified text evidence.

Pasted and extracted resume text are compared in the browser for the current session; neither the selected file nor its text is saved or sent to Gemini. Only the job description is sent to Gemini for requirement extraction. Matching percentages are not verified skill or hiring scores.

### 6.5 Skill Gap Analysis

1. The user selects a saved career path or job listing.
2. The application compares known requirements against profile text and, where applicable, job-description text.
3. Items without a matching text signal are presented as missing or unverified preparation areas, not proof of inability.
4. Career-path skill completion can be stored in `users/{uid}/skillProgress/{progressId}`.

### 6.6 Job Application Tracking

1. A listing can prefill a tracker record, or the user can enter one manually.
2. The client creates or updates the record at `users/{uid}/jobApplications/{applicationId}`.
3. The tracker filters by status and searches by company or title.
4. Firestore rules validate the record fields and supported status values.

### 6.7 Learning Resources

1. Curated learning items are loaded from the frontend resource catalogue.
2. For video search, the frontend requests an ID token and calls the backend Learning Resources endpoint.
3. The backend verifies the token and queries YouTube Data API v3 using the configured backend key.
4. The client displays returned video details and can save career-skill progress to Firestore.

## 7. Job Discovery Architecture

### 7.1 Supported Job Providers

| Provider | Integration | Availability and limits |
| --- | --- | --- |
| Remotive | Remote-jobs feed | Queried by default; up to 100 normalized records; 8-hour process-local cache. |
| Jobicy | Public remote-jobs API | Queried by default; up to two pages of 200 per keyword; 1-hour cache per keyword. |
| JobsForce India | Public India jobs API | Queried for India-region searches; filtered searches collect up to 20 matching unique listings across at most three provider pages per request, while unfiltered searches use one page. Each provider request has a 5-second timeout and the overall discovery request has a 15-second default deadline (configurable with `CAREERSCOUT_JOB_DISCOVERY_DEADLINE_SECONDS`). Load more continues from the next provider page or, when a small response limit truncates a page, from the next unreturned item within that page. Pages are cached for 1 hour per normalized city and page. No API key is required. |
| Greenhouse | Company board API | Queried only for a configured board identifier. |
| Lever | Company board API | Queried only for a configured board identifier. |
| Ashby | Company board API | Queried only for a configured board identifier. |

Greenhouse, Lever, and Ashby are optional company-board integrations. They are not globally searched unless board identifiers have been configured by the operator.
India is the Job Discovery UI default; Worldwide preserves the existing Remotive, Jobicy, and configured-board search. JobsForce India results are queried only in India mode. A source-reported India country is labeled as confirmed; explicit worldwide remote listings remain distinguished as global remote results. Agency listings always display “JobsForce India (recruiting for a confidential client)” and do not expose the API’s confidential employer fields.

### 7.2 Job Search Process

```mermaid
flowchart TD
    A["User search"] --> B["Frontend filters and request payload"]
    B --> C["FastAPI GET or POST /api/job-discovery"]
    C --> D["Fetch configured providers concurrently"]
    D --> E["Remotive"]
    D --> F["Jobicy"]
    D --> G["JobsForce India for India-region searches"]
    D --> H["Configured Greenhouse / Lever / Ashby boards"]
    E --> I["Validate and normalize records"]
    F --> I
    G --> I
    H --> I
    I --> J["Deduplicate provider listings"]
    J --> K["Classify experience and location evidence"]
    K --> L["Apply backend query filters"]
    L --> M["Return listings, provider status, and cache metadata"]
    M --> N["Frontend filters, sorts, groups, and renders results"]
```

### 7.3 Search and Filtering

| Search/filter | Behavior |
| --- | --- |
| Keyword and role | Searches free text and selected role terms/synonyms. |
| Category | Uses frontend career/job category terms in the provider query and client filtering. |
| Skills | Selectable skill terms are matched against available listing text, category, or provider skill tags. Multiple selected skills use an any-match approach. |
| Company | Filters by company; company mode can select an operator-configured company board. |
| Location | Filters or groups using provider location data and remote-location signals. |
| Search region | India is the UI default and enables JobsForce India; Worldwide retains the existing global sources. The separate city/location field is sent to JobsForce India as its `city` query when India is selected. |
| Work mode | Supports Remote, Hybrid, and On-site filters. Unknown metadata remains unconfirmed rather than treated as a known mismatch. |
| Employment | Supports Full-time, Part-time, Internship, and Contract filters; missing metadata remains visible as unknown. |
| Experience | Supports fresher/graduate, entry-level, and experienced selections. |
| Sort and group | The frontend can sort by provider order, newest, company, or title, and group listings by company. |

Role synonyms and category terms originate in the frontend taxonomy. The backend limits requests to 500 results, 12 role terms, and 30 skill terms; individual role and skill strings are bounded.

### 7.4 Experience Classification

Opportunity type and seniority are classified separately. A job may be an internship with unknown seniority, or a full-time position at another seniority level.

| Classification source | Meaning |
| --- | --- |
| Source-reported | Provider metadata clearly identifies the classification. |
| Title-inferred | Clear title wording indicates an internship or seniority. |
| Description-inferred | Explicit description wording indicates eligibility or seniority. API provenance is `description`; a short matching excerpt is included in evidence fields and shown in the listing details. |
| Unknown | Evidence is absent, ambiguous, or conflicting. |

- Internship can be classified from clear provider fields, an internship title, or explicit internship wording.
- Fresher/graduate, entry-level, and experienced labels use provider values or conservative title/description signals.
- Description rules require clear role-level evidence; incidental student mentions, technology-only experience, vague one-year requirements, and conflicting clues remain unknown.
- “Full-time” alone does not establish seniority.
- Unknown results remain accessible in the unconfirmed group and are excluded from confirmed-match counts.

### 7.5 Internship and Fresher Search

- The interface provides experience/opportunity filters and classification groups.
- Listings are labeled from provider fields or explicit title/description evidence where available.
- The integrations do not guarantee dedicated fresher or internship coverage.
- Unknown listings are not classified as eligible or ineligible.

### 7.6 Work Mode and Employment Filters

- Work-mode filtering uses provider location/work-mode evidence; remote-global and remote-unspecified results are distinguished from a location-specific match.
- Employment filtering recognizes the available full-time, part-time, internship, and contract values.
- Missing or ambiguous values remain visible as unknown where the client filter permits; they are not silently asserted to match.
- Remotive and Jobicy are remote-focused; JobsForce India adds source-reported India locations and work modes in India searches.

### 7.7 Provider Caching

| Provider group | Cache lifetime | Cache scope |
| --- | --- | --- |
| Remotive | 8 hours | One process-local normalized feed. |
| Jobicy | 1 hour | Process-local cache per normalized keyword; up to 128 active entries and 128 stale-fallback entries. |
| JobsForce India | 1 hour | Process-local cache per normalized city and numeric page; up to 512 active entries and 512 stale-fallback entries. A fetched provider page contains at most 20 records. |
| Greenhouse, Lever, Ashby | 15 minutes | Process-local cache for configured company-board requests. |

Jobicy and JobsForce India entries are pruned from the active cache on the next provider-cache access after their one-hour expiry; the most recently fetched listings may remain in a separate bounded stale-fallback cache for up to 24 hours by default (configurable with `CAREERSCOUT_JOB_DISCOVERY_STALE_CACHE_MAX_AGE_SECONDS`) when a provider refresh fails. When a cache reaches its entry cap, its oldest entries are evicted. These caches are held in backend process memory, are not shared across instances, and are cleared on backend restart.

### 7.8 Company Board Integration

- Company board identifiers are supplied through the backend-only `COMPANY_JOB_BOARDS_JSON` variable.
- Supported board types are `greenhouse`, `lever`, and `ashby`.
- Company search only uses configured boards; no boards are configured by default.
- A maximum of 12 configured company board profiles are searched per request.
- Company profiles can include official name, website, careers URL, description, industry, headquarters, office locations, and verification date.
- Careers-page links without a configured provider board are external links, not integrated listings.

Example configuration shape (use verified board identifiers; this is not a preconfigured list):

```json
{
  "Example Company": {
    "officialName": "Example Company",
    "website": "https://example.com",
    "careersUrl": "https://example.com/careers",
    "boards": {
      "greenhouse": "verified-board-token",
      "lever": "verified-board-token",
      "ashby": "verified-board-token"
    }
  }
}
```

Only include the board providers actually used for a company. The backend validates board identifiers and accepts HTTPS URLs for company links.

### 7.9 Result Attribution and Limitations

- Integrated results include provider/source attribution and a source link where supplied.
- The API distinguishes aggregator listings from official company-board listings.
- LinkedIn Jobs, Naukri, Indeed, and Google Jobs open external searches; their pages are not scraped into CareerScout listings.
- Provider results may be incomplete, stale, unavailable, or missing experience, employment, work-mode, location, or salary data.
- Source attribution does not guarantee that a listing is active or employer-verified.

## 8. Firebase and Database Architecture

### 8.1 Authentication

- Firebase Authentication supports email/password and Google sign-in.
- The frontend requires a verified email or Google sign-in for protected application access.
- The Learning Resources API verifies Firebase ID tokens through Firebase Admin.
- Job Discovery API routes are not authenticated at the API layer.

### 8.2 Firestore Collections and Documents

All paths below are scoped to a Firebase user UID. The checked-in `firestore.rules` restricts the data to the verified owner.

| Firestore path | Data | Rule access |
| --- | --- | --- |
| `users/{uid}/profile/profile` | Student profile and selected career information. | Owner read/write when email is verified or sign-in provider is Google. |
| `users/{uid}/profileHistory/{versionId}` | Profile history versions. | Owner read/write under the same verification condition. |
| `users/{uid}/careerRecommendations/{recommendationId}` | Generated recommendation sets and timestamps. | Owner read/create. |
| `users/{uid}/skillProgress/{progressId}` | Career skill completion and timestamps. | Owner read/write. |
| `users/{uid}/jobApplications/{applicationId}` | Job and application details. | Owner read/create/update/delete; writes are field-validated. |

The job-application rule validates allowed fields, supported statuses and employment types, string limits, URL/date formats, and saved-timestamp behavior. There are no backend Firestore document reads or writes in the current API implementation.

### 8.3 Firebase Storage

| Storage path | Use | Rule access |
| --- | --- | --- |
| `users/{uid}/profile/{avatarName}` | JPEG profile avatar. | Verified owner read/write/delete; filename must match the avatar pattern; upload limit is 2 MB. |

The frontend processes supported JPEG, PNG, or WebP selections before uploading a JPEG avatar.

### 8.4 Data Relationships

```mermaid
flowchart TD
    User["Firebase user UID"] --> Profile["users/{uid}/profile/profile"]
    User --> History["users/{uid}/profileHistory/{versionId}"]
    User --> Recommendations["users/{uid}/careerRecommendations/{recommendationId}"]
    User --> Progress["users/{uid}/skillProgress/{progressId}"]
    User --> Applications["users/{uid}/jobApplications/{applicationId}"]
    User --> Avatar["Storage: users/{uid}/profile/{avatarName}"]
    Profile -->|Evidence used by| Recommendations
    Profile -->|Compared with| JobAnalysis["Job Match Analyzer"]
    Profile -->|Used for| Roadmap["Career preparation"]
    Recommendations --> Progress
```

### 8.5 Security Rules

- `firebase.json` points Firebase CLI to the checked-in `firestore.rules` and `storage.rules`.
- Firestore rules enforce owner UID and verified-email/Google-provider access for the documented collections.
- Application records are schema-validated by Firestore rules.
- Storage rules constrain avatar access, filename, content type, and size.
- Rules must be deployed to the Firebase project used by the application; local files alone do not enforce remote access.

## 9. Project Directory Structure

```text
CareerScout-AI/
├── .github/
│   └── workflows/
│       └── ci.yml
├── backend/
│   ├── main.py
│   ├── provider_controls.py
│   ├── rate_limiting.py
│   ├── requirements.txt
│   ├── test_auth.py
│   ├── test_job_discovery.py
│   ├── test_payload_limits.py
│   ├── test_provider_controls.py
│   └── test_rate_limiting.py
├── frontend/
│   ├── .env.example
│   ├── .env.emulator.example
│   ├── index.html
│   ├── package-lock.json
│   ├── package.json
│   ├── playwright.config.js
│   ├── vite.config.js
│   ├── src/
│   │   ├── App.jsx
│   │   ├── AuthPanel.jsx
│   │   ├── CareerExplorer.jsx
│   │   ├── CareerRecommendations.jsx
│   │   ├── JobApplicationTracker.jsx
│   │   ├── JobDiscovery.jsx
│   │   ├── JobMatchAnalyzer.jsx
│   │   ├── ResumeBuilder.jsx
│   │   ├── SettingsPage.jsx
│   │   ├── SkillGapLearning.jsx
│   │   ├── StudentDashboard.jsx
│   │   ├── StudentProfile.jsx
│   │   ├── UsernameSetup.jsx
│   │   ├── CursorEffect.jsx
│   │   ├── PageContent.js
│   │   ├── apiRequest.js
│   │   ├── ai.js
│   │   ├── careerCatalog.js
│   │   ├── environmentConfig.js
│   │   ├── firebase.js
│   │   ├── firebaseData.js
│   │   ├── firebaseStorage.js
│   │   ├── jobApplicationUtils.js
│   │   ├── jobDiscoveryUtils.js
│   │   ├── jobDiscoveryUtils.test.js
│   │   ├── jobMatchAi.js
│   │   ├── jobMatchUtils.js
│   │   ├── learningResourcesApi.js
│   │   ├── main.jsx
│   │   ├── navigationAccessibility.js
│   │   ├── pageRoutes.js
│   │   ├── resumeDocxWorker.js
│   │   ├── resourceCatalog.js
│   │   ├── resumeEducation.js
│   │   ├── resumeFileParser.js
│   │   ├── settingsUtils.js
│   │   ├── skillGapUtils.js
│   │   ├── studentProfileUtils.js
│   │   ├── studentProfileUtils.test.js
│   │   └── style.css
│   ├── tests/
│   │   ├── apiRequest.test.js
│   │   ├── bundleSize.test.js
│   │   ├── careerCatalog.test.js
│   │   ├── environmentConfig.test.js
│   │   ├── frontendQuality.test.js
│   │   ├── jobApplicationUtils.test.js
│   │   ├── jobMatchAi.test.js
│   │   ├── jobMatchUtils.test.js
│   │   ├── learningResourcesApi.test.js
│   │   ├── navigationAccessibility.test.js
│   │   ├── pageContent.test.js
│   │   ├── pageRoutes.test.js
│   │   ├── resumeEducation.test.js
│   │   ├── resumeFileParser.test.js
│   │   ├── settingsUtils.test.js
│   │   └── skillGapUtils.test.js
│   ├── e2e/
│   │   ├── accessibility.spec.js
│   │   ├── app.spec.js
│   │   ├── support.js
│   │   ├── userJourneys.spec.js
│   │   └── fixtures/
│   │       ├── lazy-page.html
│   │       └── lazy-page.jsx
│   ├── emulator-tests/
│   │   └── firebaseEmulator.integration.js
│   └── scripts/
│       ├── bundleSize.mjs
│       └── check-bundle-size.mjs
├── shared/
│   └── experienceClassificationCases.json
├── .gitignore
├── firebase.json
├── firestore.rules
├── README.md
├── CONTRIBUTING.md
├── LICENSE
└── storage.rules
```

| File or directory | Responsibility |
| --- | --- |
| `frontend/src/` | React views, Firebase client setup, career/job utilities, and focused utility tests. |
| `frontend/tests/` | Frontend unit and quality tests. |
| `frontend/e2e/` | Playwright browser and accessibility tests. |
| `frontend/emulator-tests/` | Firebase Auth, Firestore, and Storage emulator integration tests. |
| `frontend/scripts/` | Build and bundle-size checks. |
| `frontend/src/App.jsx` | Authentication gating and application navigation. |
| `frontend/src/ai.js`, `jobMatchAi.js` | Firebase AI Logic and Gemini workflows. |
| `frontend/src/careerCatalog.js`, `jobDiscoveryUtils.js` | Career data, role matching, job filtering, and classification. |
| `backend/main.py` | FastAPI routes, Firebase token verification, provider adapters, and YouTube proxy. |
| `backend/provider_controls.py`, `rate_limiting.py` | Provider concurrency and rate-limiting support. |
| `backend/test_*.py` | Backend authentication, provider, payload-limit, and API tests. |
| `firestore.rules`, `storage.rules` | Firebase database and file-access rules. |
| `shared/experienceClassificationCases.json` | Shared experience-classification test cases. |

## 10. Prerequisites

| Requirement | Version / details |
| --- | --- |
| Git | Required to clone and contribute. |
| Python | 3.10 or later for the backend. |
| Node.js and npm | Node.js 24.12 or later; npm is included with Node.js. |
| Firebase project | Authentication, Firestore, Storage, Firebase AI Logic, and App Check configuration for the corresponding features. |
| Google Application Default Credentials | Required for backend Firebase Admin token verification; local development can use `gcloud auth application-default login`. |
| YouTube Data API key | Optional for backend startup; required for YouTube video search. |
| Firebase CLI | Optional; required to deploy the checked-in Firestore and Storage rules. |

## 11. Installation and Configuration

### 11.1 Clone Repository

```powershell
git clone https://github.com/dileepvgowda18/CareerScout-AI.git
Set-Location .\CareerScout-AI
```

### 11.2 Firebase Project Setup

1. Create or select a Firebase project and register a Web app.
2. Enable Email/Password and Google providers in Firebase Authentication.
3. Enable Cloud Firestore and Firebase Storage.
4. Configure Firestore and Storage rules for the project. The repository’s `firebase.json` references `firestore.rules` and `storage.rules`.
5. Install Firebase CLI if needed, select the project, and deploy rules:

   ```powershell
   firebase login
   firebase use --add
   firebase deploy --only firestore:rules,storage
   ```

6. Copy the Firebase Web app configuration into `frontend\.env.local` as described in [Section 12](#12-environment-variables).

### 11.3 Gemini Configuration

1. Enable Firebase AI Logic for the Firebase project and configure Gemini access in the Firebase console.
2. The frontend uses Firebase AI Logic with the Google AI backend; it does not call Gemini through the FastAPI service.
3. Career recommendations use `gemini-3.8-flash`.
4. Job requirement extraction uses `gemini-3.5-flash-lite`, with `gemini-3.8-flash` as a fallback.
5. Configure Firebase App Check as described below for AI requests.

### 11.4 App Check Configuration

1. Register the web app with Firebase App Check using the reCAPTCHA Enterprise provider.
2. Set `VITE_FIREBASE_APP_CHECK_SITE_KEY` to the corresponding site key.
3. For local debugging only, set `VITE_FIREBASE_APP_CHECK_DEBUG=true` and register the generated debug token in Firebase App Check.
4. Keep debug mode disabled for production builds.

### 11.5 Backend Environment Setup

In Windows CMD, replace `PROJECT_PATH` with the full path to your cloned repository. Create a Python virtual environment and install the backend dependencies:

```cmd
cd /d "PROJECT_PATH\backend"
py -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
```

The virtual environment is specific to this computer and should not be copied to another laptop. Recreate it there with the same commands; `requirements.txt` installs the backend dependencies.

Create `backend\.env` (ignored by Git) or set environment variables in the backend process:

```dotenv
CAREERSCOUT_ENV=development
RATE_LIMIT_STORAGE=memory
FIREBASE_PROJECT_ID=your-firebase-project-id
YOUTUBE_API_KEY=your-restricted-youtube-data-api-key
```

Production deployments must set `CAREERSCOUT_ENV=production`, `RATE_LIMIT_STORAGE=redis`, and a reachable `REDIS_URL`; the backend will not fall back to process-local limits. See [Section 12](#12-environment-variables) for rate-limit settings and trusted proxy configuration. The backend loads `backend/.env` with `python-dotenv`.

For local Firebase Admin credentials, configure Application Default Credentials:

```powershell
gcloud auth application-default login
```

Alternatively, set `GOOGLE_APPLICATION_CREDENTIALS` to a service-account JSON file stored outside the repository. Do not commit the file.

### 11.6 Frontend Environment Setup

In Windows CMD, replace `PROJECT_PATH` with the full path to your cloned repository:

```cmd
cd /d "PROJECT_PATH\frontend"
npm ci
if not exist .env.local copy .env.example .env.local
```

Edit `frontend\.env.local` with your Firebase Web app values and App Check site key. Configure `.env` files locally; do not commit them or any secrets to GitHub. Restart Vite after changing environment values.

For production, set the frontend variables in the build environment before running `npm run build` from `frontend`. Production builds require all six Firebase Web app values, `VITE_FIREBASE_APP_CHECK_SITE_KEY`, and an explicit HTTPS `VITE_API_BASE_URL` pointing to the deployed API. A production build fails rather than falling back to localhost when any required value is missing or invalid. Do not set `VITE_FIREBASE_APP_CHECK_DEBUG=true` in production.

## 12. Environment Variables

### 12.1 Frontend Variables

| Variable | Purpose | Required / Optional |
| --- | --- | --- |
| `VITE_FIREBASE_API_KEY` | Firebase Web app configuration. This client key is public; restrict it in Google Cloud. | Required for production; configure locally to use Firebase |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Web app configuration. | Required for production; configure locally to use Firebase |
| `VITE_FIREBASE_PROJECT_ID` | Firebase Web app configuration. | Required for production; configure locally to use Firebase |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase Storage bucket. | Required for production; needed for profile photo uploads |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase Web app configuration. | Required for production; configure locally to use Firebase |
| `VITE_FIREBASE_APP_ID` | Firebase Web app configuration. | Required for production; configure locally to use Firebase |
| `VITE_FIREBASE_APP_CHECK_SITE_KEY` | Public reCAPTCHA Enterprise site key registered for Firebase App Check. | Required for production App Check and App Check-backed AI usage |
| `VITE_FIREBASE_APP_CHECK_DEBUG` | Enables App Check debug mode in development only. | Optional; defaults to `false`; rejected when `true` in production |
| `VITE_FIREBASE_USE_EMULATORS` | Connects Firebase Auth, Firestore, and Storage to local emulators. | Optional; defaults to `false`; only valid for Vite development, rejected in production builds |
| `VITE_API_BASE_URL` | FastAPI base URL, centralized for job discovery, learning resources, and the development health check. | Local development defaults to `http://127.0.0.1:8000`; production requires an explicit HTTPS, non-local URL |
| `VITE_JOB_DISCOVERY_TIMEOUT_MS` | Browser wait limit for job discovery. Set it slightly longer than the backend `CAREERSCOUT_JOB_DISCOVERY_DEADLINE_SECONDS` so the backend can return partial results and deadline status. | Optional; defaults to 17,000 ms, matching the backend's 15-second default plus 2 seconds |
| `VITE_LEARNING_RESOURCES_TIMEOUT_MS` | Browser wait limit for each learning-resource request, including response parsing. | Optional; defaults to 15,000 ms |

These values are defined in the tracked `frontend/.env.example`. Copy it to `frontend/.env.local` for local work and replace Firebase placeholders. Production values must be supplied to the production build environment; Vite embeds `VITE_` values into the browser bundle. Never put private credentials, API secrets, service-account keys, or other confidential values in `VITE_` variables. Firebase Web app configuration and the App Check site key are public client values, not private secrets; apply the appropriate key restrictions in Google Cloud/Firebase.

### Firebase Emulator Suite

The repository configures local Auth, Firestore, and Storage emulators using the existing [Firestore rules](./firestore.rules) and [Storage rules](./storage.rules). Emulator commands always use the reserved `demo-careerscout-ai` project ID; this is a demo-only project that cannot access production Firebase resources. Do not change it to a production project ID. The browser client connects to emulator loopback addresses only when the explicit `VITE_FIREBASE_USE_EMULATORS=true` setting is loaded by a development server. Production builds reject that setting and cannot enable emulator connections.

Prerequisites:

- Node.js 24.12 or newer for the installed Firebase rules testing package.
- Java 21 or newer for the Firestore emulator.
- Frontend dependencies installed with `npm ci`.

Ports are bound to loopback:

| Emulator | Port | Console |
| --- | ---: | --- |
| Auth | 9099 | Emulator UI at `http://127.0.0.1:4000/auth` |
| Firestore | 8080 | Emulator UI at `http://127.0.0.1:4000/firestore` |
| Storage | 9199 | Emulator UI at `http://127.0.0.1:4000/storage` |
| Emulator UI | 4000 | `http://127.0.0.1:4000` |

Run the integration suite in one command (Firebase CLI downloads emulator binaries on first run):

```powershell
Set-Location .\frontend
npm run test:emulator
```

Or start emulators for manual development in one terminal:

```powershell
Set-Location .\frontend
npm run emulators:start
```

In another terminal, copy the synthetic-only config and start Vite:

```powershell
Set-Location .\frontend
if (-not (Test-Path .env.emulator)) { Copy-Item .env.emulator.example .env.emulator }
npm run dev:emulator
```

The tracked `frontend/.env.emulator.example` contains fake Firebase client values, the demo project ID, local API URL, and explicit emulator opt-in. The copied `.env.emulator` is ignored by git. Emulator integration tests create random `@example.test` accounts and synthetic profile, tracker, progress, and avatar data; they reset Firestore and Storage between tests. The Auth emulator itself is isolated to the demo project and its in-memory state ends when the emulator process stops. The tests use `@firebase/rules-unit-testing` contexts for Firestore/Storage access and the Auth emulator REST API for account creation/sign-in. They exercise the checked-in production rules without weakening or replacing them.

`npm run test:emulator` requires a working Java installation and emulator downloads; if unavailable, the integration suite cannot run and should be reported as blocked rather than passed. These tests do not contact production Firebase or replace a separate staging integration check.

### 12.2 Backend Variables
 
| Variable | Purpose | Required / Optional |
| --- | --- | --- |
| `FIREBASE_PROJECT_ID` | Firebase Admin token-verification and Firestore project. | Required for Learning Resources and email OTP routes |
| `YOUTUBE_API_KEY` | YouTube Data API v3 access. | Optional for API startup; required for video search |
| `GOOGLE_APPLICATION_CREDENTIALS` | Google Auth path to a service-account JSON file for ADC. | Optional when other ADC is configured |
| `COMPANY_JOB_BOARDS_JSON` | Company profiles and board identifiers for Greenhouse, Lever, or Ashby. | Optional; no boards are configured by default |
| `CAREERSCOUT_ALLOWED_ORIGINS` | Comma-separated additional CORS origins. | Optional; local Vite origins are built in |
| `CAREERSCOUT_ENV` | Runtime environment: `local`, `development`, `test`, or `production`. Defaults to `production`. | Set explicitly; production requires Redis |
| `RATE_LIMIT_STORAGE` | Rate-limit backend: `redis` or local-only `memory`. | Redis in production; memory defaults only in local, development, or test |
| `REDIS_URL` | Redis connection URL used for shared rate-limit state across workers and instances. | Required when `RATE_LIMIT_STORAGE=redis` |
| `CAREERSCOUT_TRUSTED_PROXY_CIDRS` | Comma-separated proxy IP addresses/CIDRs allowed to supply `X-Forwarded-For`. | Optional; unset means forwarded IP headers are ignored |
| `CAREERSCOUT_JOB_DISCOVERY_RATE_LIMIT` | GET and POST job-discovery requests allowed per client IP in the configured window. | Optional; defaults to 120 |
| `CAREERSCOUT_JOB_DISCOVERY_RATE_WINDOW_SECONDS` | Job-discovery rate-limit window in seconds. | Optional; defaults to 60 |
| `CAREERSCOUT_JOB_DISCOVERY_DEADLINE_SECONDS` | Overall time a job-discovery request waits for provider results. Timed-out sources are marked failed; successful sources are retained. | Optional; defaults to 15 seconds |
| `CAREERSCOUT_JOB_DISCOVERY_STALE_CACHE_MAX_AGE_SECONDS` | Maximum age for cached provider listings served after a refresh fails. | Optional; defaults to 86,400 seconds (24 hours) |
| `CAREERSCOUT_LEARNING_RATE_LIMIT` | Learning-resource requests allowed per authenticated Firebase user in the configured window. | Optional; defaults to 30 |
| `CAREERSCOUT_LEARNING_RATE_WINDOW_SECONDS` | Learning-resource rate-limit window in seconds. | Optional; defaults to 60 |
| `CAREERSCOUT_OTP_HMAC_SECRET` | Server-only HMAC key used to hash OTPs and reset grants. Configure at least 32 random bytes. | Required for email OTP flows |
| `BREVO_API_KEY` | Server-side Brevo transactional email API key. | Required for email OTP delivery |
| `BREVO_SENDER_EMAIL` | Verified sender email used by Brevo. | Required for email OTP delivery |
| `BREVO_SENDER_NAME` | Sender display name used by Brevo. | Required for email OTP delivery |
| `CAREERSCOUT_OTP_SEND_RATE_LIMIT` | Initial OTP requests allowed per account/email and resolved client IP. | Optional; defaults to 5 |
| `CAREERSCOUT_OTP_SEND_RATE_WINDOW_SECONDS` | Initial OTP request limit window in seconds. | Optional; defaults to 3,600 |
| `CAREERSCOUT_OTP_RESEND_RATE_LIMIT` | OTP resends allowed per account/email and resolved client IP. | Optional; defaults to 5 |
| `CAREERSCOUT_OTP_RESEND_RATE_WINDOW_SECONDS` | OTP resend limit window in seconds. | Optional; defaults to 3,600 |
| `CAREERSCOUT_OTP_VERIFY_RATE_LIMIT` | OTP verification requests allowed per account/email and resolved client IP. | Optional; defaults to 10 |
| `CAREERSCOUT_OTP_VERIFY_RATE_WINDOW_SECONDS` | OTP verification limit window in seconds. | Optional; defaults to 60 |
| `CAREERSCOUT_PROVIDER_MAX_CONCURRENT` | Maximum provider calls active across all instances when using Redis coordination (1–256). All instances must use the same value. | Optional; defaults to 8 |
| `CAREERSCOUT_PROVIDER_WORKERS` | Per-instance provider worker thread count (1–64). | Optional; defaults to 7 |
| `CAREERSCOUT_PROVIDER_MAX_PENDING` | Per-instance bound on provider tasks queued in addition to active worker threads (1–512). | Optional; defaults to 21 |
| `CAREERSCOUT_COMPANY_BOARD_MAX_FETCHES_PER_SEARCH` | Maximum company-board feeds scheduled by one search request (1–36). | Optional; defaults to 12 |
| `CAREERSCOUT_PROVIDER_CONCURRENCY_LEASE_SECONDS` | Redis provider-slot lease duration; leases expire after process failure. Minimum 30 seconds. | Optional; defaults to 60 |
| `CAREERSCOUT_PROVIDER_SINGLEFLIGHT_WAIT_SECONDS` | Maximum time a concurrent request waits for the same company-board fetch. | Optional; defaults to 15 |

The backend loads `backend/.env`; no backend environment example file is tracked. Never commit populated environment files, private keys, service-account files, or App Check debug tokens.

Rate-limited requests return HTTP 429 with a `Retry-After` header. Public job discovery remains unauthenticated. Forwarded client IPs are used only when the direct peer is in `CAREERSCOUT_TRUSTED_PROXY_CIDRS`; configure only proxy ranges controlled by your deployment.

Provider concurrency and company-board single-flight coordination use the same Redis deployment as rate limiting in production. Instances register and verify a shared concurrency configuration at startup; a mismatch prevents startup. When intentionally changing the concurrency or lease settings, coordinate the rollout and remove the `careerscout:{provider-config}:configuration` Redis key during a maintenance window before starting the new configuration. Local and test environments use process-local limits, which do not coordinate across processes.

## 13. Running the Application

Run the backend and frontend in separate CMD terminals and leave both running while using the app. In the commands below, replace `PROJECT_PATH` with the full path to your cloned repository. Press `Ctrl+C` in each terminal to stop its server.

### 13.1 Start the Backend

In the backend terminal, activate the virtual environment, set the local development variables, and start FastAPI:

```cmd
cd /d "PROJECT_PATH\backend"
.venv\Scripts\activate
set CAREERSCOUT_ENV=development
set RATE_LIMIT_STORAGE=memory
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

For PowerShell, activate the environment with `.\.venv\Scripts\Activate.ps1`, then use these variable assignments before running the same Uvicorn command:

```powershell
$env:CAREERSCOUT_ENV = "development"
$env:RATE_LIMIT_STORAGE = "memory"
```

These settings select development mode with process-local, memory-based rate limiting. Memory storage is intended for local development and tests only; its limits and provider coordination are not shared across backend processes, so do not use it in production. Production must use `CAREERSCOUT_ENV=production`, `RATE_LIMIT_STORAGE=redis`, and a reachable `REDIS_URL`. A `REDIS_URL` is required whenever `RATE_LIMIT_STORAGE=redis`; production also uses Redis for shared provider concurrency and company-board request coordination. See [Section 12.2](#122-backend-variables) for configuration details.

The backend listens at `http://127.0.0.1:8000`. Health check: `http://127.0.0.1:8000/api/health`.

### 13.2 Start the Frontend

In a separate CMD terminal:

```cmd
cd /d "PROJECT_PATH\frontend"
npm run dev
```

Open the URL printed by Vite (normally `http://localhost:5173`). Keep this terminal open while using the app; press `Ctrl+C` here to stop the frontend server. Create a production build with:

```cmd
npm run build
```

## 14. API Documentation

Local base URL: `http://127.0.0.1:8000`. FastAPI interactive documentation is available at `/docs`.

| Method | Endpoint | Purpose | Request | Authentication |
| --- | --- | --- | --- | --- |
| `GET` | `/` | API welcome response. | None. | None. |
| `GET` | `/api/health` | API health status. | None. | None. |
| `GET` | `/api/job-discovery` | Search provider listings. | Query parameters described below. | None at API layer. |
| `POST` | `/api/job-discovery` | Search provider listings using JSON filters. | `JobDiscoverySearchRequest` JSON body. | None at API layer. |
| `GET` | `/api/learning-resources` | Search YouTube videos for a skill. | `skill`, `language`, optional `pageToken`. | Firebase ID token; verified email or Google provider. |
| `POST` | `/api/auth/registration/otp/send` | Send a registration verification code. | None. | Firebase ID token for an email/password account; email may be unverified. |
| `POST` | `/api/auth/registration/otp/resend` | Resend a registration verification code after the cooldown. | None. | Firebase ID token for the same account. |
| `POST` | `/api/auth/registration/otp/verify` | Verify registration email. | `{"code":"six-digits"}` | Firebase ID token for the same account. |
| `POST` | `/api/auth/password-reset/otp/send` | Request a password-reset code. | `{"email":"..."}` | None; response does not disclose whether the account exists. |
| `POST` | `/api/auth/password-reset/otp/resend` | Request a replacement password-reset code. | `{"email":"..."}` | None; response does not disclose whether the account exists. |
| `POST` | `/api/auth/password-reset/otp/verify` | Verify a reset code and receive a short-lived reset grant. | `{"email":"...","code":"six-digits"}` | None; no account identifier is returned. |
| `POST` | `/api/auth/password-reset/complete` | Set a new password using a reset grant. | `{"resetGrant":"...","newPassword":"..."}` | Single-use reset grant from the verification endpoint. |

### 14.1 Job Discovery Request

The `GET` endpoint accepts the same fields as query parameters; list fields can be repeated. The `POST` endpoint accepts a JSON object with these fields:

| Field | Type | Constraints / purpose |
| --- | --- | --- |
| `query` | String or null | Free-text search; maximum 100 characters. |
| `category` | String array | Category search terms. |
| `roleTerms` | String array | Role names/synonyms; up to 12 terms. |
| `skills` | String array | Skill terms; up to 30. |
| `company` | String or null | Optional company filter. |
| `location` | String or null | Optional location filter. |
| `workMode` | String or null | Optional work-mode filter. |
| `employmentType` | String or null | Optional employment-type filter. |
| `experience` | String or null | Optional experience/opportunity filter. |
| `region` | `India`, `Worldwide`, or omitted | India enables JobsForce India. Omitting the field preserves the existing provider behavior for API clients. |
| `jobsForcePage` | Integer | Numeric JobsForce India page; 1–10,000. Used with `region: "India"`; each page request is capped at 20 provider records. |
| `jobsForceOffset` | Integer | Optional in-page continuation offset, 0–19. Use with `jobsForcePage` when the response `limit` leaves JobsForce India results unreturned. |
| `mode` | `jobs` or `company` | General job search or company search. |
| `remoteOnly` | Boolean | Restricts records known not to be remote. |
| `limit` | Integer | Number of returned records; 1–500. |

The response contains `jobs`, `fetchedAt`, `cached`, source names, provider status/errors, `providerPagination` (including JobsForce India `hasMore` and `nextPage`, plus `nextOffset` when continuation remains within a provider page), partial-result metadata, `totalRetrieved`, company metadata, and official-versus-aggregator listing counts. A filtered India search fetches at most three JobsForce India pages and stops at 20 matching unique listings, the provider’s end, the 15-second default request deadline (configurable with `CAREERSCOUT_JOB_DISCOVERY_DEADLINE_SECONDS`), or the 5-second per-provider-request timeout. Empty-filter India searches use one page. JobsForce India preserves its original listing URL as `url` and returns a separately validated optional `applyUrl`. Each job also returns overall, opportunity-type, and seniority classifications with provenance and evidence fields; description-derived provenance is `description`. Provider failures may produce partial status or an HTTP error.

### 14.2 Learning Resources Request and Response

`GET /api/learning-resources?skill=Python&language=en` requires an `Authorization: Bearer <Firebase-ID-token>` header. Supported language codes are `en`, `kn`, `hi`, `te`, `ta`, `ml`, `mr`, and `bn`.

The response contains up to 10 `videos` and an optional `nextPageToken`. `YOUTUBE_API_KEY` must be configured on the backend. Invalid language codes return HTTP 422; missing API configuration returns HTTP 503.

Registration and password-reset OTPs are six digits and expire after five minutes. A challenge permits at most five incorrect attempts, and resends have a 60-second cooldown. The backend stores only HMAC-protected values in server-only Firestore collections; the reset grant is short-lived and single-use. Password-reset send and resend requests return the same generic response and perform account lookup and delivery in a post-response background task to reduce account-enumeration timing differences. Configure `CAREERSCOUT_OTP_HMAC_SECRET` with at least 32 random bytes and configure the three Brevo variables in `backend\.env`. Never commit these values or print them in logs. Firestore rules remain unchanged; OTP records must not be readable or writable from the frontend.

Password-reset ownership locks do not expire automatically. If a backend process is terminated mid-reset, or a request fails after a Firebase Auth mutation was attempted, the account remains blocked from protected Firestore and backend API access. Recovery requires an operator to verify that every backend instance has stopped or drained, no reset request is running, and any in-flight Firebase Auth request has settled. Only then may the operator clear `reset_operation_id` and `reset_operation_started_at_ms` for that account; leave `reset_pending` enabled and preserve `valid_after_ms`. The user can then request a new OTP and complete a reset. Never clear `reset_pending` or the cutoff manually, and never release an ownership lock while a process or Firebase Auth request could still complete.

## 15. Testing and Validation

Run the existing frontend unit tests and production build from a CMD terminal:

```cmd
cd /d "PROJECT_PATH\frontend"
npm test
npm run build
npm run check:bundle
```

`npm test` runs the frontend tests using the `test` script in `package.json`. `npm run build` runs the production build and its automatic postbuild bundle-size check; `npm run check:bundle` reruns that check against the build. Production builds require the frontend production configuration described in Sections 11.6 and 12.1. The optional browser end-to-end suite is available as `npm run test:e2e` and requires the Firebase emulators and Playwright Chromium described below.

### Browser E2E tests

The frontend E2E suite uses Playwright Test and starts the Auth, Firestore, and Storage emulators under the demo-only project `demo-careerscout-ai`. Playwright starts Vite automatically on `http://127.0.0.1:4173` through its `webServer` configuration. Each authenticated test creates a unique synthetic `example.test` account, verifies it using the Auth emulator, and signs in through the normal application interface. Profile, job application, and learning-progress changes use the app and the existing Firestore rules; every test account has its own user-scoped documents.

Job-discovery and learning-resource API responses are mocked by Playwright with synthetic provider/video data. Browser requests to non-loopback hosts are blocked. The E2E suite does not use production Firebase, a deployed backend, or live job/YouTube providers. Firebase CLI, Java, and the Playwright Chromium browser are required; no Firebase credentials or running backend are needed.

After installing frontend dependencies with `npm ci`, install the Playwright browser once:

```powershell
Set-Location .\frontend
npx playwright install chromium
```

Run the browser suite and open its HTML report:

```powershell
npm run test:e2e
npm run test:e2e:report
```

`npm run test:e2e` starts and stops the Firebase emulators for the run, then executes the browser suite. The suite covers public-page smoke states plus emulator-backed sign-in/sign-out, profile edits and reload persistence, filtered job discovery against mocked listings, application status updates and persistence, and learning-progress persistence with mocked YouTube results. Test accounts and user-scoped documents are isolated with unique IDs; restarting the emulators clears their local data. The separate `npm run test:emulator` suite continues to exercise Firebase rules and service behavior directly. These tests do not prove integration with a deployed Firebase project, backend, Redis, or external providers.

The production build runs the bundle check automatically. It reports initial static JavaScript/CSS separately from lazy chunks and enforces raw and gzip budgets; `npm run check:bundle` reruns the report against the existing build. PDF.js and its worker are deferred until resume parsing, while DOCX parsing runs in its worker. Bundle budgets do not replace browser-network or runtime performance measurements.

Run backend tests from `backend`:

```powershell
Set-Location .\backend
python -m unittest discover -v
```

Backend tests are unit/API tests; upstream providers, Redis failures, and Firebase token verification are mocked. No live Redis instance, Firebase Auth emulator/project, or production provider integration is exercised by this suite. Deployment validation must separately verify connectivity, credentials, rate-limit and concurrency coordination, and upstream provider behavior against the configured services. Check working-tree whitespace from the repository root:

```powershell
git diff --check
```

### Email OTP Firestore Admin SDK integration tests

The OTP unit tests run as part of `python -m unittest discover -v` and use a fake store, fixed clock, deterministic test codes, and stub email sender. The separate Admin SDK integration tests connect only to the loopback Firestore Emulator with anonymous credentials and the demo project; they do not use production credentials or send email.

Start the existing emulators in a separate CMD terminal:

```cmd
cd /d "PROJECT_PATH\frontend"
npm run emulators:start
```

In another CMD terminal, run the Admin SDK integration tests:

```cmd
cd /d "PROJECT_PATH\backend"
.venv\Scripts\activate
set FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
python -m unittest firestore_otp_emulator_tests -v
```

The integration test module is intentionally excluded from default unit-test discovery. Stop the emulator with `Ctrl+C` in its terminal.

### GitHub Actions CI

The `.github/workflows/ci.yml` workflow runs on pull requests targeting `main` and pushes to any branch. It runs frontend tests/build/bundle budgets, the backend `unittest` suite, Firebase Auth/Firestore/Storage emulator integration tests, and Playwright browser and accessibility tests. The browser job installs Chromium and its Linux dependencies; failed runs upload the Playwright HTML report, traces, and failure screenshots. A final Actions summary lists each validation job's result.

CI uses Node.js 24.12, Python 3.12, and Java 21. All Firebase browser and integration tests use the `demo-careerscout-ai` emulator project and synthetic data; the production build uses placeholder client configuration. No Firebase credentials, API secrets, deployed services, or live external providers are required. The backend tests mock Firebase, Redis, and upstream providers.

To run the same validation locally, use `npm ci` followed by `npm test`, `npm run build`, `npm run check:bundle`, `npm run test:emulator`, and `npm run test:e2e` from `frontend`; run `python -m pip install -r requirements.txt` and `python -m unittest discover -v` from `backend`. Local emulator tests additionally require Java 21 or newer.

## 16. Security and Data Protection

- Frontend protected pages require a verified email or Google sign-in.
- Firestore and Storage client access is governed by the checked-in rules and scoped to the verified owner.
- Protected backend endpoints verify Firebase ID tokens with Firebase Admin, require verified email or Google sign-in, and fail closed while a password reset is pending or Firestore session state is unavailable.
- Registration email verification and password reset use server-side OTP challenges and a single-use reset grant; Firestore client rules do not grant access to OTP collections.
- Job Discovery API endpoints are unauthenticated at the API layer. The UI gates access, but deployments should treat these routes as public.
- YouTube API credentials and Firebase Admin credentials belong in the backend environment, not the frontend build.
- Firebase Web app configuration and the App Check site key are public client values; `VITE_` values are shipped to the browser.
- Career recommendation profile fields are sent to Firebase AI Logic; the generation code excludes profile name and email from model context.
- Job descriptions are sent to Gemini for requirement extraction. Pasted resume text in the Job Match Analyzer is compared in the browser and is not saved or sent by that analyzer.
- Deploy and review `firestore.rules` and `storage.rules` for the Firebase project in use. Repository rules do not prove that a deployed Firebase project uses them.

## 17. Known Limitations

- Remotive and Jobicy are remote-focused feeds and do not represent all local, onsite, hybrid, internship, or fresher roles.
- JobsForce India pagination is bounded: an India search with filters scans at most three provider pages and returns up to 20 matching unique jobs, while an empty-filter search uses one provider page. Searches also respect the 15-second default discovery deadline (configurable with `CAREERSCOUT_JOB_DISCOVERY_DEADLINE_SECONDS`) and 5-second provider-request timeout. Load more continues from `nextPage` or `nextOffset`; it does not fetch the complete provider catalogue, and a filtered search may stop at the three-page cap before finding 20 matches.
- Jobicy retrieval is capped at two pages of 200 listings per keyword/cache key; Remotive normalization is capped at 100 listings.
- Company board searches require operator-configured Greenhouse, Lever, or Ashby board identifiers.
- Provider experience, location, employment, work-mode, and salary metadata may be missing, ambiguous, or out of date.
- Internship and seniority classification uses provider data and conservative title/description inference; unknown results are not confirmed eligible or ineligible.
- Gemini output can be unavailable or incorrect. Career fit scores are estimates; job-match percentages reflect text matches, not competence or hiring probability.
- YouTube availability, quota, and language relevance depend on the external API and provider.
- Resume Builder edits and per-listing roadmap checkboxes are not persisted. Career skill progress and tracker records are saved in Firestore.

## 18. Future Improvements

These are potential improvements, not currently implemented features or delivery commitments:

- Expand verified job sources and local, onsite, and hybrid listing coverage.
- Improve dedicated fresher and internship listing coverage.
- Improve experience classification and validation against new provider metadata.
- Expand company search into a richer Company Explorer.
- Improve skill equivalence and explainability in job matching.
- Broaden and maintain learning recommendations.
- Consider persisting custom job-roadmap progress and resume drafts.

## 19. Screenshots

Screenshots are not currently included in the repository. Add reviewed captures here when available; no image paths are assumed.

| Screen | Screenshot |
| --- | --- |
| Dashboard | *Screenshot not added* |
| Profile | *Screenshot not added* |
| Job Discovery | *Screenshot not added* |
| AI Match Analyzer | *Screenshot not added* |
| Application Tracker | *Screenshot not added* |
| Skill Gap Analysis | *Screenshot not added* |

## 20. Contribution Guidelines

Contributions are welcome. Follow the [detailed contribution guide](CONTRIBUTING.md) for setup, coding and testing expectations, and the pull request process. The short workflow is:

1. Fork the repository, clone your fork, and create a focused branch such as `feature/short-description`.
2. Make a focused change and add or update relevant tests/documentation.
3. Run applicable frontend and backend checks from [Testing and Validation](#15-testing-and-validation).
4. Review the diff and check for whitespace or accidentally included secrets:

   ```powershell
   git diff --check
   git status --short
   ```

5. Commit and push your branch, then open a pull request with a concise summary and validation results:

   ```powershell
   git add path\to\changed-file
   git commit -m "Describe the change"
   git push -u origin feature/short-description
   ```

Never include real user data, API keys, service-account files, or App Check debug tokens.

## 21. License and Acknowledgements

CareerScout AI is licensed under the [MIT License](LICENSE).

The project integrates Firebase, Gemini through Firebase AI Logic, Remotive, Jobicy, optional Greenhouse/Lever/Ashby job boards, and YouTube Data API v3. Their services and content remain subject to their own terms and availability.
