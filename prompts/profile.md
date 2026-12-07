# Task: polish the developer profiles

1. `career.read_profile` and `career.queue_list` type=profile_update (skip sections already pending).
2. For each platform (LinkedIn first, then bdjobs, Glassdoor, X bio, Facebook intro): `career.login`, open the profile
   page, read current values with `browser_snapshot`.
3. Compare against the master CV and preferences. Propose improvements for: headline, about/summary, skills
   (add missing true skills, order by relevance to target roles), experience bullets, featured/projects, open-to-work
   settings, X/Facebook bio, links (GitHub/portfolio). Keep platform tone: LinkedIn professional, X concise.
4. One `career.queue_add` type=profile_update per section with payload { section, current, proposed, howTo } where
   howTo describes the UI steps to apply it. dedupeKey = `<platform>:<section>`. Do not edit anything yourself.
