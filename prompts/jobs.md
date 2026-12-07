# Task: find relevant jobs and draft tailored applications

1. `career.read_profile`, `career.read_insights`, and `career.queue_list` (any status, type=job_application) so you skip jobs
   already drafted/applied.
2. For each job platform enabled in preferences (LinkedIn Jobs, bdjobs, Glassdoor; also job posts in LinkedIn/Facebook
   groups listed in preferences): `career.login`, then search using the target roles, locations, and "posted in last 24h/
   recent" filters. Collect up to the per-run limit from preferences (default 10) of the most recent matching jobs.
3. For each job open the posting and score fit 0–100 against the master CV (skills, seniority, location/remote, salary
   if shown, dealbreakers in preferences). Skip anything below the minimum score in preferences (default 60).
4. For each kept job:
   - Write a tailored CV in Markdown (same structure as master CV: name/contact line, Summary, Skills, Experience,
     Projects, Education). Put the most relevant true skills/experience first, mirror the job's terminology where it
     truthfully applies, keep it to 1–2 pages. `career.generate_cv` with name `<company>-<role>` and jobText = the job
     description. If the returned ATS score is under 75, fix what it reports (only with true facts) and regenerate once.
     Leave out the "Extra facts for applications" section (it is stripped automatically anyway).
   - Write a short cover letter / application message (120–200 words, specific to the company, no clichés).
   - If the application form has screening questions you can see without submitting, draft answers from the profile;
     mark unknowns as "NEEDS USER INPUT".
   - `career.queue_add` type=job_application with payload { jobUrl, company, role, location, matchScore, cvPdfPath,
     coverLetter, answers, applyMethod: "easy_apply" | "platform_form" | "external" | "email", postedAt }, dedupeKey=jobUrl,
     rationale = 1–2 lines on why it fits and any gaps, plus the ATS score and missing keywords.
     Add `atsScore` to the payload.
5. Do NOT click the final Submit/Apply button. Summarise.
