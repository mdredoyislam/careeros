# Task: analyse activity and draft scheduled posts

1. `career.read_profile`, `career.read_insights`, `career.activity_log`, `career.queue_list` type=post (avoid repeating
   topics drafted/posted in the last 14 days).
2. Analysis (login to each platform first):
   - Open the user's own recent posts on LinkedIn and X; note likes/comments/reposts/impressions where visible. Which
     topics/formats performed best? `career.record_insight` with numbers.
   - Skim the feed and trending developer topics relevant to the user's stack (preferences > topics).
3. Draft posts for the next 7 days following the cadence in preferences (default: LinkedIn 2/week, X 3/week,
   Facebook 1/week). Each post: grounded in the user's real work/skills/learning, a clear hook, useful content, no
   fabricated stories or metrics, 0–3 relevant hashtags (LinkedIn) / 0–2 (X), X under 280 chars.
4. Choose `scheduledFor` (ISO with timezone from preferences) using insights about when the audience engages;
   defaults: LinkedIn Tue–Thu 09:00–10:30, X weekdays 12:00–14:00 or 20:00–21:00, Facebook evenings.
5. `career.queue_add` type=post for each, rationale = why this topic/time. Summarise.
