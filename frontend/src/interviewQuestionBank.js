import { careerRoles } from './careerCatalog.js';

export const INTERVIEW_QUESTION_CATEGORIES = Object.freeze([
  'HR and Introduction',
  'Technical Concepts',
  'Behavioral',
  'Coding and Problem Solving',
  'Project-Based',
  'Scenario-Based',
  'Role-Specific',
]);

export const INTERVIEW_QUESTION_DIFFICULTIES = Object.freeze([
  'Beginner',
  'Intermediate',
  'Advanced',
]);

export const interviewQuestions = [
  {
    id: 'introduce-yourself-entry-level',
    question: 'Tell me about yourself and what led you to apply for this role.',
    category: 'HR and Introduction',
    topic: 'Introduction',
    roles: [],
    difficulty: 'Beginner',
    evaluates: 'Whether you can give a focused introduction that connects your current stage, relevant evidence, and interest in the role.',
    tips: [
      'Keep the answer relevant to the position rather than reciting your full biography.',
      'Use one concrete example from coursework, volunteering, a personal project, or work.',
    ],
    answerFramework: 'Use Present -> Evidence -> Interest: describe what you are studying or building now, one relevant example, and what you hope to contribute or learn in this role.',
  },
  {
    id: 'why-this-role',
    question: 'What interests you about this role, and how have you started preparing for it?',
    category: 'HR and Introduction',
    topic: 'Motivation',
    roles: [],
    difficulty: 'Beginner',
    evaluates: 'Your understanding of the role and whether your interest is supported by thoughtful preparation.',
    tips: [
      'Refer to responsibilities or problems in the role, not only the company name.',
      'Connect your interest to a real course, project, or skill you have explored.',
    ],
    answerFramework: 'Connect one role responsibility to a real interest, give evidence of preparation, and finish with a specific area you want to develop.',
  },
  {
    id: 'learning-new-skill',
    question: 'Describe a skill you are currently learning and how you check your progress.',
    category: 'HR and Introduction',
    topic: 'Learning mindset',
    roles: [],
    difficulty: 'Beginner',
    evaluates: 'Self-awareness, learning habits, and your ability to use feedback or measurable practice.',
    tips: [
      'Choose a skill you are genuinely working on.',
      'Mention a practical exercise, milestone, or feedback source.',
    ],
    answerFramework: 'Name the skill, explain why it matters to your goals, describe what you practice, and share how you know what to work on next.',
  },
  {
    id: 'team-disagreement-star',
    question: 'Tell me about a time you and a teammate disagreed on how to approach a task.',
    category: 'Behavioral',
    topic: 'Teamwork and disagreement',
    roles: [],
    difficulty: 'Intermediate',
    evaluates: 'How you listen, discuss evidence, manage disagreement respectfully, and work toward a shared outcome.',
    tips: [
      'Choose a real example from a class, club, volunteer activity, or job.',
      'Explain your own actions and the outcome without assigning blame.',
    ],
    answerFramework: 'Use STAR: Situation and Task briefly; explain the specific Actions you took to understand the other view and agree on a next step; finish with the Result and what you learned. Keep the example truthful.',
  },
  {
    id: 'mistake-and-learning',
    question: 'Describe a mistake you made while learning or working on a task. What did you do afterward?',
    category: 'Behavioral',
    topic: 'Learning from mistakes',
    roles: [],
    difficulty: 'Intermediate',
    evaluates: 'Accountability, sound judgment, and whether you turn feedback into changed practice.',
    tips: [
      'Pick a genuine, bounded mistake and avoid sharing confidential information.',
      'Focus on the correction and prevention step, not an excuse.',
    ],
    answerFramework: 'Use STAR, then emphasize how you identified the mistake, corrected its impact, and changed your process. Do not invent a story; a small academic or practice example is valid.',
  },
  {
    id: 'competing-deadlines',
    question: 'Tell me about a time you had to manage two competing deadlines.',
    category: 'Behavioral',
    topic: 'Prioritization',
    roles: [],
    difficulty: 'Beginner',
    evaluates: 'How you prioritize, communicate constraints, and make progress when time is limited.',
    tips: [
      'Explain how you compared urgency, impact, and dependencies.',
      'Include how you communicated a risk or asked for clarification if needed.',
    ],
    answerFramework: 'Use STAR. In Actions, describe the criteria you used to prioritize, how you broke work into steps, and what you communicated. Be accurate about the result.',
  },
  {
    id: 'feedback-changed-approach',
    question: 'What is a piece of feedback that changed how you approach your work?',
    category: 'Behavioral',
    topic: 'Receiving feedback',
    roles: [],
    difficulty: 'Intermediate',
    evaluates: 'Openness to feedback and your ability to apply it rather than simply agree with it.',
    tips: [
      'Use feedback you can discuss professionally and honestly.',
      'Show the before-and-after change in your approach.',
    ],
    answerFramework: 'Use STAR: give the context, summarize the feedback, explain what you changed, and describe evidence that the new approach helped.',
  },
  {
    id: 'http-request-response',
    question: 'What happens during a basic HTTP request and response, and where might status codes help?',
    category: 'Technical Concepts',
    topic: 'HTTP and APIs',
    roles: ['Software Engineer', 'Frontend Developer', 'Backend Developer', 'Full-Stack Developer'],
    difficulty: 'Beginner',
    evaluates: 'Understanding of the client-server exchange and ability to explain a technical flow clearly.',
    tips: [
      'Mention the method, URL, headers, optional body, response status, and response data.',
      'Use one familiar example, such as loading a profile page.',
    ],
    answerFramework: 'Explain that a client sends a method and request to a server; the server processes it and returns a status code, headers, and often a body. For example, 200 indicates success and 404 indicates a resource was not found.',
  },
  {
    id: 'array-linked-list-tradeoff',
    question: 'How do arrays and linked lists differ, and when might you choose one over the other?',
    category: 'Technical Concepts',
    topic: 'Data structures',
    roles: ['Software Engineer', 'Backend Developer', 'Full-Stack Developer'],
    difficulty: 'Intermediate',
    evaluates: 'Knowledge of data-structure trade-offs and whether you can relate them to access and update patterns.',
    tips: [
      'Compare indexed access, insertion or removal, and memory considerations.',
      'Avoid claiming one structure is always faster.',
    ],
    answerFramework: 'An array supports direct indexed access and often has good locality; inserting in the middle may require shifting elements. A linked list can insert or remove efficiently when the position is known, but finding an item requires traversal. Choose based on the operations and language constraints.',
  },
  {
    id: 'sql-join-difference',
    question: 'What is the difference between an INNER JOIN and a LEFT JOIN?',
    category: 'Technical Concepts',
    topic: 'SQL joins',
    roles: ['Data Analyst', 'Business Intelligence Analyst', 'Data Engineer', 'Business Data Analyst'],
    difficulty: 'Beginner',
    evaluates: 'Ability to reason about how relational rows are combined and what unmatched records do.',
    tips: [
      'Describe the result set before writing syntax.',
      'Use two small tables such as customers and orders to explain unmatched rows.',
    ],
    answerFramework: 'An INNER JOIN keeps rows with matching join keys in both tables. A LEFT JOIN keeps every row from the left table and fills right-side columns with null when there is no match.',
  },
  {
    id: 'authentication-authorization',
    question: 'How would you explain the difference between authentication and authorization?',
    category: 'Technical Concepts',
    topic: 'Identity and access',
    roles: ['Software Engineer', 'Backend Developer', 'Cloud Engineer', 'Cybersecurity Analyst'],
    difficulty: 'Intermediate',
    evaluates: 'Security fundamentals and whether you can distinguish identity verification from permission checks.',
    tips: [
      'Use a familiar application example.',
      'Explain that both checks matter and neither replaces the other.',
    ],
    answerFramework: 'Authentication establishes who or what is making a request; authorization decides what that authenticated identity is allowed to do. A signed-in student may be authenticated but still be unauthorized to read another student’s private record.',
  },
  {
    id: 'data-normalization',
    question: 'What does data normalization help with, and what trade-off might it introduce?',
    category: 'Technical Concepts',
    topic: 'Data quality and modeling',
    roles: ['Data Analyst', 'Data Engineer', 'Database Administrator', 'Business Intelligence Analyst'],
    difficulty: 'Intermediate',
    evaluates: 'Understanding of data organization, update consistency, and practical trade-offs in analysis or storage.',
    tips: [
      'Explain repeated facts and update anomalies in plain language.',
      'Distinguish normalization from standardizing numeric values.',
    ],
    answerFramework: 'Relational normalization organizes facts to reduce unnecessary duplication and inconsistent updates. It can require more joins for some queries, so the design should fit the application’s integrity and access needs.',
  },
  {
    id: 'overfitting-and-validation',
    question: 'What is overfitting in machine learning, and how would you look for it?',
    category: 'Technical Concepts',
    topic: 'Model evaluation',
    roles: ['Data Scientist', 'Machine Learning Engineer', 'AI Engineer', 'AI Research Assistant'],
    difficulty: 'Intermediate',
    evaluates: 'Understanding of generalization and whether you evaluate a model on data separate from training.',
    tips: [
      'Compare training performance with validation or test performance.',
      'Mention that data leakage can make evaluation look misleadingly strong.',
    ],
    answerFramework: 'Overfitting occurs when a model fits patterns specific to its training data but performs poorly on unseen examples. Compare performance on appropriately separated data; depending on the case, simplify the model, regularize, or improve data coverage.',
  },
  {
    id: 'process-vs-thread',
    question: 'At a high level, how does a process differ from a thread?',
    category: 'Technical Concepts',
    topic: 'Operating systems',
    roles: ['Software Engineer', 'Cloud Engineer', 'DevOps Engineer', 'System Administrator'],
    difficulty: 'Advanced',
    evaluates: 'Operating-system fundamentals and awareness of isolation, shared resources, and concurrency trade-offs.',
    tips: [
      'Keep the explanation conceptual before discussing implementation details.',
      'Mention that threads within a process share memory and therefore need careful coordination.',
    ],
    answerFramework: 'A process is an executing program with its own address space and resources. Threads are execution paths within a process that share its memory. This sharing can make communication efficient but introduces synchronization risks.',
  },
  {
    id: 'two-sum-approach',
    question: 'Given a list of numbers and a target, how would you find whether any two different entries add up to the target?',
    category: 'Coding and Problem Solving',
    topic: 'Hash maps and complexity',
    roles: ['Software Engineer', 'Frontend Developer', 'Backend Developer', 'Data Engineer'],
    difficulty: 'Beginner',
    evaluates: 'Problem decomposition, edge-case awareness, and ability to explain a time-space trade-off.',
    tips: [
      'Clarify whether the same array position may be used twice.',
      'Walk through a small example and state the time complexity.',
    ],
    hint: 'For each number, consider whether its complement has already appeared.',
    answerFramework: 'Track values already seen in a set. For each number, check whether target minus that number is present; if so, a pair exists. This takes O(n) expected time and O(n) extra space. The prompt should clarify duplicate values and whether positions must differ.',
  },
  {
    id: 'first-unique-character',
    question: 'How would you find the first character in a string that appears only once?',
    category: 'Coding and Problem Solving',
    topic: 'Counting and strings',
    roles: ['Software Engineer', 'Frontend Developer', 'Backend Developer'],
    difficulty: 'Intermediate',
    evaluates: 'Ability to choose a data structure, preserve input order, and reason about complexity.',
    tips: [
      'Consider a counting pass followed by a scan in original order.',
      'Ask whether the comparison is case-sensitive and how Unicode characters should be treated.',
    ],
    hint: 'A frequency map and the original character order solve different parts of the task.',
    answerFramework: 'Count each character, then scan the string from left to right and return the first character whose count is one. This is O(n) time and O(k) space for k distinct characters. Clarify the character and case rules first.',
  },
  {
    id: 'merge-overlapping-intervals',
    question: 'How would you combine overlapping time intervals into a set with no overlaps?',
    category: 'Coding and Problem Solving',
    topic: 'Sorting and intervals',
    roles: ['Software Engineer', 'Backend Developer', 'Data Engineer'],
    difficulty: 'Advanced',
    evaluates: 'Ability to identify a useful ordering, define boundary behavior, and analyze complexity.',
    tips: [
      'Clarify whether touching endpoints count as overlapping.',
      'Sort by start time, then compare each interval with the last merged interval.',
    ],
    hint: 'Sorting the intervals first makes overlap checks local.',
    answerFramework: 'Sort by start time. Add the first interval, then for each next interval either extend the last result when the intervals overlap or append a new result. Sorting dominates at O(n log n); merging is O(n). State how equal endpoints are handled.',
  },
  {
    id: 'debug-unexpected-output',
    question: 'A function passes its visible example but fails a hidden test. How would you investigate it?',
    category: 'Coding and Problem Solving',
    topic: 'Debugging and edge cases',
    roles: ['Software Engineer', 'QA Engineer', 'Automation Test Engineer'],
    difficulty: 'Intermediate',
    evaluates: 'A systematic debugging process and ability to reason about edge cases without guessing.',
    tips: [
      'Reproduce the failure with the smallest input you can find.',
      'Check boundaries, empty input, duplicates, and assumptions in the prompt.',
    ],
    answerFramework: 'Re-read the specification, isolate a failing case, inspect intermediate values, and compare expected with actual behavior. Add a focused regression test, fix the underlying assumption, and rerun the broader relevant tests.',
  },
  {
    id: 'project-walkthrough',
    question: 'Choose a project you worked on and walk me through the problem, your contribution, and one important decision.',
    category: 'Project-Based',
    topic: 'Project communication',
    roles: [],
    difficulty: 'Beginner',
    evaluates: 'How clearly you explain context, your individual contribution, trade-offs, and what the project achieved.',
    tips: [
      'A class assignment, personal project, club project, or volunteer effort is appropriate.',
      'Be precise about what you did yourself versus what the team did.',
    ],
    answerFramework: 'Use STAR: Situation and Task describe the real project and goal; Actions explain your contribution and one decision; Result gives the actual outcome and what you would improve. Do not claim team work as solely your own.',
  },
  {
    id: 'project-test-strategy',
    question: 'How did you decide what to test in a project, and what did your tests miss?',
    category: 'Project-Based',
    topic: 'Testing and quality',
    roles: ['Software Engineer', 'Frontend Developer', 'Backend Developer', 'QA Engineer'],
    difficulty: 'Intermediate',
    evaluates: 'Testing judgment, awareness of risk and boundaries, and honesty about limitations.',
    tips: [
      'Explain one high-value user flow and one failure or boundary case.',
      'Do not imply that a test suite proves a system is defect-free.',
    ],
    answerFramework: 'Describe the project context, identify the most important behavior and failure risks, explain the tests you actually wrote or ran, then state a limitation and the next test you would add.',
  },
  {
    id: 'project-improvement',
    question: 'If you had another week to improve a project, what would you change first and why?',
    category: 'Project-Based',
    topic: 'Reflection and trade-offs',
    roles: [],
    difficulty: 'Beginner',
    evaluates: 'Ability to assess a project realistically, prioritize, and connect improvements to user or quality outcomes.',
    tips: [
      'Choose one improvement rather than listing every possible enhancement.',
      'Explain the evidence or constraint behind your priority.',
    ],
    answerFramework: 'State one real limitation, explain who or what it affects, describe the smallest useful improvement, and say how you would verify the change.',
  },
  {
    id: 'unclear-task-scenario',
    question: 'You receive a task with an unclear requirement and a near deadline. What would you do first?',
    category: 'Scenario-Based',
    topic: 'Clarifying requirements',
    roles: [],
    difficulty: 'Beginner',
    evaluates: 'Whether you surface ambiguity early, identify the decision-maker, and make progress without hiding risk.',
    tips: [
      'Ask a concise question that distinguishes between plausible outcomes.',
      'Confirm scope and communicate the effect of the deadline.',
    ],
    answerFramework: 'Identify the ambiguity and its impact, ask the relevant person for the smallest decision needed, confirm the expected outcome, then propose a scoped next step and communicate any timeline risk.',
  },
  {
    id: 'production-issue-scenario',
    question: 'A user reports that a feature stopped working after a recent change. As a junior team member, how would you help?',
    category: 'Scenario-Based',
    topic: 'Troubleshooting and communication',
    roles: ['Software Engineer', 'Backend Developer', 'QA Engineer', 'Site Reliability Engineer'],
    difficulty: 'Intermediate',
    evaluates: 'Safe triage, evidence gathering, communication, and respect for team ownership and change controls.',
    tips: [
      'Start by clarifying impact, scope, and reproducibility.',
      'Follow the team’s incident and escalation process; do not make an unreviewed production change.',
    ],
    answerFramework: 'Gather the exact symptoms and affected scope, check recent changes and available logs with authorization, reproduce safely if possible, share evidence with the owner, and follow the team’s rollback or mitigation process.',
  },
  {
    id: 'conflicting-data-scenario',
    question: 'Two reports show different values for the same business metric. How would you investigate before presenting a conclusion?',
    category: 'Scenario-Based',
    topic: 'Data validation',
    roles: ['Data Analyst', 'Business Intelligence Analyst', 'Business Data Analyst', 'Marketing Analyst'],
    difficulty: 'Intermediate',
    evaluates: 'Data skepticism, metric definition awareness, and ability to communicate uncertainty.',
    tips: [
      'Compare time windows, filters, source freshness, and metric definitions.',
      'Do not select the value that best supports an assumption.',
    ],
    answerFramework: 'Trace both reports to their sources, compare definitions and filters, check freshness and joins, reproduce a small sample, and document the discrepancy. If unresolved, communicate the uncertainty instead of presenting a false precision.',
  },
  {
    id: 'accessibility-feedback-scenario',
    question: 'A tester says they cannot complete a key task using only a keyboard. How would you respond?',
    category: 'Scenario-Based',
    topic: 'Accessibility and usability',
    roles: ['Frontend Developer', 'UX Designer', 'QA Engineer', 'Accessibility Specialist'],
    difficulty: 'Intermediate',
    evaluates: 'User-centered problem solving and willingness to reproduce, prioritize, and verify an accessibility issue.',
    tips: [
      'Ask for the affected task and reproduce it with keyboard-only interaction.',
      'Consider focus order, visible focus, semantics, and expected keyboard behavior.',
    ],
    answerFramework: 'Thank the tester, reproduce the task, identify the interaction barrier, agree on expected behavior using accessibility guidance, implement or report a scoped fix, and verify the full keyboard flow with the tester.',
  },
  {
    id: 'frontend-loading-error-state',
    question: 'How would you design a frontend view that handles loading, empty, success, and error states for remote data?',
    category: 'Role-Specific',
    topic: 'UI state and resilience',
    roles: ['Frontend Developer', 'Full-Stack Developer', 'Software Engineer'],
    difficulty: 'Intermediate',
    evaluates: 'State modeling, clear user feedback, and attention to recovery and accessibility.',
    tips: [
      'Make each state explicit and avoid showing stale success content as if it were current.',
      'Use semantic status or alert messaging where appropriate and provide a retry only when it can help.',
    ],
    answerFramework: 'Model the states explicitly, render a clear message for each, preserve useful context where safe, prevent duplicate submissions, and test transitions such as retry, empty response, and request failure.',
  },
  {
    id: 'backend-input-validation',
    question: 'What checks would you add to a new API endpoint before trusting its request data?',
    category: 'Role-Specific',
    topic: 'API validation and security',
    roles: ['Backend Developer', 'Software Engineer', 'Cloud Engineer'],
    difficulty: 'Intermediate',
    evaluates: 'Server-side validation, authorization awareness, and safe error handling.',
    tips: [
      'Treat client-side validation as a usability aid, not a security boundary.',
      'Validate types, bounds, allowed values, ownership, and authorization for the operation.',
    ],
    answerFramework: 'Validate the request shape and limits on the server, authenticate the caller, authorize access to the specific resource, use safe data access patterns, return clear non-sensitive errors, and add tests for valid, invalid, and unauthorized requests.',
  },
  {
    id: 'data-analyst-metric-definition',
    question: 'A stakeholder asks for a dashboard metric called “active users.” What would you clarify before calculating it?',
    category: 'Role-Specific',
    topic: 'Metric definition',
    roles: ['Data Analyst', 'Business Intelligence Analyst', 'Business Data Analyst', 'Marketing Analyst'],
    difficulty: 'Beginner',
    evaluates: 'Requirements discovery, precise definitions, and awareness that metrics depend on context.',
    tips: [
      'Clarify the decision the metric supports, time window, eligible population, and event definition.',
      'Confirm how missing, duplicate, or automated activity should be treated.',
    ],
    answerFramework: 'Ask who counts, what qualifying action means, the time window, time zone, exclusions, and intended use. Document the agreed definition and validate a sample before publishing the metric.',
  },
  {
    id: 'defensive-alert-triage',
    question: 'You notice an unfamiliar security alert in an approved training or monitoring environment. What is a careful first response?',
    category: 'Role-Specific',
    topic: 'Defensive alert triage',
    roles: ['Cybersecurity Analyst', 'SOC Analyst', 'Incident Response Analyst'],
    difficulty: 'Intermediate',
    evaluates: 'Evidence-based defensive triage, escalation judgment, and adherence to scope and procedure.',
    tips: [
      'Preserve relevant evidence and follow the organization’s incident workflow.',
      'Avoid interacting with an unknown system or expanding scope without authorization.',
    ],
    answerFramework: 'Confirm the alert details and affected asset using approved tools, correlate relevant logs, record a timeline, assess confidence and impact, and escalate through the documented process. Do not probe outside authorized scope.',
  },
  {
    id: 'cloud-deployment-failure',
    question: 'A deployment to a cloud sandbox fails its health check. What would you verify before changing the deployment?',
    category: 'Role-Specific',
    topic: 'Cloud operations',
    roles: ['Cloud Engineer', 'DevOps Engineer', 'Site Reliability Engineer'],
    difficulty: 'Intermediate',
    evaluates: 'Structured operational troubleshooting and safe use of logs, configuration, and health signals.',
    tips: [
      'Check the expected port, health path, startup logs, and recent configuration changes.',
      'Confirm the sandbox and change scope before modifying resources.',
    ],
    answerFramework: 'Reproduce the health-check failure, inspect permitted logs and configuration, compare expected and actual port/path and startup behavior, identify the smallest likely cause, then make a reviewed sandbox change and verify recovery.',
  },
  {
    id: 'ux-research-question',
    question: 'How would you learn whether a prototype is understandable to its intended users?',
    category: 'Role-Specific',
    topic: 'Usability research',
    roles: ['UX Designer', 'UX Researcher', 'Product Designer'],
    difficulty: 'Beginner',
    evaluates: 'Research planning, neutral task design, and ability to learn from user behavior rather than leading feedback.',
    tips: [
      'Recruit or invite participants appropriately and obtain consent.',
      'Use realistic tasks, observe where people hesitate, and avoid prompting them toward the expected answer.',
    ],
    answerFramework: 'Define the learning question, prepare a neutral task, test with representative participants with consent, observe task completion and confusion, then summarize evidence and limitations before recommending changes.',
  },
  {
    id: 'product-priority-question',
    question: 'Two feature requests compete for the next sprint. What evidence would you use to recommend a priority?',
    category: 'Role-Specific',
    topic: 'Prioritization',
    roles: ['Product Manager', 'Business Analyst', 'Project Manager'],
    difficulty: 'Advanced',
    evaluates: 'Structured prioritization, stakeholder awareness, and ability to state assumptions and trade-offs.',
    tips: [
      'Consider user impact, evidence, effort, dependencies, risk, and strategic fit.',
      'Explain what information is missing and how it could change the decision.',
    ],
    answerFramework: 'Clarify the outcome and constraints, compare requests using agreed criteria such as user impact, evidence, effort, and risk, make assumptions explicit, and recommend a decision with a way to measure its result.',
  },
  {
    id: 'quality-test-boundaries',
    question: 'How would you choose boundary and negative tests for a form that accepts a date range?',
    category: 'Role-Specific',
    topic: 'Test design',
    roles: ['QA Engineer', 'Software Test Engineer', 'Automation Test Engineer'],
    difficulty: 'Intermediate',
    evaluates: 'Test-design fundamentals and the ability to identify invalid combinations and boundary conditions.',
    tips: [
      'Test the earliest and latest allowed values, equal dates, and reversed dates.',
      'Consider missing values, invalid formats, and clear error feedback.',
    ],
    answerFramework: 'Start from the rules, test valid minimum and maximum boundaries, test values just outside them, and cover missing, malformed, and logically inconsistent ranges. Confirm both rejection behavior and accessible error messaging.',
  },
];

export function validateInterviewQuestions(questions, roles = careerRoles) {
  const errors = [];
  if (!Array.isArray(questions)) {
    return { valid: false, errors: ['Question bank must be an array.'] };
  }

  const knownRoles = new Set(roles.map((role) => role.title));
  const seenIds = new Set();
  questions.forEach((question, index) => {
    const label = `Question ${index + 1}`;
    if (!question || typeof question !== 'object' || Array.isArray(question)) {
      errors.push(`${label} must be an object.`);
      return;
    }

    if (typeof question.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(question.id)) {
      errors.push(`${label} must have a valid kebab-case ID.`);
    } else if (seenIds.has(question.id)) {
      errors.push(`Duplicate question ID: ${question.id}.`);
    } else {
      seenIds.add(question.id);
    }

    if (typeof question.question !== 'string' || !question.question.trim()) errors.push(`${label} must include question text.`);
    if (!INTERVIEW_QUESTION_CATEGORIES.includes(question.category)) errors.push(`${label} has an unsupported category.`);
    if (typeof question.topic !== 'string' || !question.topic.trim()) errors.push(`${label} must include a topic.`);
    if (!INTERVIEW_QUESTION_DIFFICULTIES.includes(question.difficulty)) errors.push(`${label} has an unsupported difficulty.`);
    if (!Array.isArray(question.roles) || question.roles.some((role) => !knownRoles.has(role))) {
      errors.push(`${label} must use career-catalog roles.`);
    }
    if (typeof question.evaluates !== 'string' || !question.evaluates.trim()) errors.push(`${label} must explain what is evaluated.`);
    if (!Array.isArray(question.tips) || question.tips.length === 0 || question.tips.some((tip) => typeof tip !== 'string' || !tip.trim())) {
      errors.push(`${label} must include at least one useful answer tip.`);
    }
    if (typeof question.answerFramework !== 'string' || !question.answerFramework.trim()) {
      errors.push(`${label} must include an educational answer framework.`);
    }
    if (question.hint !== undefined && (typeof question.hint !== 'string' || !question.hint.trim())) {
      errors.push(`${label} has an invalid hint.`);
    }
  });

  return { valid: errors.length === 0, errors };
}

const questionBankValidation = validateInterviewQuestions(interviewQuestions);
if (!questionBankValidation.valid) {
  throw new Error(`Invalid interview question bank: ${questionBankValidation.errors.join(' ')}`);
}
